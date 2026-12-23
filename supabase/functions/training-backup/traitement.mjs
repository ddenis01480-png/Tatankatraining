// ============================================================
// SAUVEGARDE CLOUD CONTROLEE (Tatanka Training)
// Une sauvegarde ne devient la sauvegarde PRINCIPALE de l'appareil que si :
//  1. elle est lisible (chaque seance a une date, des exercices, des series) ;
//  2. elle est arrivee entiere (nombre de seances, de series et empreinte annonces par l'appli ; les anciennes
//     versions de l'appli n'annoncent rien : ce controle est alors passe) ;
//  3. elle ne perd rien : toutes les seances de la precedente, avec au moins autant de series.
// Sinon elle est RANGEE A PART (rien n'est jete) et la principale ne bouge pas.
// Un programme vide ne remplace jamais un programme rempli : les seances sont prises, l'ancien programme est garde.
// Avant chaque remplacement, la precedente est gardee : derniere version de chacun des 14 derniers jours d'utilisation.
// Aucune nouvelle table : lignes supplementaires de « backups », reconnues par leur device_id :
//   <appareil>                        principale
//   <appareil>#jour#AAAA-MM-JJ        version gardee
//   <appareil>#ecart#AAAA-MM-JJ#motif mise a part (motif : illisible, incomplete, perte)
// ============================================================
export const JOURS_GARDES = 14;
const CHAMPS = ["sessions", "routines", "cycle", "supps", "fatigue"];

// Meme calcul que TatankaDurable.empreinte (stockage-durable.js).
export function empreinte(v) {
  const s = String(v);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return s.length + ":" + h.toString(16);
}
// Comparaison de contenu independante de l'ordre des champs (la base ne garde pas cet ordre).
const stable = (v) => JSON.stringify(v ?? null, (_k, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, x[k]])) : x));
const nbSeries = (s) => (Array.isArray(s?.exercises) ? s.exercises : []).reduce((a, e) => a + (Array.isArray(e?.sets) ? e.sets.length : 0), 0);
export function resume(sessions, routines) {
  const l = Array.isArray(sessions) ? sessions : [];
  return { seances: l.length, series: l.reduce((a, s) => a + nbSeries(s), 0), empreinte: empreinte(JSON.stringify([sessions, routines ?? null])) };
}
export function lisible(sessions) {
  return Array.isArray(sessions) && sessions.every((s) => s && typeof s === "object" && typeof s.date === "string" && /^\d{4}-\d{2}-\d{2}/.test(s.date) &&
    Array.isArray(s.exercises) && s.exercises.every((e) => e && typeof e === "object" && Array.isArray(e.sets)));
}
const cleSeance = (s) => s?.id !== undefined && s?.id !== null ? "id:" + s.id : "sans:" + s?.date + "|" + (s?.routineName ?? s?.routineId ?? "");
function parSeance(sessions) {
  const m = new Map();
  (Array.isArray(sessions) ? sessions : []).forEach((s) => { const k = cleSeance(s), v = m.get(k) || { n: 0, series: 0 }; m.set(k, { n: v.n + 1, series: v.series + nbSeries(s) }); });
  return m;
}
// true si « nouvelles » contient tout ce que contient « anciennes ».
export function rienPerdu(anciennes, nouvelles) {
  const n = parSeance(nouvelles);
  for (const [k, a] of parSeance(anciennes)) { const b = n.get(k); if (!b || b.n < a.n || b.series < a.series) return false; }
  return true;
}
export const programmeVide = (r) => !Array.isArray(r) || r.length === 0;
export function controler(nouveau, precedent, annonce) {
  if (annonce && typeof annonce === "object") {
    const r = resume(nouveau.sessions, nouveau.routines);
    if (r.seances !== annonce.seances || r.series !== annonce.series || r.empreinte !== annonce.empreinte) return { accepte: false, motif: "incomplete" };
  }
  if (!lisible(nouveau.sessions)) return { accepte: false, motif: "illisible" };
  if (precedent && !rienPerdu(precedent.sessions, nouveau.sessions)) return { accepte: false, motif: "perte" };
  return { accepte: true, motif: null, garderProgramme: !!precedent && programmeVide(nouveau.routines) && !programmeVide(precedent.routines) };
}

const ENTETES = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const rep = (status, corps) => new Response(JSON.stringify(corps), { status, headers: { ...ENTETES, "Content-Type": "application/json" } });

export async function traiter(req, env) {
  if (req.method === "OPTIONS") return new Response("ok", { headers: ENTETES });
  if (req.method !== "POST") return rep(405, { error: "Méthode non autorisée" });
  const auth = req.headers.get("Authorization");
  if (!auth?.startsWith("Bearer ")) return rep(401, { error: "Authentification requise" });
  if (!env.url || !env.cle) return rep(500, { error: "Configuration serveur indisponible" });

  // L'identite vient de Supabase Auth, jamais du contenu envoye.
  const u = await env.fetch(`${env.url}/auth/v1/user`, { headers: { apikey: env.cle, Authorization: `Bearer ${auth.slice(7)}` } });
  if (!u.ok) return rep(401, { error: "Session invalide ou expirée" });
  const user = await u.json();
  if (!user?.id) return rep(401, { error: "Session invalide ou expirée" });

  let body;
  try { body = await req.json(); } catch { return rep(400, { error: "Données invalides" }); }
  const appareil = body && typeof body.device_id === "string" ? body.device_id : null;
  // « # » est reserve aux lignes gardees et mises a part : une appli ne peut jamais les viser.
  if (!appareil || appareil.length > 200 || appareil.includes("#")) return rep(400, { error: "Identifiant appareil invalide" });

  const base = `${env.url}/rest/v1/backups`, uid = `user_id=eq.${encodeURIComponent(user.id)}`;
  const db = async (chemin, options = {}) => {
    const r = await env.fetch(base + chemin, { ...options, headers: { apikey: env.cle, Authorization: `Bearer ${env.cle}`, "Content-Type": "application/json", ...(options.headers || {}) } });
    if (!r.ok) { const e = new Error("base " + r.status + " " + (await r.text()).slice(0, 300)); e.status = r.status; throw e; }
    const t = await r.text(); return t ? JSON.parse(t) : null;
  };
  const lire = async (id) => (await db(`?${uid}&device_id=eq.${encodeURIComponent(id)}&select=*`))[0] || null;
  const poser = (ligne) => db("?on_conflict=user_id,device_id", { method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify(ligne) });

  try {
    for (let essai = 0; essai < 4; essai++) {
      const maintenant = new Date().toISOString();
      const nouveau = { user_id: user.id, device_id: appareil, sessions: body.sessions ?? [], routines: body.routines ?? null, cycle: body.cycle ?? null, supps: body.supps ?? null, fatigue: body.fatigue ?? null, backed_up_at: maintenant };
      const precedent = await lire(appareil);
      const c = controler(nouveau, precedent, body.controle);

      if (!c.accepte) {
        const id = `${appareil}#ecart#${maintenant.slice(0, 10)}#${c.motif}`, deja = await lire(id);
        // Une mise a part du meme jour n'est remplacee que par une version qui contient au moins tout son contenu.
        const libre = !deja || (lisible(deja.sessions) && lisible(nouveau.sessions) && rienPerdu(deja.sessions, nouveau.sessions) && !(programmeVide(nouveau.routines) && !programmeVide(deja.routines)))
          || stable([deja.sessions, deja.routines]) === stable([nouveau.sessions, nouveau.routines]);
        await poser({ ...nouveau, device_id: libre ? id : `${id}#${maintenant.slice(11, 23)}` });
        return rep(200, { ok: true, accepte: false, motif: c.motif });
      }

      if (c.garderProgramme) nouveau.routines = precedent.routines;
      if (precedent) {
        // La precedente est gardee AVANT d'etre remplacee ; si ce rangement echoue, rien n'est remplace.
        const vide = !(Array.isArray(precedent.sessions) && precedent.sessions.length) && programmeVide(precedent.routines);
        if (!vide && CHAMPS.some((k) => stable(precedent[k]) !== stable(nouveau[k]))) {
          const g = { user_id: user.id, device_id: `${appareil}#jour#${String(precedent.backed_up_at).slice(0, 10)}`, backed_up_at: precedent.backed_up_at };
          CHAMPS.forEach((k) => { g[k] = precedent[k]; });
          await poser(g);
        }
        // Remplacement seulement si la principale n'a pas change depuis sa lecture (deux envois en meme temps).
        const { user_id: _u, device_id: _d, ...valeurs } = nouveau;
        const fait = await db(`?${uid}&device_id=eq.${encodeURIComponent(appareil)}&backed_up_at=eq.${encodeURIComponent(precedent.backed_up_at)}&select=id`, { method: "PATCH", headers: { Prefer: "return=representation" }, body: JSON.stringify(valeurs) });
        if (!fait || !fait.length) continue;
      } else {
        try { await db("", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify(nouveau) }); }
        catch (e) { if (e.status === 409) continue; throw e; }
      }

      // Menage : au-dela des 14 derniers jours d'utilisation de CET appareil. Un echec ici ne remet pas la sauvegarde en cause.
      try {
        const prefixe = `${appareil}#jour#`;
        const gardees = (await db(`?${uid}&device_id=like.${encodeURIComponent(prefixe + "*")}&select=id,device_id`) || [])
          .filter((l) => String(l.device_id).startsWith(prefixe)).sort((a, b) => (a.device_id < b.device_id ? 1 : -1));
        for (const l of gardees.slice(JOURS_GARDES)) await db(`?${uid}&id=eq.${l.id}`, { method: "DELETE", headers: { Prefer: "return=minimal" } });
      } catch (e) { console.error("Menage des versions gardees", e.message); }
      return rep(200, { ok: true, accepte: true, programme_conserve: c.garderProgramme === true });
    }
    return rep(409, { error: "Sauvegarde déjà en cours" });
  } catch (e) {
    console.error("Backup database error", e.message);
    return rep(502, { error: "Impossible d'enregistrer la sauvegarde" });
  }
}
