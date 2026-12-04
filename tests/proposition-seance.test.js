// Lancer : node tests/proposition-seance.test.js
// Coach V4, SEANCE EN COURS : la proposition de charge d'un exercice s'affiche dans sa carte, avec Accepter / Refuser.
// Le VRAI code d'index.html tourne dans un faux navigateur avec le vrai moteur : meme calcul et meme enregistrement que l'accueil.
const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');
process.env.TZ = 'Europe/Paris';
const SRC = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const ENGINE = fs.readFileSync(path.join(__dirname, '..', 'coach-engine.js'), 'utf8');
const cut = (a, b) => { const i = SRC.indexOf(a); if (i < 0) throw new Error('marqueur ' + a); const j = SRC.indexOf(b, i); if (j < 0) throw new Error('fin ' + b); return SRC.slice(i, j); };
const fnSrc = sig => { const i = SRC.indexOf(sig); if (i < 0) throw new Error('fonction ' + sig); let d = 0; for (let p = SRC.indexOf('{', i); p < SRC.length; p++) { if (SRC[p] === '{') d++; if (SRC[p] === '}' && --d === 0) return SRC.slice(i, p + 1); } };
const CODE = cut('var supabase = null;', '// Migration legacy') + '\n' + cut('const KEYS = {', 'function analyzeEx(') + '\n' + fnSrc('function coachEngine()') + '\n' +
  fnSrc('function _ecrireVerifie(') + '\n' + fnSrc('function classementsStock(') + '\n' + fnSrc('function cleExercice(') + '\n' + fnSrc('function optionsMuscles(') + '\n' + fnSrc('function decisionCoach(') + '\n' +
  fnSrc('function _coachOptions(') + '\n' + fnSrc('function calculPropositionsCoach(') + '\n' + fnSrc('function propositionSeanceExercice(') + '\n' + fnSrc('function exerciceSeanceApresAcceptation(') + '\n' + fnSrc('function conseilV4Seance(') +
  '\nthis.__set = (u, uidEtat) => { currentUser = u; _stateUid = uidEtat; };';
const U = { id: 'compte-test-A' }, NS = k => k + '_u_' + U.id;
const AD = 'Adducteurs machine', J = '2026-12-04';
const addDays = (d, n) => { const p = d.split('-').map(Number); return new Date(Date.UTC(p[0], p[1] - 1, p[2] + n)).toISOString().slice(0, 10); };
const st = (txt, rir) => txt.split(',').map((y, i) => { const [w, r] = y.split('x').map(Number); const v = rir ? rir[i] : null; return { weight: String(w), reps: String(r), rir: v === null || v === undefined ? '' : v, rirSaisi: v !== null && v !== undefined, done: true }; });
const SESSIONS = [['30x44,30x42,30x40', null], ['30x50,30x50,30x50', [1, 1, 1]], ['37.5x30,37.5x30,37.5x28', null], ['35x45,35x44,35x42', [2, 1, 1]], ['35x50,35x50,35x50', [2, 1, 1]], ['35x50,35x50,35x50', [2, 1, 1]]]
  .map((x, i) => ({ id: Date.parse(addDays(J, -30 + i * 5) + 'T18:00:00Z'), date: addDays(J, -30 + i * 5), routineId: 1, routineName: 'Jambes', exercises: [{ name: AD, repsTarget: '30-50', sets: st(x[0], x[1]) }] }));
const ROUTINES = [{ id: 1, name: 'Jambes', exercises: [{ name: AD, sets: 3, repsTarget: '30-50', rest: 60 }] }, { id: 2, name: 'Haut', exercises: [{ name: 'Rowing', sets: 3, repsTarget: '8-12' }] }];

// Cas reel de David (Adducteurs, 30/11) : aucune charge connue au-dessus de 35 kg -> aucune proposition, seulement un conseil.
const SANS_DESSUS = SESSIONS.filter(x => x.exercises[0].sets[0].weight !== '37.5');
function appareil(seances) {
  const m = { [NS('it3_sessions')]: JSON.stringify(seances || SESSIONS), [NS('it3_routines')]: JSON.stringify(ROUTINES), [NS('it3_fatigue')]: JSON.stringify({ sleep: 0, appetite: 0 }) };
  const ls = { getItem: k => (k in m ? m[k] : null), setItem: (k, v) => { m[k] = String(v); }, removeItem: k => { delete m[k]; } };
  const ctx = { console: { warn() {}, log() {}, error() {} }, JSON, Math, Date, Array, Object, Promise, Error, String, Number, parseInt, parseFloat, isFinite, isNaN, setTimeout, localStorage: ls, alert() {} };
  ctx.window = ctx; vm.createContext(ctx); vm.runInContext(ENGINE, ctx); vm.runInContext(CODE, ctx); ctx.__set(U, U.id);
  const lire = k => (m[NS(k)] === undefined ? null : JSON.parse(m[NS(k)]));
  return { ctx, m, lire, CE: ctx.CoachEngine,
    calcul: () => ctx.calculPropositionsCoach(ctx.CoachEngine, lire('it3_sessions'), lire('it3_routines'), lire('it3_fatigue'), lire('it3_coach_decisions'), true) };
}
// Exercice tel que la seance en cours le contient au demarrage (2 series pas encore faites, 1 deja validee).
const exSeance = () => ({ name: AD, repsTarget: '30-50', sets: [{ weight: '35', reps: '50', done: true }, { weight: '35', reps: '', done: false }, { weight: '35', reps: '', done: false }] });
const tests = []; const t = (n, f) => tests.push([n, f]);

t('La carte trouve la proposition V4 de charge de l\'exercice (seance du programme qui le contient)', () => {
  const a = appareil(), res = a.calcul(), p = a.ctx.propositionSeanceExercice(a.CE, res, AD, '30-50', 1);
  assert.ok(p, 'proposition attendue : ' + JSON.stringify(res.propositions.map(x => [x.type, x.titre])));
  assert.ok(p.v4 && (p.type === 'charge' || p.type === 'fourchette_temporaire'), p.type);
  assert.strictEqual(p.avant.charge, 35);
});
t('Pas de carte : seance libre, autre programme, autre fourchette, autre exercice', () => {
  const a = appareil(), res = a.calcul(), f = a.ctx.propositionSeanceExercice;
  assert.strictEqual(f(a.CE, res, AD, '30-50', null), null);
  assert.strictEqual(f(a.CE, res, AD, '30-50', 2), null);
  assert.strictEqual(f(a.CE, res, AD, '8-12', 1), null);
  assert.strictEqual(f(a.CE, res, 'Rowing', '8-12', 2), null);
});
t('Meme calcul que l\'accueil : la proposition de la carte est celle de la liste de l\'accueil (meme id)', () => {
  const a = appareil(), res = a.calcul(), p = a.ctx.propositionSeanceExercice(a.CE, res, AD, '30-50', 1);
  const accueil = a.CE.propositionsAdaptation({ sessions: a.lire('it3_sessions'), routines: a.lire('it3_routines'), fatigue: a.lire('it3_fatigue'), decisions: a.lire('it3_coach_decisions') }, Object.assign({ normaliserNom: a.ctx.cleExercice, sansDeplacements: false }, a.ctx.optionsMuscles(a.CE), { v4: true }));
  assert.ok(accueil.propositions.some(x => x.id === p.id));
});
t('Accepter dans la carte : programme archive puis mis a jour, decision enregistree ; la proposition disparait (accueil compris)', () => {
  const a = appareil(), avant = a.m[NS('it3_routines')], seances = a.m[NS('it3_sessions')];
  const p = a.ctx.propositionSeanceExercice(a.CE, a.calcul(), AD, '30-50', 1), r = a.ctx.decisionCoach(a.CE, p, 'acceptee', a.lire('it3_routines'), J + 'T15:00:00.000Z');
  assert.ok(r.ok, r.texte);
  assert.strictEqual(JSON.stringify(a.lire('it3_routines_historique').versions[0].routines), avant);
  assert.strictEqual(a.lire('it3_coach_decisions').decisions[p.id].statut, 'acceptee');
  assert.strictEqual(a.m[NS('it3_sessions')], seances, 'seances jamais touchees');
  assert.strictEqual(a.ctx.propositionSeanceExercice(a.CE, a.calcul(), AD, '30-50', 1), null);
});
t('Accepter : seules les series PAS ENCORE validees de la seance prennent la nouvelle charge et les reps visees', () => {
  const a = appareil(), p = a.ctx.propositionSeanceExercice(a.CE, a.calcul(), AD, '30-50', 1);
  const r = a.ctx.decisionCoach(a.CE, p, 'acceptee', a.lire('it3_routines'), J + 'T15:00:00.000Z');
  const e = a.ctx.exerciceSeanceApresAcceptation(a.CE, exSeance(), r.routines, 1, a.lire('it3_sessions'));
  const exR = r.routines[0].exercises[0];
  assert.strictEqual(JSON.stringify(e.sets[0]), JSON.stringify(exSeance().sets[0]), 'serie validee intacte');
  if (exR.chargeCible) {
    assert.strictEqual(e.chargeAcceptee, exR.chargeCible);
    assert.deepStrictEqual(e.sets.slice(1).map(s => [s.weight, s.repsCible]), [[String(exR.chargeCible), 30], [String(exR.chargeCible), 30]]);
  }
  assert.strictEqual(e.repsTarget, exR.repsTarget);
});
t('Refuser dans la carte : programme inchange, rien d\'archive, decision « refusee » ; plus proposee (accueil compris)', () => {
  const a = appareil(), avant = a.m[NS('it3_routines')];
  const p = a.ctx.propositionSeanceExercice(a.CE, a.calcul(), AD, '30-50', 1), r = a.ctx.decisionCoach(a.CE, p, 'refusee', a.lire('it3_routines'), J + 'T15:00:00.000Z');
  assert.ok(r.ok && !r.routines);
  assert.strictEqual(a.m[NS('it3_routines')], avant);
  assert.strictEqual(a.lire('it3_routines_historique'), null);
  assert.strictEqual(a.lire('it3_coach_decisions').decisions[p.id].statut, 'refusee');
  assert.strictEqual(a.ctx.propositionSeanceExercice(a.CE, a.calcul(), AD, '30-50', 1), null);
});
t('Charge suivante inconnue : pas de carte a valider, le conseil V4 s\'affiche dans la carte (plus de renvoi vers l\'accueil)', () => {
  const a = appareil(SANS_DESSUS), res = a.calcul();
  assert.strictEqual(a.ctx.propositionSeanceExercice(a.CE, res, AD, '30-50', 1), null);
  assert.ok(!res.propositions.some(p => p.cible.exercice === AD), 'l\'accueil n\'a rien non plus');
  assert.ok(/plus petite charge disponible au-dessus de 35 kg/.test(a.ctx.conseilV4Seance(a.CE, res, AD, '30-50')), a.ctx.conseilV4Seance(a.CE, res, AD, '30-50'));
  assert.strictEqual(a.ctx.conseilV4Seance(a.CE, res, AD, '8-12'), null);
  assert.ok(!/accueil/i.test(SRC.slice(SRC.indexOf('function coachConseilAffichage('), SRC.indexOf('function coachDiagAffichage('))), 'plus de renvoi vers l\'accueil dans la carte');
});
t('Preview coach-seance : base de TEST tatanka-test, jamais la production ; production inchangee', () => {
  const E = require(path.join(__dirname, '..', 'outils', 'env-appli.js')), loc = u => { const x = new URL(u); return { protocol: x.protocol, host: x.host, hostname: x.hostname, port: x.port }; };
  const e = E.preparer(loc('https://tatankatraining-git-coach-seance-ddenis01480-1492s-projects.vercel.app/'));
  assert.ok(e.autorise && !e.production && e.config.nom === 'tatanka-test', JSON.stringify(e));
  assert.strictEqual(E.preparer(loc('https://tatankatraining.vercel.app/')).config.nom, 'production');
  assert.ok(SRC.indexOf('"tatankatraining-git-coach-seance-ddenis01480-1492s-projects.vercel.app"') > 0, 'index.html a la meme liste');
});
t('Exercice absent du programme mis a jour : l\'exercice de la seance reste tel quel', () => {
  const a = appareil(), e = exSeance();
  assert.strictEqual(a.ctx.exerciceSeanceApresAcceptation(a.CE, e, ROUTINES, 2, SESSIONS), e);
});

let ok = 0; for (const [n, f] of tests) { try { f(); ok++; console.log('  OK   ' + n); } catch (e) { console.log('  ECHEC ' + n + '\n       ' + e.message); } }
console.log(ok + '/' + tests.length + ' tests passes'); if (ok !== tests.length) process.exit(1);
