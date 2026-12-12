// ============================================================
// NOTIFICATION DE FIN DE REPOS (cote appli)
// Quand le reglage est allume (cloche du minuteur), chaque repos lance
// demande au serveur une notification a la fin du temps. Elle arrive meme
// si l'appli est fermee (iPhone : appli installee sur l'ecran d'accueil,
// iOS 16.4 ou plus, reseau necessaire).
// - Reglage par appareil (cle it3_notif_repos), eteint par defaut.
// - Un nouveau repos remplace le precedent ; STOP / fin de seance l'annule.
// - Aucune erreur ici ne bloque la seance : au pire, pas de notification.
// ============================================================
(function () {
  var CLE = "it3_notif_repos";
  var API = "/api/repos-notif";
  var enAttente = null;   // { id, fin }
  var numero = 0;         // chaque programmation/annulation incremente : une reponse perimee est annulee aussitot

  function ls() { try { return window.localStorage; } catch (e) { return null; } }
  function allume() { var s = ls(); return !!s && s.getItem(CLE) === "1"; }
  function regler(v) { var s = ls(); if (s) { try { s.setItem(CLE, v ? "1" : "0"); } catch (e) {} } }

  function estIOS() { return /iPhone|iPad|iPod/.test(navigator.userAgent || ""); }
  function estInstallee() { return (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) || window.navigator.standalone === true; }
  function possible() {
    return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window &&
      !!(window.TATANKA_ENV && window.TATANKA_ENV.autorise);
  }
  // Etat affiche : "actif", "inactif", "refuse" (autorisation refusee dans les reglages), "installer" (iPhone, pas sur l'ecran d'accueil), "impossible".
  function etat() {
    if (!possible()) return (estIOS() && !estInstallee()) ? "installer" : "impossible";
    if (Notification.permission === "denied") return "refuse";
    return allume() && Notification.permission === "granted" ? "actif" : "inactif";
  }

  function avecDelai(p, ms) { return new Promise(function (ok, ko) { var t = setTimeout(function () { ko(new Error("delai")); }, ms); p.then(function (r) { clearTimeout(t); ok(r); }, function (e) { clearTimeout(t); ko(e); }); }); }
  function cleEnOctets(b64) {
    var s = (b64 + "===".slice((b64.length + 3) % 4)).replace(/-/g, "+").replace(/_/g, "/");
    var bin = atob(s), out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  function gardien() { return avecDelai(navigator.serviceWorker.ready, 8000); }

  // A appeler DIRECTEMENT depuis le toucher de l'utilisateur (exigence de l'iPhone).
  function activer() {
    if (!possible()) return Promise.reject(new Error(etat() === "installer"
      ? "Sur iPhone, ajoute d'abord l'appli à l'écran d'accueil (Partager → Sur l'écran d'accueil), puis ouvre-la depuis l'icône."
      : "Ce téléphone ou ce navigateur ne permet pas les notifications."));
    return Notification.requestPermission().then(function (perm) {
      if (perm !== "granted") throw new Error("Notifications refusées. Tu peux les autoriser dans Réglages → Notifications → Tatanka.");
      return Promise.all([gardien(), fetch(API + "?cle=1", { cache: "no-store" }).then(function (r) { if (!r.ok) throw new Error("serveur"); return r.json(); })]);
    }).then(function (x) {
      var reg = x[0], cle = x[1].cle;
      return reg.pushManager.getSubscription().then(function (sub) {
        return sub || reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: cleEnOctets(cle) });
      });
    }).then(function () { regler(true); return "actif"; }, function (e) {
      if (e && /^(Notifications|Sur iPhone|Ce t)/.test(e.message)) throw e;
      throw new Error("Impossible d'activer les notifications pour l'instant (réseau ?). Réessaie plus tard.");
    });
  }
  function desactiver() { annuler(); regler(false); return "inactif"; }

  function appeler(corps) {
    return fetch(API, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(corps), keepalive: true })
      .then(function (r) { return r.ok ? r.json() : null; });
  }

  function annuler() {
    numero++;
    var a = enAttente; enAttente = null;
    if (a && a.id && a.fin - Date.now() > 1500) appeler({ action: "annuler", id: a.id }).catch(function () {});
  }

  function programmer(secondes, titre, texte) {
    annuler();
    if (etat() !== "actif" || !(secondes >= 5)) return Promise.resolve(null);
    var n = numero, fin = Date.now() + secondes * 1000;
    return gardien().then(function (reg) { return reg.pushManager.getSubscription(); }).then(function (sub) {
      if (!sub) return null;
      return appeler({ action: "programmer", abonnement: sub.toJSON(), delai: Math.round(secondes), titre: titre, texte: texte || "" });
    }).then(function (r) {
      if (!r || !r.id) return null;
      if (n !== numero) { if (fin - Date.now() > 1500) appeler({ action: "annuler", id: r.id }).catch(function () {}); return null; }
      enAttente = { id: r.id, fin: fin };
      return r.id;
    }).catch(function () { return null; });
  }

  window.TatankaNotifRepos = { etat: etat, activer: activer, desactiver: desactiver, programmer: programmer, annuler: annuler };
})();
