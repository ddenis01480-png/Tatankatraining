// ============================================================
// GARDIEN HORS CONNEXION (Service Worker de Tatanka Training)
// ------------------------------------------------------------
// Role : garder sur l'appareil une copie des FICHIERS de l'appli, pour qu'elle
// s'ouvre sans reseau. Il ne garde JAMAIS de donnees (seances, profil...) et ne
// touche JAMAIS aux echanges avec Supabase : ceux-la passent toujours par Internet.
//
// Regles :
//  - Page de l'appli et fichiers de l'appli (sw.js exclu) : RESEAU D'ABORD.
//    Avec du reseau, on recoit toujours la derniere version publiee, comme sans
//    gardien. La copie n'est utilisee que si le reseau ne repond pas en 4 s.
//  - Bibliotheques externes a version figee (React, Babel, XLSX, Supabase) :
//    copie d'abord (une version figee ne change jamais).
//  - La copie des fichiers de l'appli est rafraichie EN BLOC (tous ou aucun),
//    pour ne jamais melanger deux versions de l'appli hors connexion.
//  - Toute autre adresse (coach.html, api, Supabase...) : non interceptee.
//  - Notification de fin de repos : le gardien l'affiche quand le serveur l'envoie.
//    Appli ouverte a l'ecran : affichee sans son puis retiree aussitot (le bip de
//    l'appli suffit ; l'iPhone exige qu'un message recu soit toujours affiche).
//
// BOUTON D'URGENCE : passer DESACTIVE a true puis publier. A sa prochaine
// ouverture avec reseau, chaque appareil efface la copie et desinstalle le
// gardien : retour exact a l'appli sans gardien. Les donnees ne sont pas touchees.
// ============================================================
var DESACTIVE = false;
var VERSION = "4";
var PREFIXE = "tatanka-appli-";
var CACHE = PREFIXE + "v" + VERSION;
var DELAI_RESEAU_MS = 4000;
var INTERVALLE_RAFRAICHISSEMENT_MS = 10 * 60 * 1000;

var PAGE = "/";
var FICHIERS_APPLI = [PAGE, "/stockage-durable.js", "/coach-engine.js", "/coach-arbitre.js", "/notif-repos.js", "/manifest.json", "/icon-192.png", "/icon-512.png", "/muscles-bison.jpg", "/muscles-bison-actif.jpg", "/muscles-bison-femme.jpg", "/muscles-bison-femme-actif.jpg"];
var BIBLIOTHEQUES = [
  "https://cdnjs.cloudflare.com/ajax/libs/react/18.2.0/umd/react.production.min.js",
  "https://cdnjs.cloudflare.com/ajax/libs/react-dom/18.2.0/umd/react-dom.production.min.js",
  "https://cdnjs.cloudflare.com/ajax/libs/babel-standalone/7.23.2/babel.min.js",
  "https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js",
  "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.0/dist/umd/supabase.js"
];

function avecDelai(promesse, ms) {
  return new Promise(function (ok, ko) {
    var t = setTimeout(function () { ko(new Error("delai depasse")); }, ms);
    promesse.then(function (r) { clearTimeout(t); ok(r); }, function (e) { clearTimeout(t); ko(e); });
  });
}
function reponseValide(r) { return !!r && r.ok && r.status === 200 && !r.redirected; }
function copieUtilisable(r) { return !!r && r.ok && !r.redirected; }

// Telecharge tous les fichiers ; n'ecrit dans la copie que si TOUS sont arrives (cache.addAll est « tout ou rien »).
function copierEnBloc(liste) {
  return caches.open(CACHE).then(function (c) {
    return c.addAll(liste.map(function (url) { return new Request(url, { cache: "no-store", credentials: "same-origin" }); }));
  });
}

var dernierRafraichissement = 0;
function rafraichirAppli() {
  var maintenant = Date.now();
  if (maintenant - dernierRafraichissement < INTERVALLE_RAFRAICHISSEMENT_MS) return Promise.resolve();
  dernierRafraichissement = maintenant;
  return copierEnBloc(FICHIERS_APPLI).catch(function () { dernierRafraichissement = 0; });
}

self.addEventListener("install", function (e) {
  if (DESACTIVE) { self.skipWaiting(); return; }
  // Installation complete ou rien : sans copie entiere, le gardien ne s'installe pas (nouvel essai a la prochaine ouverture).
  e.waitUntil(copierEnBloc(FICHIERS_APPLI.concat(BIBLIOTHEQUES)).then(function () { dernierRafraichissement = Date.now(); }));
});

self.addEventListener("activate", function (e) {
  e.waitUntil(caches.keys().then(function (noms) {
    return Promise.all(noms.filter(function (n) { return n.indexOf(PREFIXE) === 0 && (DESACTIVE || n !== CACHE); })
      .map(function (n) { return caches.delete(n); }));
  }).then(function () { if (DESACTIVE) return self.registration.unregister(); }));
});

function estPageAppli(url) { return url.origin === self.location.origin && (url.pathname === "/" || url.pathname === "/index.html"); }
function estFichierAppli(url) { return url.origin === self.location.origin && FICHIERS_APPLI.indexOf(url.pathname) >= 0 && url.pathname !== "/"; }

// Pages ouvertes depuis la copie : leurs fichiers viennent AUSSI de la copie (jamais une page ancienne avec un moteur recent).
var pagesDeCopie = {};
function copieDabord(requete, cle) {
  return caches.match(cle, { cacheName: CACHE }).then(function (copie) { return copieUtilisable(copie) ? copie : fetch(requete); });
}
function reseauDabord(requete, cle, e) {
  var reseau = fetch(requete);
  return avecDelai(reseau, DELAI_RESEAU_MS).then(function (r) {
    if (reponseValide(r) && e) e.waitUntil(rafraichirAppli());
    return r;
  }).catch(function (err) {
    return caches.match(cle, { cacheName: CACHE }).then(function (copie) {
      if (copieUtilisable(copie)) { if (e && e.resultingClientId) pagesDeCopie[e.resultingClientId] = true; return copie; }
      return reseau; // pas de copie : on laisse le reseau aller au bout (comme sans gardien)
    });
  });
}

self.addEventListener("fetch", function (e) {
  if (DESACTIVE) return;
  var req = e.request;
  if (req.method !== "GET") return;
  var url;
  try { url = new URL(req.url); } catch (x) { return; }
  if (req.mode === "navigate" && estPageAppli(url)) { e.respondWith(reseauDabord(req, PAGE, e)); return; }
  if (estFichierAppli(url)) { e.respondWith(pagesDeCopie[e.clientId] ? copieDabord(req, url.pathname) : reseauDabord(req, url.pathname, null)); return; }
  if (BIBLIOTHEQUES.indexOf(req.url) >= 0) { e.respondWith(copieDabord(req, req.url)); }
  // Tout le reste : non intercepte.
});

// ---- Notification de fin de repos ----
var TAG_REPOS = "tatanka-repos";
self.addEventListener("push", function (e) {
  if (DESACTIVE) return;
  var d = {};
  try { d = e.data ? e.data.json() : {}; } catch (x) { d = {}; }
  var titre = (d && d.titre) || "Repos terminé";
  var options = { body: (d && d.texte) || "C'est reparti !", tag: TAG_REPOS, renotify: true, icon: "/icon-192.png", badge: "/icon-192.png", data: { url: "/" } };
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(function (fenetres) {
    var visible = fenetres.some(function (f) { return f.visibilityState === "visible"; });
    if (visible) options.silent = true;
    return self.registration.showNotification(titre, options).then(function () {
      if (!visible) return;
      return self.registration.getNotifications({ tag: TAG_REPOS }).then(function (ns) { ns.forEach(function (n) { n.close(); }); });
    });
  }));
});
self.addEventListener("notificationclick", function (e) {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(function (fenetres) {
    for (var i = 0; i < fenetres.length; i++) { if ("focus" in fenetres[i]) return fenetres[i].focus(); }
    if (self.clients.openWindow) return self.clients.openWindow("/");
  }));
});
