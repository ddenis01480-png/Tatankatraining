// Corrections issues du banc d'essai (26/12/2026) : lot A (charge acceptee, series retirees), lot B (une seule voix), lot C (vraie stagnation).
const assert = require('assert'), CE = require('../coach-engine.js'), ARB = require('../coach-arbitre.js');
let ok = 0, n = 0; const t = (nom, f) => { n++; try { f(); ok++; console.log('OK ', nom); } catch (e) { console.log('FAIL', nom, '\n    ', e.message); } };
const EX = 'Développé couché haltères', J = k => new Date(Date.UTC(2026, 2, 1 + k)).toISOString().slice(0, 10);
const S = (k, rid, plage, w, reps, rir, ex) => ({ id: Date.parse(J(k) + 'T18:00:00Z'), date: J(k), routineId: rid, routineName: 'R' + rid, exercises: [{ name: ex || EX, repsTarget: plage, rest: 90, sets: reps.map((r, i) => ({ weight: String(w), reps: String(r), rir: rir ? String(rir[i]) : '', rirSaisi: !!rir, done: true })) }] });
const R = (id, plage, sets, ex) => ({ id: id, name: 'R' + id, exercises: [{ name: ex || EX, sets: sets || 3, repsTarget: plage, rest: 90 }] });
const v4 = (ses, rts, k, dec, fat) => { const d = { sessions: ses, routines: rts, decisions: dec, fatigue: fat }, base = CE.propositionsAdaptation(d, { v4: true, sansDeplacements: true, maintenant: J(k) }); return { base: base, g: ARB.arbitrer(CE, d, { maintenant: J(k), base: base }) }; };

// ── Lot A ──
const deux = [S(0, 1, '15-20', 10, [19, 20, 20], [2, 1, 1]), S(3, 2, '8-12', 12, [10, 10, 10], [2, 1, 1]), S(7, 1, '15-20', 10, [20, 20, 20], [2, 1, 1])], prog2 = [R(1, '15-20'), R(2, '8-12')];
const accepter = () => { const p = v4(deux, prog2, 8).base.propositions[0]; assert.ok(p && p.type === 'charge' && p.apres.charge === 12, 'hausse attendue'); const le = J(8) + 'T10:00:00Z', a = CE.appliquerProposition(prog2, p, { le: le }); return { p: p, routines: a.routines, dec: CE.enregistrerDecision(null, p, 'acceptee', le) }; };
t('A : une hausse acceptee survit a la seance de l autre fourchette, et s applique ensuite', () => {
  const x = accepter(), e = x.routines[0].exercises[0]; assert.strictEqual(CE.chargeCibleActive(e, deux), 12);
  const autre = deux.concat([S(10, 2, '8-12', 12, [10, 10, 11], [2, 1, 1])]); assert.strictEqual(CE.chargeCibleActive(e, autre), 12);
  const faite = autre.concat([S(14, 1, '15-20', 12, [15, 15, 15], [2, 1, 1])]); assert.strictEqual(CE.chargeCibleActive(e, faite), null);
  assert.strictEqual(x.routines[1].exercises[0].chargeCible, undefined);
});
t('A : fourchette changee a la main -> charge acceptee plus valable ; ancienne acceptation sans fourchette -> regle d avant', () => {
  const e = accepter().routines[0].exercises[0]; assert.strictEqual(CE.chargeCibleActive({ ...e, repsTarget: '10-15' }, deux), null);
  const vieux = { ...e }; delete vieux.chargeCiblePlage; assert.strictEqual(CE.chargeCibleActive(vieux, deux), 12);
  assert.strictEqual(CE.chargeCibleActive(vieux, deux.concat([S(10, 2, '8-12', 12, [10, 10, 11])])), null);
});
t('A : l essai de 2 seances compte seulement les seances de la fourchette concernee', () => {
  const x = accepter(), une = deux.concat([S(10, 2, '8-12', 12, [10, 10, 11], [2, 1, 1]), S(14, 1, '15-20', 12, [15, 15, 15], [2, 1, 1]), S(17, 2, '8-12', 12, [10, 11, 11], [2, 1, 1])]);
  const d1 = v4(une, x.routines, 18, x.dec).base.v4.exercices, dg = d1.find(y => y.fourchette === '15-20'); assert.strictEqual(dg.enEssai, true); assert.strictEqual(dg.bilan.resultat.seances, 1); assert.strictEqual(d1.find(y => y.fourchette === '8-12').bilan, null);
  const fin = une.concat([S(21, 1, '15-20', 12, [15, 15, 16], [2, 1, 1])]), d2 = v4(fin, x.routines, 22, x.dec).base.v4.exercices.find(y => y.fourchette === '15-20'); assert.strictEqual(d2.enEssai, false); assert.strictEqual(d2.bilan.resultat.statut, 'reussie');
});
t('A : fourchette de la decision retiree du programme -> l essai ne reste jamais bloque', () => {
  const x = accepter(), r = JSON.parse(JSON.stringify(x.routines)); r[0].exercises[0].repsTarget = '10-15';
  assert.strictEqual(CE.plageDecision(Object.values(x.dec.decisions)[0], CE.exercicesDuProgramme(r, z => z)), null);
});
t('A : serie retiree du programme -> jamais de conseil sur cette serie (V4) ; V1 inchangee', () => {
  const h = CE.historiqueExercice(CE.normaliserSeances([S(0, 1, '8-12', 30, [10, 10, 9, 9])], {}), EX), o = { fourchette: '8-12', seriesPrevues: 2, exercice: EX, aujourdhui: J(3) };
  const c = CE.conseilProgression(h, { ...o, seriesDuProgramme: true }); assert.strictEqual(c.action, 'ajouter_rep'); assert.ok(c.serie <= 2, 'serie ' + c.serie); assert.strictEqual(CE.conseilProgression(h, o).serie, 4);
});
module.exports = { t, S, R, J, v4, EX };
process.on('exit', () => { console.log('\n' + ok + '/' + n + ' tests passes'); if (ok !== n) process.exitCode = 1; });
