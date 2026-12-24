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

// ── 2. Une seule voix (vrai code d'index.html) ──
const { SRC, vm } = require('./_harness.js');
const fnSrc = sig => { const i = SRC.indexOf(sig); assert.ok(i >= 0, sig); let d = 0; for (let p = SRC.indexOf('{', SRC.indexOf(')', i)); p < SRC.length; p++) { if (SRC[p] === '{') d++; if (SRC[p] === '}' && --d === 0) return SRC.slice(i, p + 1); } };
const cut = (a, b) => { const i = SRC.indexOf(a); assert.ok(i >= 0, a); return SRC.slice(i, SRC.indexOf(b, i)); };
const app = { console: { warn() {} }, JSON, Math, Date, Array, Object, String, Number, Set, Map, parseInt, parseFloat, isNaN, isFinite, load: () => null, localStorage: { getItem: () => null }, _coachV4Actif: () => true };
app.window = app; vm.createContext(app); vm.runInContext(fs.readFileSync(require('path').join(__dirname, '../coach-engine.js'), 'utf8'), app);
vm.runInContext(cut('const KEYS = {', 'function analyzeEx(') + '\n' + ['function coachEngine()', 'function classementsStock(', 'function cleExercice(', 'function optionsMuscles(', 'function _coachOptions(', 'function calculPropositionsCoach(', 'function conseilV4Seance(', 'function voixV4(', 'function diagnosticVoixV4(', 'function getProgressionTip('].map(fnSrc).join('\n') + '\n' + cut('function coachHistorique(', 'const COACH_UNITES'), app);
// La date du jour est lue par l'appli : les seances fictives sont donc recalees pour finir hier.
const jourJ = n => { const d = new Date(Date.now() - n * 864e5); return d.toISOString().slice(0, 10); };
const recaler = l => l.map((s, i) => Object.assign({}, s, { date: jourJ((l.length - i) * 3), id: Date.now() - (l.length - i) * 3 * 864e5 }));
const ecran = (sess, dec, routines) => { const E = app.coachEngine(), res = app.calculPropositionsCoach(E, sess, routines || R(), null, dec || null, true), vx = app.voixV4(E, res, EX, (routines || R())[0].exercises[0].repsTarget); return { E, res, vx, tip: app.getProgressionTip(null, sess, EX, (routines || R())[0].exercises[0].repsTarget, 3) }; };
const R8 = () => R({ repsTarget: '8-12' }), S8 = (w, r, rir) => S(0, w, r, rir, '8-12');
t('2. force stable mais arret plus tot : plus aucun « reduis », la seance dit la meme chose que l accueil', () => {
  const x = ecran(recaler([S8(100, [12, 11, 11], [0, 0, 0]), S8(100, [11, 10, 10], [1, 1, 1]), S8(100, [10, 9, 8], [2, 2, 3])]), null, R8());
  assert.strictEqual(x.tip.v4Remplace, 'reduire_charge'); assert.ok(/réduis/.test(x.tip.ancien.msg)); assert.ok(!/réduis/i.test(x.tip.msg)); assert.ok(/Ta force n'a pas baissé/.test(x.vx.diag.conseil));
  const d = app.diagnosticVoixV4({ type: 3, title: 'REGRESSION PERSISTANTE', actions: ['Reduis'] }, x.vx); assert.strictEqual(d.urgency, 'COACH V4'); assert.ok(!/R[eé]duis/.test(JSON.stringify(d))); });
t('2. haut atteint mais trop dur : plus de « monte la charge »', () => {
  const x = ecran(recaler([S8(60, [11, 11, 11]), S8(60, [12, 12, 11]), S8(60, [12, 12, 12], [0, 0, 0])]), null, R8()); assert.strictEqual(x.vx.prop, null);
  const d = app.diagnosticVoixV4({ type: 2, title: 'STAGNATION — PLAFOND', actions: ['Monte la charge a la prochaine seance'] }, x.vx); assert.ok(/trop dur : garde 60 kg/.test(d.msg)); assert.ok(!/Monte la charge/.test(JSON.stringify(d))); });
t('2. vraie baisse : toujours signalee, avec la proposition du coach', () => {
  const x = ecran(recaler([S8(95, [10, 10, 10]), S8(100, [10, 10, 10]), S8(100, [9, 9, 8]), S8(100, [7, 7, 6], [0, 0, 0])]), null, R8()); assert.strictEqual(x.vx.prop.titre, 'Baisser de 100 à 95 kg');
  const d = app.diagnosticVoixV4({ type: 3, title: 'REGRESSION PERSISTANTE', actions: [] }, x.vx); assert.strictEqual(d.type, 3); assert.ok(/Baisser de 100 à 95 kg/.test(d.actions[0])); });
t('2. exercice hors programme, autre fourchette ou V4 inactive : affichage inchange', () => {
  const x = ecran(recaler([S8(100, [10, 10, 10]), S8(100, [9, 9, 8]), S8(100, [7, 7, 6])]), null, R8()), d = { type: 3, title: 'T', actions: [] };
  assert.strictEqual(app.voixV4(x.E, x.res, 'Inconnu', '8-12'), null); assert.strictEqual(app.voixV4(x.E, x.res, EX, '15-20'), null); assert.strictEqual(app.voixV4(x.E, null, EX, '8-12'), null); assert.strictEqual(app.diagnosticVoixV4(d, null), d); });

// ── 3. Reduction ──
t('3. baisse acceptee : aucune nouvelle baisse avant 3 seances a la nouvelle charge, puis possible si la baisse continue', () => {
  const s = [S(-3, 95, [10, 10, 10], 0, '8-12'), S(0, 100, [10, 10, 10], 0, '8-12'), S(3, 100, [9, 9, 8], 0, '8-12'), S(6, 100, [8, 8, 8], [0, 0, 0], '8-12')]; s.push(S(-6, 90, [12, 12, 12], 0, '8-12'));
  const r8 = R({ repsTarget: '8-12' }), p = P(s, r8, null, 7).propositions[0]; assert.strictEqual(p.titre, 'Baisser de 100 à 95 kg'); const d = CE.enregistrerDecision(null, p, 'acceptee', matin(7)), rt = CE.appliquerProposition(r8, p, { le: matin(7) }).routines;
  s.push(S(9, 95, [8, 7, 7], [0, 0, 0], '8-12')); assert.deepStrictEqual(titres(P(s, rt, d, 10)), []); s.push(S(12, 95, [7, 6, 6], [0, 0, 0], '8-12')); const x = P(s, rt, d, 13); assert.deepStrictEqual(titres(x), []);
  assert.strictEqual(x.exercices[0].etat, 'regression', 'le cas serait bien une 2e baisse'); assert.ok(/déjà baissée/.test(x.v4.exercices[0].conseil)); s.push(S(15, 95, [5, 5, 5], [0, 0, 0], '8-12')); assert.deepStrictEqual(titres(P(s, rt, d, 16)), ['Baisser de 95 à 90 kg']); });
t('3. series differentes selon le jour : la serie est retiree la ou il y en a le plus, l autre jour ne change pas', () => {
  const s = [S(0, 100, [10, 10, 10], 0, '8-12'), S(3, 100, [9, 9, 8], 0, '8-12'), S(6, 100, [7, 7, 6], [0, 0, 0], '8-12')], fat = { sleep: 3, appetite: 3, motivation: 3, techDegrades: 3, heavyFeel: 3, _repondu: {} }; ['sleep', 'appetite', 'motivation', 'techDegrades', 'heavyFeel'].forEach(k => { fat._repondu[k] = D(6); });
  const ex = n => ({ name: EX, sets: n, repsTarget: '8-12', rest: 90 });
  for (const [a, b, ra, rb] of [[2, 4, 2, 3], [4, 3, 3, 3], [4, 4, 3, 3]]) { const rt = [{ id: 1, name: 'A', exercises: [ex(a)] }, { id: 2, name: 'B', exercises: [ex(b)] }], r = CE.propositionsAdaptation({ sessions: s, routines: rt, fatigue: fat }, { v4: true, maintenant: D(7) }), p = r.propositions[0];
    assert.strictEqual(p && p.type, 'series', JSON.stringify(titres(r))); const out = CE.appliquerProposition(rt, p, { le: matin(7) }); assert.ok(out.ok); assert.deepStrictEqual(out.routines.map(x => x.exercises[0].sets), [ra, rb]); } });

console.log('\n' + ok + '/' + (ok + ko) + ' tests passes'); process.exit(ko ? 1 : 0);
