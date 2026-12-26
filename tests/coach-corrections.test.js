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

// ── Lot B : ce que l'utilisateur lit vraiment (fonctions d'index.html) ──
const fs = require('fs'), vm = require('vm'), SRC = fs.readFileSync(require('path').join(__dirname, '..', 'index.html'), 'utf8');
const fn = sig => { const i = SRC.indexOf(sig); assert.ok(i > 0, sig); let d = 0; for (let p = SRC.indexOf('{', SRC.indexOf(')', i)); p < SRC.length; p++) { if (SRC[p] === '{') d++; if (SRC[p] === '}' && --d === 0) return SRC.slice(i, p + 1); } };
const ui = { console, window: { TatankaArbitre: ARB }, TATANKA_ENV: { coach: { coachGlobal: true, sansDeplacements: true } }, cleExercice: x => x, optionsMuscles: () => ({}), _coachOptions: () => ({ coachGlobal: true }), pluriel1: (k, m) => k + ' ' + m };
vm.createContext(ui); vm.runInContext(['function avecCoachGlobal(', 'function voixV4(', 'function conseilFatigueSeance(', 'function enteteAccueil(', 'function coachConseilAffichage('].map(fn).join('\n'), ui);
const noms = ['Développé couché haltères', 'Rowing machine dos haut', 'Leg extension machine', 'Curl barre EZ', 'Extension triceps overhead câble'];
const seance = (k, w, reps) => ({ id: Date.parse(J(k) + 'T18:00:00Z'), date: J(k), routineId: 1, routineName: 'R1', exercises: noms.map(x => ({ name: x, repsTarget: '8-12', rest: 90, sets: reps.map((q, i) => ({ weight: String(w), reps: String(q), rir: String([2, 1, 1][i]), rirSaisi: true, done: true })) })) });
const rt5 = [{ id: 1, name: 'R1', exercises: noms.map(x => ({ name: x, sets: 3, repsTarget: '8-12', rest: 90 })) }], suite = l => l.map((r, i) => seance(i * 4, 40, r));
const complet = (ses, k, fat) => { const d = { sessions: ses, routines: rt5, decisions: null, fatigue: fat }; return ui.avecCoachGlobal(CE, CE.propositionsAdaptation(d, { v4: true, sansDeplacements: true, maintenant: J(k) }), d); };
const fiche = (k, v) => { const f = { _repondu: {} }; CE.FATIGUE_CRITERES.forEach(c => { f[c.cle] = v; f._repondu[c.cle] = J(k); }); return f; };
t('B : fatigue generale -> accueil et seance disent la meme chose, aucune charge a valider', () => {
  const r = complet(suite([[10, 10, 10], [10, 10, 11], [10, 11, 11], [11, 11, 11], [10, 10, 10], [9, 9, 9], [8, 8, 8]]), 25); assert.strictEqual(r.global.statut, 'fatigue'); assert.strictEqual(r.propositions.length, 0);
  noms.forEach(x => { const m = ui.conseilFatigueSeance(CE, r, x, '8-12').msg; assert.ok(/garde 40 kg, sans chercher de répétition en plus/.test(m) && !/vise \d+ rep/.test(m), m); });
  assert.strictEqual(ui.conseilFatigueSeance(CE, r, noms[0], '8-12', 42.5), null, 'une charge deja acceptee reste affichee');
});
t('B : fatigue, exercice au poids du corps et fenetre de debut de seance -> meme consigne', () => {
  const pdc = suite([[10, 10, 10], [10, 10, 11]]); pdc.forEach(s => s.exercises.push({ name: 'Mollets debout machine', repsTarget: '30-50', rest: 60, sets: [40, 40, 41].map(q => ({ weight: '1', reps: String(q), done: true })) }));
  const d = { sessions: pdc, routines: [{ ...rt5[0], exercises: rt5[0].exercises.concat([{ name: 'Mollets debout machine', sets: 3, repsTarget: '30-50', rest: 60 }]) }], fatigue: fiche(5, 3) };
  const long = suite([[9, 9, 9], [9, 9, 10], [9, 10, 10], [10, 10, 10]]); long.forEach(s => s.exercises.push(pdc[0].exercises[5])); d.sessions = long; d.fatigue = fiche(13, 3);
  const r = ui.avecCoachGlobal(CE, CE.propositionsAdaptation(d, { v4: true, sansDeplacements: true, maintenant: J(13) }), d), m = ui.conseilFatigueSeance(CE, r, 'Mollets debout machine', '30-50'); assert.ok(m && /garde le poids du corps, sans chercher/.test(m.msg), JSON.stringify(m));
  assert.ok(/_coachV4Actif\(\) && adaptModal\.fatigue\.statut === "complet" \? "Garde tes charges, sans chercher/.test(SRC));
});
t('B : fatigue declaree -> meme consigne partout, aucune hausse proposee', () => {
  const s = suite([[10, 10, 10], [10, 10, 11], [10, 11, 11], [11, 11, 11], [11, 11, 12], [11, 12, 12], [12, 12, 12]]); s.unshift(seance(-10, 42.5, [8, 8, 8]));
  const sans = complet(s, 25), avec = complet(s, 25, fiche(25, 3)); assert.ok(sans.propositions.some(p => p.apres.charge > p.avant.charge), 'hausse attendue sans fatigue'); assert.strictEqual(avec.propositions.length, 0);
  assert.ok(/récupère d'abord/.test(avec.global.message) && /Garde tes charges/.test(avec.global.detail)); assert.ok(/Fatigue élevée déclarée : garde 40 kg/.test(ui.conseilFatigueSeance(CE, avec, noms[0], '8-12').msg)); assert.strictEqual(ui.conseilFatigueSeance(CE, sans, noms[0], '8-12'), null);
  assert.ok(/sans forcer/.test(ui.enteteAccueil({ ...avec.global, statut: 'essai' }, { charges: [] }).texte));
});
t('B : « progression normale » seulement quand l exercice progresse', () => {
  const c = l => complet(suite(l), (l.length - 1) * 4 + 1).v4.exercices[0].conseil;
  assert.ok(/progression normale/.test(c([[9, 9, 9], [9, 9, 10], [9, 10, 10], [10, 10, 10]]))); assert.ok(/sans progrès pour l'instant/.test(c([[10, 10, 10], [10, 10, 10], [10, 10, 10], [10, 10, 10]]))); assert.ok(/légère baisse/.test(c([[10, 10, 10], [10, 10, 10], [10, 10, 10], [9, 9, 9]])));
});
t('B : « RIR faible » seulement si la V4 juge l effort trop dur ; V1 inchangee ; texte de l essai exact', () => {
  const c = { action: 'ajouter_rep', serie: 3, reps: 11, charge: 40, rir: { note: 'prudence' }, fourchette: { min: 8, max: 12 } };
  assert.ok(!/RIR faible/.test(ui.coachConseilAffichage(c, { v4: true, effort: 'conforme' }).msg)); assert.ok(/RIR faible/.test(ui.coachConseilAffichage(c, { v4: true, effort: 'difficile' }).msg)); assert.ok(/RIR faible/.test(ui.coachConseilAffichage(c).msg));
  assert.ok(!/Aucune autre modification/.test(fs.readFileSync(require('path').join(__dirname, '..', 'coach-arbitre.js'), 'utf8')));
});

// ── Lot C : vraie stagnation, avec les variations normales d'une repetition ──
const hist = (l, pas, w) => l.map((r, i) => S(Array.isArray(pas) ? pas[i] : i * pas, 1, '8-12', w ? w[i] : 30, r.slice(0, 3), r.length > 3 ? r.slice(3) : null)), bloc = ses => CE.blocageV4(CE.historiqueExercice(CE.normaliserSeances(ses, {}), EX), '8-12');
const VAR = [[10, 10, 10, 2, 1, 1], [10, 10, 9, 2, 1, 1], [10, 10, 10, 2, 1, 1], [10, 10, 9, 2, 1, 1], [10, 10, 10, 2, 1, 1], [10, 9, 10, 2, 1, 1], [10, 10, 10, 2, 1, 1], [10, 10, 9, 2, 1, 1]];
t('C : bloque depuis 5 semaines avec ±1 repetition -> stagnation, muscle « stagne », proposition a volume constant', () => {
  const ses = hist(VAR, 5), r = v4(ses, [R(1, '8-12')], 36), e = r.base.exercices[0]; assert.strictEqual(e.etat, 'stagnation'); assert.strictEqual(e.blocage.seances, 8); assert.ok(/pas de vraie progression/.test(r.base.v4.exercices[0].conseil));
  assert.strictEqual(r.g.muscles.find(m => m.muscle === 'Pectoraux').verdict, 'stagne'); assert.strictEqual(r.g.statut, 'proposition'); assert.strictEqual(r.g.proposition.type, 'fourchette');
  const ap = CE.appliquerProposition([R(1, '8-12')], r.g.proposition, {}); assert.strictEqual(ARB.totalSeries(CE, ap.routines), 3); assert.ok(CE.comparerDurees([R(1, '8-12')], ap.routines, 60).ok);
});
t('C : repetitions gagnees seulement en forcant plus (RIR qui baisse) -> bloque ; sans RIR, on ne juge que les repetitions', () => {
  const l = [[8, 8, 8, 4, 4, 4], [8, 8, 9, 4, 4, 3], [8, 9, 9, 4, 3, 3], [9, 9, 9, 3, 3, 3], [9, 9, 10, 3, 3, 2], [9, 10, 10, 3, 2, 2], [10, 10, 10, 2, 2, 2]]; assert.ok(bloc(hist([[8, 8, 8, 4, 4, 4]].concat(l), 5))); assert.strictEqual(bloc(hist(l, 6)), null, 'moins de 8 seances : le RIR seul ne suffit pas'); assert.strictEqual(bloc(hist(l.map(x => x.slice(0, 3)), 6)), null);
});
t('C : jamais bloque quand ca progresse, meme lentement, ni avant 6 seances et 5 semaines', () => {
  assert.strictEqual(bloc(hist([[8, 8, 8], [8, 8, 9], [8, 9, 8], [9, 9, 9], [9, 9, 9], [9, 9, 10], [9, 10, 10], [10, 10, 9]], 5)), null);
  assert.strictEqual(bloc(hist(VAR.slice(0, 5), 9)), null); assert.strictEqual(bloc(hist(VAR, 4)), null);
});
t('C : charge augmentee, pause de plus de 14 jours, vraie baisse : pas une stagnation', () => {
  assert.strictEqual(bloc(hist(VAR, 5, [27.5, 27.5, 27.5, 27.5, 30, 30, 30, 30])), null); assert.strictEqual(bloc(hist(VAR, [0, 5, 10, 15, 36, 41, 46, 51])), null);
  assert.strictEqual(bloc(hist([[10, 10, 10], [10, 10, 10], [10, 10, 9], [9, 9, 9], [9, 9, 8], [8, 8, 8], [8, 8, 8], [8, 8, 7]], 5)), null);
});
t('C : haut de fourchette atteint -> il manque une charge, pas un changement de programme', () => {
  const r = v4(hist(VAR.map(() => [12, 12, 12, 2, 1, 1]), 5), [R(1, '8-12')], 36); assert.strictEqual(r.base.exercices[0].blocage, undefined); assert.notStrictEqual(r.g.statut, 'proposition');
});

// ── Correction 1 (26/12/2026) : lecture sur 5 semaines, quel que soit le nombre de seances par semaine ──
const FREQ = { 1: [7], 2: [3, 4], 3: [2, 2, 3] };
const rythme = (k, sem, faire) => { const l = []; let j = 0; for (let i = 0; j <= sem * 7; i++) { l.push(S(j, 1, '8-12', 30, ...faire(i, j / 7))); j += FREQ[k][i % k]; } return l; };
const finDe = l => Math.round((Date.parse(l[l.length - 1].date) - Date.parse(J(0))) / 864e5), etatDe = (l, extra) => { const d = { sessions: l, routines: [R(1, '8-12')], ...extra }, b = CE.propositionsAdaptation(d, { v4: true, sansDeplacements: true, maintenant: J(finDe(l)) }); return { e: b.exercices[0], b, g: ARB.arbitrer(CE, d, { maintenant: J(finDe(l)), base: b }) }; };
[1, 2, 3].forEach(k => {
  t('1 : ' + k + ' seance(s) par semaine, resultats plats a une repetition pres -> stagnation', () => { const r = etatDe(rythme(k, 8, i => [[10, 10, i % 3 ? 10 : 9], [2, 1, 1]])); assert.strictEqual(r.e.etat, 'stagnation', JSON.stringify(r.e.comparaisons)); assert.ok(r.e.blocage); assert.strictEqual(r.g.muscles.find(m => m.muscle === 'Pectoraux').verdict, 'stagne'); });
  t('1 : ' + k + ' seance(s) par semaine, une repetition perdue de temps en temps -> baisse confirmee', () => { const r = etatDe(rythme(k, 8, (i, s) => { const x = 30 - Math.round(s * 1.6); return [[0, 1, 2].map(q => Math.floor((x + q) / 3)), [1, 1, 1]]; })); assert.strictEqual(r.e.etat, 'regression', JSON.stringify(r.e)); assert.strictEqual(r.g.muscles.find(m => m.muscle === 'Pectoraux').verdict, 'regresse'); assert.notStrictEqual(r.g.statut, 'programme_ok'); });
  t('1 : ' + k + ' seance(s) par semaine, progression meme lente -> aucune alerte', () => { const r = etatDe(rythme(k, 6, (i, s) => { const x = 25 + Math.floor(s * 1.4); return [[0, 1, 2].map(q => Math.floor((x + q) / 3)), [2, 1, 1]]; })); assert.ok(!r.e.blocage && !r.e.baisseLente, JSON.stringify(r.e)); assert.strictEqual(r.g.proposition, null); });
});
t('1 : trois seances identiques de suite ne suffisent plus ; pause de 3 semaines : le recul repart a zero', () => {
  assert.strictEqual(etatDe(rythme(2, 2, () => [[10, 10, 10], [2, 1, 1]])).e.etat, 'stable');
  const l = rythme(2, 4, () => [[10, 10, 10], [2, 1, 1]]).concat(rythme(2, 3, () => [[9, 9, 9], [2, 1, 1]]).map(s => S(finDe([s]) + 50, 1, '8-12', 30, [9, 9, 9], [2, 1, 1]))), e = etatDe(l).e; assert.ok(!e.blocage && !e.baisseLente); });
t('1 : chute d un coup puis reprise (cas reel du leg curl, mai-juin) -> pas une baisse lente', () => { const l = [[10, 10, 10], [10, 10, 11], [10, 11, 11], [8, 8, 8], [8, 8, 9], [8, 9, 9]], r = etatDe(l.map((x, i) => S([0, 7, 14, 24, 33, 37][i], 1, '8-12', 45, x, [3, 2, 1]))); assert.ok(!r.e.baisseLente, JSON.stringify(r.e.baisseLente)); });
t('1 : cas reels -> creux puis reprise (leg curl) et progression lente avec une seule mauvaise serie (curl cable) ne sont pas des stagnations', () => {
  const L = (l, j, f, w) => CE.blocageV4(CE.historiqueExercice(CE.normaliserSeances(l.map((x, i) => S(j[i], 1, f, w, x, [3, 2, 1])), {}), EX), f);
  assert.strictEqual(L([[10, 11, 11], [8, 8, 8], [8, 8, 9], [8, 9, 9], [8, 9, 9], [9, 9, 9], [9, 9, 10]], [0, 10, 19, 23, 31, 36, 40], '8-12', 45), null);
  assert.strictEqual(L([[15, 15, 16], [15, 16, 16], [16, 16, 16], [16, 16, 13], [16, 16, 16], [16, 16, 17]], [0, 8, 16, 29, 33, 42], '15-20', 7.5), null); });
t('1 : arret complet de 10 jours -> le recul repart a zero', () => { const p = [], base = rythme(2, 8, () => [[10, 10, 10], [2, 1, 1]]); base.forEach(s => { const j = finDe([s]); p.push(S(j > 28 ? j + 7 : j, 1, '8-12', 30, [10, 10, 10], [2, 1, 1])); }); const e = etatDe(p).e; assert.ok(!e.blocage, JSON.stringify(e.blocage)); assert.ok(etatDe(base).e.blocage); });
t('1 : fatigue declaree -> des resultats plats ne sont pas une stagnation ; s arreter plus tot (RIR en hausse) n est pas une baisse', () => {
  const l = rythme(2, 7, i => [[10, 10, 10 - i % 2], [2, 1, 1]]), f = fiche(finDe(l), 3), r = etatDe(l, { fatigue: f }); assert.ok(!r.e.blocage); assert.notStrictEqual(r.g.muscles.find(m => m.muscle === 'Pectoraux').verdict, 'stagne'); assert.strictEqual(r.g.proposition, null);
  const p = etatDe(rythme(2, 7, (i, s) => { const x = Math.floor(s / 3); return [[11 - x, 11 - x, 11 - x], [1 + x, 1 + x, 1 + x]]; })); assert.ok(!p.e.baisseLente, JSON.stringify(p.e.baisseLente)); });
t('1 : une serie ajoutee ou retiree du programme n est ni un progres ni une baisse', () => {
  const l = rythme(2, 7, (i, s) => [s < 3.5 ? [10, 10, 9] : [10, 10, 9, 6], s < 3.5 ? [2, 1, 1] : [2, 1, 1, 0]]); assert.ok(!etatDe(l).e.baisseLente); });
t('1 : en seance, une baisse lente donne le meme message que l accueil, jamais « +1 repetition »', () => {
  const l = rythme(2, 8, (i, s) => { const x = 30 - Math.round(s * 1.6); return [[0, 1, 2].map(q => Math.floor((x + q) / 3)), [1, 1, 1]]; }), d = { sessions: l, routines: [R(1, '8-12')] }, fin = J(finDe(l));
  const r = ui.avecCoachGlobal(CE, CE.propositionsAdaptation(d, { v4: true, sansDeplacements: true, maintenant: fin }), d), m = ui.conseilFatigueSeance(CE, r, EX, '8-12'); assert.ok(m && /Baisse lente depuis/.test(m.msg) && !/\bvise \d+ rep/.test(m.msg), JSON.stringify(m)); });
module.exports = { t, S, R, J, v4, EX };
process.on('exit', () => { console.log('\n' + ok + '/' + n + ' tests passes'); if (ok !== n) process.exitCode = 1; });
