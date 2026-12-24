// Lancer : node tests/enregistrement-alerte.test.js
// Lot 1, correction 1 : chaque ecriture est relue ; telephone plein => message clair, seance en cours conservee, export propose.
// Vrai code d'index.html (lsSetNs, save, saveSession), faux stockage avec une limite de taille.
const { SRC, assert, vm } = require('./_harness.js');
const fnSrc = sig => { const i = SRC.indexOf(sig); assert.ok(i >= 0, sig); let d = 0; for (let p = SRC.indexOf('{', i); p < SRC.length; p++) { if (SRC[p] === '{') d++; if (SRC[p] === '}' && --d === 0) return SRC.slice(i, p + 1); } };
function contexte(limite, compte) {
  const m = {}, alertes = [], etat = { limite };
  const ls = { getItem: k => k in m ? m[k] : null, removeItem: k => { delete m[k]; },
    setItem: (k, v) => { const t = Object.keys(m).reduce((a, x) => a + (x === k ? 0 : m[x].length), 0) + String(v).length; if (t > etat.limite) { const e = new Error('quota'); e.name = 'QuotaExceededError'; throw e; } m[k] = String(v); } };
  const c = { localStorage: ls, alert: t => alertes.push(t), confirm: () => false, setTimeout: f => f(), JSON, Array, String, Object, Date, Math, parseInt, parseFloat, isNaN, Number, console };
  c.window = c; vm.createContext(c);
  vm.runInContext('var currentUser=' + (compte === false ? 'null' : '{id:"A"}') + ', _stateUid="A", _betaGateBlocked=false;' + ['function nsKey(', 'function _canWriteUserData(', 'function lsGetNs(', 'function _copieDurable(', 'function lsSetNs(', 'function _signalerEchecEnregistrement(', 'function lsRemoveNs(', 'function load(k)', 'function save(k, v)', 'function parseRir('].map(fnSrc).join('\n')
    + '\nvar _echecsEnregistrement = {}, _echecSilencieux = false;', c);
  return { c, m, alertes, etat };
}
let ok = 0, ko = 0; const t = (n, f) => { try { f(); ok++; console.log('OK   ' + n); } catch (e) { ko++; console.log('FAIL ' + n + ' : ' + e.message); } };
const seance = id => ({ id, date: '2026-12-01', routineName: 'X', exercises: [{ name: 'Squat', sets: [{ weight: 100, reps: 8 }] }] });

t('usage normal : ecrit, relu, aucun message', () => { const x = contexte(1e6); assert.strictEqual(x.c.save('it3_sessions', [seance(1)]), true); assert.strictEqual(x.alertes.length, 0); assert.strictEqual(x.c.load('it3_sessions').length, 1); });
t('telephone plein : echec signale UNE fois, ancienne donnee intacte, puis nouveau message seulement apres un retour a la normale', () => {
  const x = contexte(300); x.c.save('it3_sessions', [seance(1)]); const avant = x.m.it3_sessions_u_A;
  const gros = Array.from({ length: 9 }, (_, i) => seance(i));
  assert.strictEqual(x.c.save('it3_sessions', gros), false); x.c.save('it3_sessions', gros);
  assert.strictEqual(x.alertes.length, 1); assert.ok(/EXPORTER MES DONNEES/.test(x.alertes[0])); assert.strictEqual(x.m.it3_sessions_u_A, avant);
  x.etat.limite = 1e6; assert.strictEqual(x.c.save('it3_sessions', gros), true); x.etat.limite = 300; x.c.save('it3_sessions', gros.concat(gros)); assert.strictEqual(x.alertes.length, 2); });
t('ecriture acceptee mais non conservee (relecture differente) : echec signale', () => { const x = contexte(1e6); x.c.localStorage.setItem = () => {}; assert.strictEqual(x.c.save('it3_sessions', [1]), false); assert.strictEqual(x.alertes.length, 1); });
t('aucun compte charge : rien ecrit, aucun message, resultat null', () => { const x = contexte(1e6, false); assert.strictEqual(x.c.save('it3_routines', []), null); assert.strictEqual(x.alertes.length, 0); assert.deepStrictEqual(x.m, {}); });

// Fin de seance reelle
function terminer(limite, accepteExport) {
  const x = contexte(1e6), c = x.c; c.save('it3_sessions', [seance(1)]);
  const cours = { routineId: 'p', routineName: 'P', exercises: [{ name: 'Squat', repsTarget: '8-12', sets: [{ weight: '100', reps: '8', rir: '1', rirSaisi: true, done: true }] }] };
  c.lsSetNs('it3_current_session', JSON.stringify(cours)); const avant = Object.assign({}, x.m); x.etat.limite = limite;
  const out = { set: 0, exporte: null, questions: [], sauvegardes: 0, fini: false }; c.confirm = q => { out.questions.push(q); return accepteExport; };
  Object.assign(c, { currentSets: cours, sessions: c.load('it3_sessions'), setSessions: () => { out.set++; }, KEYS: { sessions: 'it3_sessions', routines: 'r', cycle: 'c', supps: 's', fatigue: 'f' },
    today: () => '2026-12-23', estActivation: () => false, coachEngine: () => null, horsActivation: l => l, analyzeEx: () => null, exporter: l => { out.exporte = l; },
    setSessionRecovered() {}, autoBackup: () => { out.sauvegardes++; throw new Error('FIN'); } });
  vm.runInContext(fnSrc('  function saveSession() {') + '; try { saveSession(); } catch (e) { if (e.message !== "FIN") throw e; }', c);
  return { out, x, avant };
}
t('TERMINER telephone plein : seance en cours et historique intacts, rien annonce comme enregistre, export AVEC la derniere seance', () => {
  const { out, x, avant } = terminer(380, true); assert.strictEqual(out.questions.length, 1); assert.ok(/n'a PAS pu/.test(out.questions[0]));
  assert.deepStrictEqual(x.m, avant); assert.strictEqual(out.set, 0); assert.strictEqual(out.sauvegardes, 0); assert.strictEqual(out.exporte.length, 2); assert.strictEqual(x.alertes.length, 0); });
t('TERMINER telephone plein, export refuse : seance en cours toujours conservee', () => { const { out, x, avant } = terminer(380, false); assert.deepStrictEqual(x.m, avant); assert.strictEqual(out.exporte, null); });
t('TERMINER normal : seance enregistree, seance en cours retiree, aucun message', () => { const { out, x } = terminer(1e6, true); assert.strictEqual(out.questions.length, 0); assert.strictEqual(x.c.load('it3_sessions').length, 2); assert.strictEqual(x.m.it3_current_session_u_A, undefined); assert.strictEqual(out.sauvegardes, 1); });
console.log('\n' + ok + '/' + (ok + ko) + ' tests passes'); process.exit(ko ? 1 : 0);
