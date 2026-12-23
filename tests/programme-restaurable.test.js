// Lancer : node tests/programme-restaurable.test.js
// Lot 1, correction 2 : le programme est archive avant suppression / modification / Reparer, et restaurable. Vrai code d'index.html.
const { SRC, assert, vm } = require('./_harness.js');
const fnSrc = sig => { const i = SRC.indexOf(sig); assert.ok(i >= 0, sig); let d = 0; for (let p = SRC.indexOf('{', SRC.indexOf(')', i)); p < SRC.length; p++) { if (SRC[p] === '{') d++; if (SRC[p] === '}' && --d === 0) return SRC.slice(i, p + 1); } };
const K = { routines: 'it3_routines', routinesHistorique: 'it3_routines_historique', sessions: 'it3_sessions' };
function ctx(routines) {
  const m = {}, st = { plein: false }, c = { JSON, Array, String, Object, Date, Set, isNaN, console, KEYS: K, alertes: [], etat: null, vue: null };
  c.load = k => m[k] ? JSON.parse(m[k]) : null; c.save = (k, v) => { if (st.plein) return false; m[k] = JSON.stringify(v); return true; };
  c._ecrireVerifie = (k, v) => c.save(k, v) === true; c._canWriteUserData = () => true; c.alert = t => c.alertes.push(t); c.confirm = () => true;
  if (routines) m[K.routines] = JSON.stringify(routines); m[K.sessions] = '[1,2,3]'; c.routines = routines; c.setRoutines = v => { c.routines = v; }; c.setView = v => { c.vue = v; }; c.setShowArchives = () => {};
  vm.createContext(c);
  vm.runInContext('var MAX_ARCHIVES_MANUELLES = 60, ARCHIVE_ECHEC = "ECHEC", editing = null;' + ['function archiverProgramme(', 'function programmesArchives(', 'function motifArchive(', 'function dateArchive(', 'function restaurerProgramme(', '  function saveRoutine()', '  function deleteRoutine(', '  function restaurer('].map(fnSrc).join('\n'), c);
  return { c, m, st, prog: () => JSON.parse(m[K.routines]), h: () => (c.load(K.routinesHistorique) || { versions: [] }).versions };
}
const R = n => ({ id: n, name: 'R' + n, exercises: [{ name: 'Squat', sets: 4, repsTarget: '10-15', chargeCible: 50 }] }), P = () => [1, 2, 3, 4, 5, 6].map(R), eq = (a, b) => assert.deepStrictEqual(JSON.parse(JSON.stringify(a)), JSON.parse(JSON.stringify(b)));
let ok = 0, ko = 0; const t = (n, f) => { try { f(); ok++; console.log('OK   ' + n); } catch (e) { ko++; console.log('FAIL ' + n + ' : ' + e.message); } };

t('supprimer puis restaurer : programme strictement identique, seances intactes, etat intermediaire toujours restaurable', () => {
  const x = ctx(P()); x.c.deleteRoutine(3); assert.strictEqual(x.prog().length, 5); const a = x.c.programmesArchives(x.c.routines); assert.strictEqual(a.length, 1); assert.ok(/suppression de « R3 »/.test(x.c.motifArchive(a[0])));
  x.c.restaurer(a[0]); eq(x.prog(), P()); eq(x.c.routines, P()); assert.strictEqual(x.m[K.sessions], '[1,2,3]');
  const b = x.c.programmesArchives(x.c.routines); assert.strictEqual(b[0].routines.length, 5); x.c.restaurer(b[0]); assert.strictEqual(x.prog().length, 5); });
t('modifier une routine : ancienne version archivee ; enregistrer sans rien changer ou creer une routine : aucune archive', () => {
  const x = ctx(P()); x.c.editing = R(2); x.c.saveRoutine(); assert.strictEqual(x.h().length, 0);
  x.c.editing = R(9); x.c.saveRoutine(); assert.strictEqual(x.h().length, 0); assert.strictEqual(x.prog().length, 7);
  const e = R(2); e.exercises[0].sets = 3; x.c.editing = e; x.c.saveRoutine(); assert.strictEqual(x.h().length, 1); assert.strictEqual(x.h()[0].routines[1].exercises[0].sets, 4); assert.strictEqual(x.prog()[1].exercises[0].sets, 3); });
t('telephone plein : suppression, modification et restauration refusees, programme inchange', () => {
  const x = ctx(P()); x.c.deleteRoutine(1); const a = x.c.programmesArchives(x.c.routines)[0], avant = Object.assign({}, x.m); x.st.plein = true;
  x.c.deleteRoutine(2); x.c.editing = Object.assign(R(2), { name: 'Z' }); x.c.saveRoutine(); x.c.restaurer(a); eq(x.m, avant); assert.strictEqual(x.c.alertes.length, 3); assert.strictEqual(x.c.routines.length, 5); });
t('archives du coach : visibles, restaurables et jamais retirees ; 60 archives manuelles au plus', () => {
  const x = ctx(P()); x.m[K.routinesHistorique] = JSON.stringify({ version: 1, versions: [{ le: 1, proposition: 'charge|squat', routines: [R(7)] }, { le: 2, proposition: 'charge|squat|annulation', routines: [R(8)] }] });
  assert.strictEqual(x.c.programmesArchives(P()).length, 2);
  for (let i = 0; i < 70; i++) { x.m[K.routines] = JSON.stringify([Object.assign(R(1), { name: 'v' + i })]); assert.ok(x.c.archiverProgramme('test', 10 + i)); }
  const h = x.h(); assert.strictEqual(h.length, 62); assert.deepStrictEqual(h.slice(0, 2).map(v => v.le), [1, 2]); assert.strictEqual(h[2].routines[0].name, 'v10'); });
t('archive abimee (routines illisibles) : ignoree, aucun plantage', () => { const x = ctx(P()); x.m[K.routinesHistorique] = JSON.stringify({ versions: [null, { le: 1 }, { le: 2, routines: [{}] }, { le: 3, routines: [] }] }); assert.strictEqual(x.c.programmesArchives(P()).length, 0); });
t('Reparer : archive AVANT d effacer, arret si l archivage echoue', () => { const i = SRC.indexOf("Réparer l'app ?"), b = SRC.slice(i, i + 1600);
  assert.ok(b.indexOf('archiverProgramme(') > 0 && b.indexOf('archiverProgramme(') < b.indexOf('if (!range)') && b.indexOf('if (!range)') < b.indexOf('lsRemoveNs(k)')); });
console.log('\n' + ok + '/' + (ok + ko) + ' tests passes'); process.exit(ko ? 1 : 0);
