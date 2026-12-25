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

// ── 5. Annulation (vraies fonctions d'index.html) ──
const mem = {}, decl = ['function decisionCoach(', 'function annulerDecisionCoach('].map(fnSrc).join('\n'); app._canWriteUserData = () => true; app.__mem = mem;
const charge0 = app.load; vm.runInContext('load = k => __mem[k] === undefined ? null : JSON.parse(__mem[k]); var _ecrireVerifie = (k, v) => { if (__mem.plein) return false; __mem[k] = JSON.stringify(v); return true; };\n' + decl, app);
const Kr = 'it3_routines', lireM = k => JSON.parse(mem[k]);
const poser = (rt, o) => { Object.keys(mem).forEach(k => delete mem[k]); mem[Kr] = JSON.stringify(rt); const p = Object.assign({ id: 'p1', v4: true, titre: 'T', type: 'charge', cible: { exercice: EX, fourchette: '10-15', occurrences: rt.flatMap(r => r.exercises.map((e, i) => ({ routineId: r.id, index: i, n: e.name }))).filter(x => x.n === EX) }, avant: { charge: 40 }, apres: { charge: 45 } }, o); const a = app.decisionCoach(app.coachEngine(), p, 'acceptee', rt, matin(10)); assert.ok(a.ok, a.texte); };
const annuler = () => app.annulerDecisionCoach(app.coachEngine(), 'p1', matin(20));
const deux = () => [{ id: 1, name: 'A', exercises: [{ name: 'Autre', sets: 3, repsTarget: '8-12' }, { name: EX, sets: 3, repsTarget: '10-15', rest: 90 }] }, { id: 2, name: 'B', exercises: [{ name: EX, sets: 2, repsTarget: '10-15', rest: 60 }] }];
t('5. annuler sans autre changement : programme strictement identique a avant', () => { for (const o of [{}, { type: 'fourchette_temporaire', apres: { fourchette: '10-20', charge: 40, chargeSuivante: 45, origine: '10-15' } }, { type: 'fourchette_temporaire', apres: { fourchette: '10-20', charge: 35, chargeSuivante: 40, origine: '10-15' } }]) { poser(deux(), o); assert.notDeepStrictEqual(lireM(Kr), deux()); assert.ok(annuler().ok); assert.deepStrictEqual(lireM(Kr), deux()); assert.strictEqual(lireM('it3_coach_decisions').decisions.p1.annulee, true); } });
t('5. modifications manuelles gardees (series, repos, fourchette, nouvel exercice) et exercice deplace retrouve', () => { poser(deux()); const m = lireM(Kr); const [e] = m[0].exercises.splice(1, 1); e.sets = 5; e.rest = 120; e.repsTarget = '8-12'; m[1].exercises.unshift(e, { name: 'Ajout', sets: 1 }); mem[Kr] = JSON.stringify(m);
  assert.ok(annuler().ok); const x = lireM(Kr); assert.strictEqual(x[0].exercises.length, 1); assert.deepStrictEqual(x[1].exercises.map(y => [y.name, y.sets, y.repsTarget, y.chargeCible]), [[EX, 5, '8-12', undefined], ['Ajout', 1, undefined, undefined], [EX, 2, '10-15', undefined]]); });
t('5. valeur du coach deja changee a la main : elle est gardee ; telephone plein : rien ne change', () => { poser(deux()); const m = lireM(Kr); m[0].exercises[1].chargeCible = 42.5; m[1].exercises[0].chargeCible = 42.5; mem[Kr] = JSON.stringify(m); const r1 = annuler(); assert.ok(r1.ok && /toi-même/.test(r1.texte)); assert.deepStrictEqual(lireM(Kr), m);
  poser(deux()); const avant = Object.assign({}, mem); mem.plein = 1; assert.strictEqual(annuler().ok, false); delete mem.plein; assert.deepStrictEqual(Object.assign({}, mem), avant); });

// ── 4. Reprise d'une ancienne seance (vraie fonction) ──
const reprendre = (seance, routines) => { const c = { String, parseInt, isNaN, routines, estActivation: e => !!e.activation, setShowHistory() {}, setCurrentSets: v => { c.out = v; } }; vm.createContext(c); vm.runInContext(fnSrc('  function replaySession(') + '; ', c); const gel = JSON.stringify(seance); c.replaySession(seance); assert.strictEqual(JSON.stringify(seance), gel, 'seance d origine intacte'); return c.out; };
t('4. reprise : fourchette et repos de la seance d origine ; sinon du programme actuel ; jamais du programme fixe', () => {
  const s = { routineId: 1, routineName: 'X', exercises: [{ name: 'Élévations latérales haltères', repsTarget: '20-30', rest: 75, sets: [{ weight: 8, reps: 25 }] }, { name: 'Développé militaire haltères', sets: [{ weight: 20, reps: 8 }] }, { name: 'Inconnu', sets: [] }] };
  const x = reprendre(s, [{ id: 2, exercises: [{ name: 'Développé militaire haltères', repsTarget: '5-6', rest: 200 }] }, { id: 1, exercises: [{ name: 'Développé militaire haltères', repsTarget: '6-8', rest: 150, note: 'n' }] }]).exercises;
  assert.deepStrictEqual(x.map(e => [e.repsTarget, e.rest]), [['20-30', 75], ['6-8', 150], ['8-12', 90]]); assert.strictEqual(x[0].sets[0].weight, 8); assert.strictEqual(x[1].note, 'n'); });

// ── Copie reelle ──
if (process.env.REF_FILE) t('COPIE REELLE : reprises fideles, donnees jamais modifiees, aucune contradiction restante', () => {
  const v = JSON.parse(fs.readFileSync(process.env.REF_FILE, 'utf8'))[0], gel = JSON.stringify(v); let nb = 0, contradictions = 0, avantLot = 0;
  v.sessions.forEach(s => { reprendre(s, v.routines).exercises.forEach((e, i) => { const o = s.exercises[i]; if (o.repsTarget) assert.strictEqual(e.repsTarget, o.repsTarget); if (o.rest) assert.strictEqual(e.rest, o.rest); nb++; }); });
  const E = app.coachEngine(); app.load = () => null; vm.runInContext('load = () => null', app);
  [...new Set(v.sessions.map(s => s.date))].slice(-60).forEach(dt => { const ss = v.sessions.filter(s => s.date <= dt), res = E.propositionsAdaptation({ sessions: ss, routines: v.routines }, { v4: true, maintenant: dt, normaliserNom: app.cleExercice });
    v.routines.flatMap(r => r.exercises).forEach(e => { const vx = app.voixV4(E, res, e.name, e.repsTarget); if (!vx) return; const h = E.historiqueExercice(E.normaliserSeances(ss, { normaliserNom: app.cleExercice }), app.cleExercice(e.name)), al = E.analyseExercice(h, { fourchette: E.lireFourchette(e.repsTarget) }).alerte; if (!al) return;
      const type = { regression: 3, plafond: 2, progression_trop_rapide: 1 }[al.code]; if (!type) return; avantLot++; const d = app.diagnosticVoixV4({ type, title: 'T', actions: ['Reduis', 'Monte la charge'] }, vx); if (/Reduis|Monte la charge/.test(JSON.stringify(d))) contradictions++; }); });
  assert.strictEqual(contradictions, 0); assert.strictEqual(JSON.stringify(v), gel); console.log('     (' + v.sessions.length + ' seances, ' + nb + ' exercices repris, ' + avantLot + ' anciennes alertes, 0 contradiction)'); });

console.log('\n' + ok + '/' + (ok + ko) + ' tests passes'); process.exit(ko ? 1 : 0);
