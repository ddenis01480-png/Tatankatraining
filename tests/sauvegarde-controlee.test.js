// Lancer : node tests/sauvegarde-controlee.test.js        (REF_FILE=copie JSON de sauvegardes reelles, facultatif, jamais dans le depot)
// Lot 1, correction 3 : VRAIE fonction serveur (traitement.mjs) avec une fausse base en memoire, et VRAI calcul de l'appli (_controleSauvegarde).
const { SRC, assert, vm, fs } = require('./_harness.js'), path = require('path');
const fnSrc = sig => { const i = SRC.indexOf(sig); assert.ok(i >= 0, sig); let d = 0; for (let p = SRC.indexOf('{', i); p < SRC.length; p++) { if (SRC[p] === '{') d++; if (SRC[p] === '}' && --d === 0) return SRC.slice(i, p + 1); } };
const Durable = require('../stockage-durable.js'), C = { window: { TatankaDurable: Durable }, TatankaDurable: Durable, JSON }; vm.createContext(C); vm.runInContext(fnSrc('function _controleSauvegarde('), C);
const clone = x => JSON.parse(JSON.stringify(x));
// jsonb ne garde pas l'ordre des champs : la fausse base non plus.
const jsonb = v => Array.isArray(v) ? v.map(jsonb) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort((a, b) => a.length - b.length || (a < b ? -1 : 1)).map(k => [k, jsonb(v[k])])) : v;
function base() {
  const t = []; let id = 0; const etat = { panne: null, avantPatch: null };
  const f = async (url, o = {}) => {
    const u = new URL(url), m = o.method || 'GET', R = (s, c) => new Response(c === null ? null : JSON.stringify(c), { status: s });
    if (u.pathname === '/auth/v1/user') { const j = o.headers.Authorization.slice(7); return j.startsWith('jeton-') ? R(200, { id: j.slice(6) }) : R(401, {}); }
    if (etat.panne && etat.panne(m, o)) return R(500, { message: 'panne' });
    if (m === 'PATCH' && etat.avantPatch) { const g = etat.avantPatch; etat.avantPatch = null; g(t); }
    const filtres = [...u.searchParams].filter(([k]) => !['select', 'on_conflict'].includes(k));
    const ok = l => filtres.every(([k, v]) => { const i = v.indexOf('.'), op = v.slice(0, i), val = v.slice(i + 1); if (op === 'eq') return String(l[k]) === val;
      if (op === 'like') return new RegExp('^' + val.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/_/g, '.').replace(/\*/g, '.*') + '$').test(l[k]); throw new Error(op); });
    if (m !== 'POST') assert.ok(u.searchParams.get('user_id'), 'toute lecture/ecriture est limitee au compte');
    if (m === 'GET') return R(200, clone(t.filter(ok)));
    if (m === 'DELETE') { for (let i = t.length - 1; i >= 0; i--) if (ok(t[i])) t.splice(i, 1); return R(204, null); }
    const b = jsonb(JSON.parse(o.body)); if (b.backed_up_at) b.backed_up_at = b.backed_up_at.replace('Z', '');
    if (m === 'PATCH') { const l = t.filter(ok); l.forEach(x => Object.assign(x, b)); return R(200, l.map(x => ({ id: x.id }))); }
    const e = t.find(l => l.user_id === b.user_id && l.device_id === b.device_id);
    if (e) { if (!/merge-duplicates/.test(o.headers.Prefer)) return R(409, {}); Object.assign(e, b); } else t.push(Object.assign({ id: ++id }, b));
    return R(201, null); };
  return { t, f, etat };
}
const S = (id, series, plus) => Object.assign({ id, date: '2026-12-' + String(1 + id % 28).padStart(2, '0'), routineName: 'R', exercises: [{ name: 'Squat', sets: Array.from({ length: series === undefined ? 3 : series }, () => ({ weight: 100.5, reps: 8, rir: 1 })) }] }, plus);
const L = n => Array.from({ length: n }, (_, i) => S(i + 1)), P = [{ id: 1, name: 'Push', exercises: [] }];
(async () => {
  const T = await import(path.join(__dirname, '../supabase/functions/training-backup/traitement.mjs'));
  let ok = 0, ko = 0; const t = async (n, f) => { try { await f(); ok++; console.log('OK   ' + n); } catch (e) { ko++; console.log('FAIL ' + n + ' : ' + e.message); } };
  const envoyer = async (B, sessions, routines, o = {}) => { const corps = { device_id: o.appareil || 'dev_1', sessions, routines, cycle: null, supps: null, fatigue: null };
    if (o.controle !== null) corps.controle = o.controle || C._controleSauvegarde(sessions, routines);
    const r = await T.traiter(new Request('https://x/f', { method: 'POST', headers: { Authorization: 'Bearer jeton-' + (o.compte || 'A') }, body: JSON.stringify(corps) }), { url: 'https://x', cle: 'k', fetch: B.f }); return { status: r.status, ...(await r.json()) }; };
  const L1 = (B, id = 'dev_1', c = 'A') => B.t.find(l => l.device_id === id && l.user_id === c), vieillir = (B, jour) => { L1(B).backed_up_at = jour + 'T10:00:00.000'; };

  await t('cas normal : acceptee, precedente gardee, l empreinte de l appli et celle du serveur sont identiques', async () => { const B = base();
    assert.deepStrictEqual(await envoyer(B, L(5), P), { status: 200, ok: true, accepte: true, programme_conserve: false }); vieillir(B, '2026-12-01');
    assert.strictEqual((await envoyer(B, L(6), P)).accepte, true); assert.strictEqual(L1(B).sessions.length, 6); assert.strictEqual(L1(B, 'dev_1#jour#2026-12-01').sessions.length, 5); assert.strictEqual(B.t.length, 2); });
  await t('renvoi strictement identique : aucune ligne inutile', async () => { const B = base(); await envoyer(B, L(5), P); await envoyer(B, L(5), P); assert.strictEqual(B.t.length, 1); });
  await t('ancienne version de l appli (sans controle) : fonctionne comme avant, avec les memes protections', async () => { const B = base(); assert.strictEqual((await envoyer(B, L(5), P, { controle: null })).accepte, true); assert.strictEqual((await envoyer(B, L(6), P, { controle: null })).ok, true);
    const r = await envoyer(B, L(2), P, { controle: null }); assert.strictEqual(r.status, 200); assert.strictEqual(r.ok, true); assert.strictEqual(L1(B).sessions.length, 6); });
  await t('seances manquantes : principale intacte, envoi mis a part avec son motif', async () => { const B = base(); await envoyer(B, L(159), P); const avant = clone(L1(B)); const r = await envoyer(B, L(3), P);
    assert.strictEqual(r.motif, 'perte'); assert.deepStrictEqual(L1(B), avant); const e = B.t.find(l => /#ecart#/.test(l.device_id)); assert.ok(/#perte$/.test(e.device_id)); assert.strictEqual(e.sessions.length, 3); });
  await t('meme nombre de seances mais une autre a la place, ou une seule serie en moins : refusee', async () => { const B = base(); await envoyer(B, L(5), P); const a = L(5); a[2] = S(99); assert.strictEqual((await envoyer(B, a, P)).motif, 'perte'); const b = L(6); b[0] = S(1, 2); assert.strictEqual((await envoyer(B, b, P)).motif, 'perte'); assert.strictEqual(L1(B).sessions[2].id, 3); });
  await t('envoi vide sur une sauvegarde remplie : refuse ; premier envoi vide : accepte', async () => { const B = base(); assert.strictEqual((await envoyer(B, [], null)).accepte, true); await envoyer(B, L(5), P); assert.strictEqual((await envoyer(B, [], null)).motif, 'perte'); });
  await t('illisible (sans date, sans exercices, sans series, pas une liste) : jamais principale, contenu garde a part', async () => { for (const m of [[S(1, 3, { date: undefined })], [S(1, 3, { exercises: null })], [{ id: 1, date: '2026-12-01', exercises: [{ name: 'x' }] }], [null], { a: 1 }]) { const B = base(); const r = await envoyer(B, m, P, { controle: null }); assert.strictEqual(r.motif, 'illisible'); assert.ok(!L1(B)); assert.strictEqual(B.t.length, 1); } });
  await t('arrivee incomplete (compte ou empreinte differents) : refusee', async () => { const B = base(), c = C._controleSauvegarde(L(6), P); await envoyer(B, L(5), P); assert.strictEqual((await envoyer(B, L(5), P, { controle: c })).motif, 'incomplete'); const m = L(6); m[0].exercises[0].sets[0].weight = 1; assert.strictEqual((await envoyer(B, m, P, { controle: c })).motif, 'incomplete'); assert.strictEqual(L1(B).sessions.length, 5); });
  await t('programme vide : seances prises, ancien programme garde', async () => { for (const v of [null, []]) { const B = base(); await envoyer(B, L(5), P); const r = await envoyer(B, L(6), v); assert.strictEqual(r.accepte, true); assert.strictEqual(r.programme_conserve, true); assert.strictEqual(L1(B).sessions.length, 6); assert.strictEqual(L1(B).routines[0].name, 'Push'); } });
  await t('14 jours d utilisation gardes, les plus recents ; les mises a part et les autres appareils ne sont jamais nettoyes', async () => { const B = base(); await envoyer(B, L(9), P, { appareil: 'devX1' }); B.t.push({ id: 999, user_id: 'A', device_id: 'devX1#jour#2020-01-01', sessions: L(1) }); await envoyer(B, L(1), P); await envoyer(B, [], P);
    for (let j = 1; j <= 20; j++) { vieillir(B, '2026-11-' + String(j).padStart(2, '0')); await envoyer(B, L(1 + j), P); } const g = B.t.filter(l => l.device_id.startsWith('dev_1#jour#')).map(l => l.device_id).sort();
    assert.strictEqual(g.length, 14); assert.strictEqual(g[0], 'dev_1#jour#2026-11-07'); assert.ok(L1(B, 'devX1#jour#2020-01-01')); assert.strictEqual(B.t.filter(l => /#ecart#/.test(l.device_id)).length, 1); });
  await t('plusieurs mises a part le meme jour : aucune n ecrase un contenu qu elle n a pas', async () => { const B = base(); await envoyer(B, L(9), P); await envoyer(B, [S(1), S(50)], P); await envoyer(B, [S(1), S(60)], P); await envoyer(B, [S(1), S(50), S(51)], P); const e = B.t.filter(l => /#ecart#/.test(l.device_id)); const ids = new Set(e.flatMap(l => l.sessions.map(s => s.id))); [50, 51, 60].forEach(i => assert.ok(ids.has(i))); assert.strictEqual(e.length, 2); });
  await t('panne pendant le rangement de la precedente : rien n est remplace, erreur (l appli renverra)', async () => { const B = base(); await envoyer(B, L(5), P); const avant = clone(B.t); B.etat.panne = (m, o) => m === 'POST'; assert.strictEqual((await envoyer(B, L(6), P)).status, 502); assert.deepStrictEqual(B.t, avant); });
  await t('deux envois en meme temps : le plus ancien n ecrase pas le plus recent', async () => { const B = base(); await envoyer(B, L(5), P); B.etat.avantPatch = tab => { const l = tab.find(x => x.device_id === 'dev_1'); l.sessions = jsonb(L(8)); l.backed_up_at = '2026-12-31T00:00:00'; }; const r = await envoyer(B, L(6), P); assert.strictEqual(r.motif, 'perte'); assert.strictEqual(L1(B).sessions.length, 8); });
  await t('comptes A et B : meme appareil, aucune interaction ; lignes reservees inaccessibles ; jeton invalide refuse', async () => { const B = base(); await envoyer(B, L(5), P); await envoyer(B, L(1), P, { compte: 'B' }); assert.strictEqual(L1(B).sessions.length, 5); assert.strictEqual(L1(B, 'dev_1', 'B').sessions.length, 1); assert.strictEqual((await envoyer(B, L(1), P, { appareil: 'dev_1#jour#2026-12-01' })).status, 400);
    const r = await T.traiter(new Request('https://x/f', { method: 'POST', headers: { Authorization: 'Bearer faux' }, body: '{}' }), { url: 'https://x', cle: 'k', fetch: B.f }); assert.strictEqual(r.status, 401); });
  if (process.env.REF_FILE) await t('COPIE REELLE : historique complet accepte, renvoye, augmente ; amputation refusee ; contenu identique', async () => { const v = JSON.parse(fs.readFileSync(process.env.REF_FILE, 'utf8'))[0], B = base(); B.t.push({ id: 5000, ...clone(v), user_id: 'A', device_id: 'dev_1' }); const n = v.sessions.length;
    assert.strictEqual((await envoyer(B, clone(v.sessions), clone(v.routines))).accepte, true); assert.strictEqual((await envoyer(B, clone(v.sessions).concat(S(7)), v.routines)).accepte, true); assert.deepStrictEqual(L1(B).sessions.slice(0, n), jsonb(v.sessions));
    assert.strictEqual((await envoyer(B, clone(v.sessions).slice(1), v.routines)).motif, 'perte'); assert.strictEqual(L1(B).sessions.length, n + 1); console.log('     (' + n + ' seances, ' + T.resume(v.sessions).series + ' series)'); });
  console.log('\n' + ok + '/' + (ok + ko) + ' tests passes'); process.exit(ko ? 1 : 0);
})();
