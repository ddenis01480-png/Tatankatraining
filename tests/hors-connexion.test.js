// Lancer : node tests/hors-connexion.test.js
// Mode hors connexion : execute le VRAI code d'index.html (via _harness.js) + verifie sw.js et l'aiguillage.
// - reseau absent : le compte de l'appareil est repris (jamais un autre), donnees intactes, ecriture possible ;
// - deconnexion volontaire / aucune session sur l'appareil : ecran de connexion comme avant ;
// - statut Premium garde ; lecture du profil impossible = AUCUNE creation de profil ;
// - sauvegarde cloud : note « en attente » si l'envoi echoue, retiree seulement par un envoi reussi, relance au retour.
const H = require('./_harness.js');
const { openApp, mkStore, many, UA, UB, KS, assert, fs } = H;
const path = require('path');
const R = path.join(__dirname, '..');
let ok = 0, ko = 0; const tests = []; const t = (n, f) => tests.push([n, f]);

const CLE_SB = 'sb-x-auth-token'; // SB_URL du harnais = https://x.supabase.co
const sessionSb = u => JSON.stringify({ access_token: 'a', refresh_token: 'r', expires_at: 1, user: { id: u.id, email: u.email } });
const ATTENTE = u => 'tt_sauvegarde_en_attente_u_' + u.id;
function appareil(u, extra) {
  return mkStore(Object.assign({ [KS(u)]: JSON.stringify(many(5, 100)), it3_loaded_uid: u.id, [CLE_SB]: sessionSb(u), tt_device_id: 'dev_1' }, extra || {}));
}
// _isPremium (vraie fonction d'index.html) ajoutee au contexte du harnais.
const SRC_PREMIUM = (() => { const i = H.SRC.indexOf('function _isPremium()'); let d = 0;
  for (let p = H.SRC.indexOf('{', i); p < H.SRC.length; p++) { if (H.SRC[p] === '{') d++; if (H.SRC[p] === '}' && --d === 0) return H.SRC.slice(i, p + 1); } })();
const _openApp = openApp;
function openAppP(ls) { const app = _openApp(ls); H.vm.runInContext(SRC_PREMIUM, app.ctx); return app; }
async function demarrer(ls, evenement) {
  const app = openAppP(ls); app.mount(null); app.startSupabase();
  if (evenement !== undefined) await app.auth(evenement, null);
  return app;
}

t('reseau absent (session non confirmee) : compte de l appareil repris, seances chargees, rien efface', async () => {
  const ls = appareil(UA); const avant = ls.getItem(KS(UA));
  const app = await demarrer(ls, 'INITIAL_SESSION');
  assert.strictEqual(app.ctx.currentUser.id, UA.id); assert.strictEqual(app.ctx._horsLigne, true);
  assert.strictEqual(app.state('sessions').length, 5); assert.strictEqual(ls.getItem(KS(UA)), avant);
  assert.ok(app.ctx._canWriteUserData(), 'ecriture locale possible hors connexion');
});
t('module Supabase non charge : meme reprise du compte', async () => {
  const ls = appareil(UA); const app = openApp(ls); app.mount(null);
  assert.ok(app.ctx._activerHorsLigne('module indisponible')); app.flush();
  assert.strictEqual(app.state('sessions').length, 5);
});
t('deconnexion volontaire (SIGNED_OUT) : pas de reprise, ecran de connexion', async () => {
  const ls = appareil(UA); const app = await demarrer(ls, 'SIGNED_OUT');
  assert.strictEqual(app.ctx.currentUser, null); assert.strictEqual(app.ctx._horsLigne, false);
});
t('aucune session Supabase sur l appareil : pas de reprise', async () => {
  const ls = appareil(UA); ls.removeItem(CLE_SB); const app = await demarrer(ls, 'INITIAL_SESSION');
  assert.strictEqual(app.ctx.currentUser, null);
});
t('session d un autre compte que celui charge sur l appareil : pas de reprise', async () => {
  const ls = appareil(UA, { [CLE_SB]: sessionSb(UB) }); const app = await demarrer(ls, 'INITIAL_SESSION');
  assert.strictEqual(app.ctx.currentUser, null);
});
t('retour du reseau : connexion confirmee, sortie du mode hors connexion, donnees identiques', async () => {
  const ls = appareil(UA); const app = await demarrer(ls, 'INITIAL_SESSION');
  app.saveSession(H.sess(999, '2026-10-03'));
  await app.auth('TOKEN_REFRESHED', UA);
  assert.strictEqual(app.ctx._horsLigne, false); assert.strictEqual(app.ctx.currentUser.id, UA.id);
  assert.strictEqual(app.state('sessions').length, 6); assert.strictEqual(JSON.parse(ls.getItem(KS(UA))).length, 6);
  assert.strictEqual(app.nav.reloads, 0);
});
t('seance terminee hors connexion : enregistree sur l appareil + note « en attente », rien envoye', async () => {
  const ls = appareil(UA); const app = await demarrer(ls, 'INITIAL_SESSION');
  app.saveSession(H.sess(999, '2026-10-03'));
  assert.strictEqual(JSON.parse(ls.getItem(KS(UA))).length, 6);
  assert.ok(ls.getItem(ATTENTE(UA))); assert.strictEqual(app.backups.length, 0);
});
t('envoi qui echoue (reseau) : la note reste ; relance reussie : note retiree, tout est envoye', async () => {
  const ls = appareil(UA); const app = openApp(ls); app.mount(null); app.startSupabase(); await app.auth('INITIAL_SESSION', UA);
  const envois = []; let panne = true;
  app.ctx.supabase.functions = { invoke: async (_, o) => panne ? { error: new Error('Failed to fetch') } : (envois.push(o.body), {}) };
  app.saveSession(H.sess(999, '2026-10-03')); await new Promise(r => setTimeout(r, 5));
  assert.ok(ls.getItem(ATTENTE(UA)), 'note posee');
  panne = false; app.ctx._relancerSauvegarde('reseau'); await new Promise(r => setTimeout(r, 5));
  assert.strictEqual(ls.getItem(ATTENTE(UA)), null, 'note retiree');
  assert.strictEqual(envois.length, 1); assert.strictEqual(envois[0].sessions.length, 6);
});
t('deux envois croises : un ancien envoi reussi ne retire pas la note d un envoi plus recent qui a echoue', async () => {
  const ls = appareil(UA); const app = openApp(ls); app.mount(null); app.startSupabase(); await app.auth('INITIAL_SESSION', UA);
  let lib1; const p1 = new Promise(r => { lib1 = r; }); let n = 0;
  app.ctx.supabase.functions = { invoke: async () => (++n === 1 ? (await p1, {}) : { error: new Error('Failed') }) };
  app.ctx.autoBackup([], null, null, null, null); app.ctx.autoBackup([], null, null, null, null);
  await new Promise(r => setTimeout(r, 5)); lib1(); await new Promise(r => setTimeout(r, 5));
  assert.ok(ls.getItem(ATTENTE(UA)), 'la note du 2e envoi reste');
});
t('rien en attente : aucune relance', async () => {
  const ls = appareil(UA); const app = openApp(ls); app.mount(null); app.startSupabase(); await app.auth('INITIAL_SESSION', UA);
  const avant = app.backups.length; app.ctx._relancerSauvegarde('reseau'); await new Promise(r => setTimeout(r, 5));
  assert.strictEqual(app.backups.length, avant);
});
t('profil : lecture reussie = statut garde ; lecture impossible = dernier statut, AUCUNE creation', async () => {
  const ls = appareil(UA); const app = openAppP(ls); app.mount(null); app.startSupabase();
  let inserts = 0; const profil = { premium: false, pack: true, premium_training: false, promo: false };
  app.ctx.supabase.from = () => ({ select: () => ({ eq: () => ({ single: async () => ({ data: profil }) }) }), insert: async () => { inserts++; return {}; } });
  await app.ctx._loadProfile(UA.id, UA.email);
  assert.deepStrictEqual(JSON.parse(ls.getItem('tt_profil_u_' + UA.id)), profil);
  app.ctx.userProfile = null;
  app.ctx.supabase.from = () => ({ select: () => ({ eq: () => ({ single: async () => ({ data: null, error: { message: 'TypeError: Failed to fetch', code: '' } }) }) }), insert: async () => { inserts++; return {}; } });
  await app.ctx._loadProfile(UA.id, UA.email);
  assert.strictEqual(inserts, 0); assert.strictEqual(app.ctx.userProfile.pack, true);
  assert.ok(app.ctx._isPremium(), 'Premium conserve hors connexion');
});
t('profil vraiment absent (compte neuf, PGRST116) : creation comme avant', async () => {
  const ls = appareil(UA); const app = openApp(ls); app.mount(null); app.startSupabase(); let inserts = 0;
  app.ctx.supabase.from = () => ({ select: () => ({ eq: () => ({ single: async () => ({ data: null, error: { code: 'PGRST116' } }) }) }), insert: async () => { inserts++; return {}; } });
  await app.ctx._loadProfile(UA.id, UA.email); assert.strictEqual(inserts, 1);
});
t('mode hors connexion : statut Premium memorise utilise', async () => {
  const ls = appareil(UA, { ['tt_profil_u_' + UA.id]: JSON.stringify({ pack: true }) });
  const app = await demarrer(ls, 'INITIAL_SESSION'); assert.ok(app.ctx._isPremium());
});

// ---------- sw.js ----------
const SW = fs.readFileSync(path.join(R, 'sw.js'), 'utf8');
const IDX = fs.readFileSync(path.join(R, 'index.html'), 'utf8');
function chargerSW() {
  const ecouteurs = {}; const ctx = { self: { addEventListener: (n, f) => { ecouteurs[n] = f; }, location: { origin: 'https://app.test' } }, fetch: () => new Promise(() => {}), caches: { match: async () => undefined, open: async () => ({ put: async () => {} }), keys: async () => [] }, setTimeout, clearTimeout, Promise, URL, Date, Error };
  require('vm').runInNewContext(SW + '\nthis.__v={BIBLIOTHEQUES,FICHIERS_APPLI,DESACTIVE,DELAI_RESEAU_MS};', ctx); return { ctx, ecouteurs, v: ctx.__v };
}
t('sw.js : chaque bibliotheque chargee par la page est gardee, a version figee', () => {
  const { v } = chargerSW();
  const srcs = [...IDX.matchAll(/<script src="(https:[^"]+)"/g)].map(m => m[1]);
  const sb = /s\.src = '(https:[^']+)'/.exec(IDX)[1]; srcs.push(sb);
  assert.deepStrictEqual([...v.BIBLIOTHEQUES].sort(), [...srcs].sort());
  srcs.forEach(u => assert.ok(/@\d+\.\d+\.\d+|\/\d+\.\d+\.\d+\//.test(u), 'version figee : ' + u));
});
t('sw.js : fichiers de l appli presents dans le depot', () => {
  const { v } = chargerSW(); v.FICHIERS_APPLI.filter(f => f !== '/').forEach(f => assert.ok(fs.existsSync(path.join(R, f)), f));
});
t('sw.js : n intercepte ni Supabase, ni les envois, ni coach.html, ni l api', () => {
  const { ecouteurs } = chargerSW(); let intercepte = 0;
  const ev = (url, method, mode) => ({ request: { url, method: method || 'GET', mode: mode || 'cors' }, respondWith: () => { intercepte++; } });
  ['https://syfrtspfsevkbnnaispu.supabase.co/rest/v1/profiles', 'https://ogkrgsnnoebsvbgsngvm.supabase.co/functions/v1/training-backup', 'https://ogkrgsnnoebsvbgsngvm.supabase.co/auth/v1/token']
    .forEach(u => { ecouteurs.fetch(ev(u)); ecouteurs.fetch(ev(u, 'POST')); });
  ecouteurs.fetch(ev('https://app.test/coach.html', 'GET', 'navigate')); ecouteurs.fetch(ev('https://app.test/api/webhook-stripe', 'POST'));
  ecouteurs.fetch(ev('https://app.test/', 'POST', 'navigate'));
  assert.strictEqual(intercepte, 0);
  ecouteurs.fetch(ev('https://app.test/?payment=success', 'GET', 'navigate')); ecouteurs.fetch(ev('https://app.test/coach-engine.js'));
  assert.strictEqual(intercepte, 2);
});
t('sw.js : bouton d urgence eteint, pas de skipWaiting en temps normal, ni de mise en cache de sw.js', () => {
  const { v } = chargerSW(); assert.strictEqual(v.DESACTIVE, false);
  assert.ok(!/FICHIERS_APPLI = \[[^\]]*sw\.js/.test(SW));
  assert.ok(/if \(DESACTIVE\) \{ self\.skipWaiting\(\)/.test(SW));
  assert.strictEqual((SW.match(/skipWaiting/g) || []).length, 1);
});
t('vercel.json : sw.js jamais mis en cache par le navigateur', () => {
  const vj = JSON.parse(fs.readFileSync(path.join(R, 'vercel.json'), 'utf8'));
  const h = vj.headers.find(x => x.source === '/sw.js'); assert.ok(h && /no-store/.test(h.headers.find(x => x.key === 'Cache-Control').value));
});
t('page : gardien enregistre seulement sur la page principale d une adresse autorisee', () => {
  assert.ok(/location\.pathname === "\/" \|\| location\.pathname === "\/index\.html"/.test(IDX));
  assert.ok(/window\.TATANKA_ENV\.autorise/.test(IDX.slice(IDX.indexOf('serviceWorker.register') - 400, IDX.indexOf('serviceWorker.register'))));
});
t('aiguillage : Preview hors-connexion = base de test, production inchangee', () => {
  const E = require('../outils/env-appli.js');
  const loc = h => { const u = new URL(h); return { protocol: u.protocol, hostname: u.hostname, host: u.host, port: u.port }; };
  const e = E.preparer(loc('https://tatankatraining-git-hors-connexion-ddenis01480-1492s-projects.vercel.app/'));
  assert.ok(e.autorise && !e.production && e.config.url.includes('syfrtspfsevkbnnaispu'));
  const p = E.preparer(loc('https://tatankatraining.vercel.app/')); assert.ok(p.production && p.config.url.includes('ogkrgsnnoebsvbgsngvm'));
  const x = E.preparer(loc('https://tatankatraining-git-autre-ddenis01480-1492s-projects.vercel.app/')); assert.ok(!x.autorise);
});

(async () => {
  for (const [n, f] of tests) { try { await f(); ok++; console.log('OK   ' + n); } catch (e) { ko++; console.log('ECHEC ' + n + ' : ' + e.message); } }
  console.log('\n' + ok + '/' + (ok + ko) + ' tests passes'); process.exit(ko ? 1 : 0);
})();
