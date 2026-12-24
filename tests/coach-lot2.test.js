// Lancer : node tests/coach-lot2.test.js      (REF_FILE=copie JSON de sauvegardes reelles, facultatif, jamais dans le depot)
// Lot 2 (24/12/2026) : coherence du coach V4. Moteur reel ; donnees fictives.
const { assert, fs } = require('./_harness.js'), CE = require('../coach-engine.js');
let ok = 0, ko = 0; const t = (n, f) => { try { f(); ok++; console.log('OK   ' + n); } catch (e) { ko++; console.log('FAIL ' + n + ' : ' + e.message); } };
const D = i => new Date(Date.UTC(2026, 8, 1 + i)).toISOString().slice(0, 10), matin = i => D(i) + 'T08:00:00Z', EX = 'Leg extension';
const S = (i, w, reps, rir, f) => ({ id: Date.parse(D(i) + 'T18:00:00Z'), date: D(i), routineId: 1, routineName: 'R', exercises: [{ name: EX, repsTarget: f || '10-15', sets: reps.map((r, k) => ({ weight: w, reps: r, rir: (rir || [2, 1, 1])[k], rirSaisi: true, done: true })) }] });
const R = o => [{ id: 1, name: 'R', exercises: [Object.assign({ name: EX, sets: 3, repsTarget: '10-15', rest: 90 }, o)] }];
const P = (sessions, routines, decisions, i, o) => CE.propositionsAdaptation({ sessions, routines, decisions }, Object.assign({ v4: true, maintenant: D(i) }, o));
const titres = r => r.propositions.map(p => p.titre);
const HAUT = () => [S(-3, 45, [8, 8, 8]), S(3, 40, [13, 13, 13]), S(9, 40, [15, 15, 15])], HAUSSE = 'Passer de 40 à 45 kg';

// ── 1. Propositions bloquees ──
t('1. refus : masquee pendant 2 nouvelles seances, revient a la 3e si toujours justifiee', () => {
  const s = HAUT(), p = P(s, R(), null, 10).propositions[0]; assert.strictEqual(p.titre, HAUSSE); const d = CE.enregistrerDecision(null, p, 'refusee', matin(10));
  s.push(S(12, 40, [15, 15, 15], [2, 2, 2])); assert.deepStrictEqual(titres(P(s, R(), d, 13)), []); s.push(S(15, 40, [15, 15, 15], [2, 2, 2])); assert.deepStrictEqual(titres(P(s, R(), d, 16)), []);
  s.push(S(18, 40, [15, 15, 15], [2, 2, 2])); assert.deepStrictEqual(titres(P(s, R(), d, 19)), [HAUSSE]);
  const s2 = s.slice(0, -1).concat(S(18, 40, [12, 12, 11])); assert.deepStrictEqual(titres(P(s2, R(), d, 19)), [], 'plus justifiee : ne revient pas'); });
t('1. hausse acceptee, ratee, retour accepte, puis de nouveau meritee : reproposee, ancienne decision gardee', () => {
  let s = HAUT(), rt = R(), d = null; const accepter = i => { const p = P(s, rt, d, i).propositions[0]; const a = CE.appliquerProposition(rt, p, { le: matin(i) }); assert.ok(a.ok); rt = a.routines; d = CE.enregistrerDecision(d, p, 'acceptee', matin(i)); return p; };
  accepter(10); s.push(S(12, 45, [8, 8, 7], [0, 0, 0])); assert.deepStrictEqual(titres(P(s, rt, d, 13)), [], 'essai en cours'); s.push(S(15, 45, [8, 8, 7], [0, 0, 0]));
  assert.strictEqual(accepter(16).titre, 'Revenir de 45 à 40 kg'); s.push(S(18, 40, [15, 15, 15], [2, 2, 2])); assert.deepStrictEqual(titres(P(s, rt, d, 19)), [], 'essai du retour en cours');
  s.push(S(21, 40, [15, 15, 15], [2, 2, 2])); assert.strictEqual(accepter(22).titre, HAUSSE); const x = Object.values(d.decisions).find(y => y.titre === HAUSSE); assert.strictEqual(x.le, matin(22)); assert.deepStrictEqual(x.precedentes.map(y => [y.statut, y.le]), [['acceptee', matin(10)]]); });
t('1. annulation : comptee comme un refus a partir de la date d annulation', () => {
  const s = HAUT(), p = P(s, R(), null, 10).propositions[0]; let d = CE.enregistrerDecision(null, p, 'acceptee', matin(10)); s.push(S(12, 40, [15, 15, 15], [2, 2, 2]), S(15, 40, [15, 15, 15], [2, 2, 2]));
  d = CE.annulerDecision(d, p.id, matin(16)).decisions; s.push(S(18, 40, [15, 15, 15], [2, 2, 2])); assert.deepStrictEqual(titres(P(s, R(), d, 19)), []); s.push(S(21, 40, [15, 15, 15], [2, 2, 2]), S(24, 40, [15, 15, 15], [2, 2, 2])); assert.deepStrictEqual(titres(P(s, R(), d, 25)), [HAUSSE]); });

console.log('\n' + ok + '/' + (ok + ko) + ' tests passes'); process.exit(ko ? 1 : 0);
