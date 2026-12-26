// Lancer : node tests/coach-global.test.js      (REF_FILE=copie JSON de sauvegardes reelles, facultatif, jamais dans le depot)
// Lot 3 : coach global (coach-arbitre.js) avec le vrai moteur. Donnees fictives.
const { SRC, assert, fs, vm } = require('./_harness.js'), CE = require('../coach-engine.js'), ARB = require('../coach-arbitre.js');
let ok = 0, ko = 0; const t = (n, f) => { try { f(); ok++; console.log('OK   ' + n); } catch (e) { ko++; console.log('FAIL ' + n + ' : ' + String(e.message).slice(0, 600)); } };
const clone = x => JSON.parse(JSON.stringify(x)), AUJ = '2026-11-30', D0 = Date.UTC(2026, 10, 30);
const jourN = n => new Date(D0 - n * 864e5).toISOString().slice(0, 10); // n jours avant AUJ (negatif = apres)
// Correction 1 (26/12/2026) : une stagnation se juge sur 5 semaines au moins (avant : 3 seances identiques de suite).
// Programme : 3 seances, 2 fois par semaine. Noms du catalogue du moteur.
const EX = (name, sets, rest) => ({ name, sets, repsTarget: '8-12', rest: rest || 90 });
const PROG = () => [
  { id: 1, name: 'HAUT', exercises: [EX('Rowing barre', 4), EX('Tirage vertical unilatéral', 4), EX('Développé couché haltères', 4), EX('Curl barre EZ', 3)] },
  { id: 2, name: 'EPAULES', exercises: [EX('Élévations latérales haltères', 3), EX('Élévations latérales câble unilatéral', 3), EX('Pec deck (Butterfly)', 3), EX('Curl marteau haltères', 3)] },
  { id: 3, name: 'JAMBES', exercises: [EX('Leg extension machine', 4), EX('Hack squat machine', 4), EX('Leg curl assis machine', 4), EX('Leg curl couché machine', 3)] }];
// regles : { exercice: { deN, faire(k, serie) -> {weight, reps, rir} } } ; k = numero de la seance de l'exercice DEPUIS deN jours. Avant : progression reguliere.
const conforme = (i, n, reps) => Math.max(0, Math.floor(CE.rirViseV4(i + 1, n, reps, '8-12')));
function histoire(o) {
  o = o || {}; const prog = o.programme || PROG(), out = [], compteur = {}, dep = {}, total = o.jours || 140, dernier = o.jusqua || 0; let id = 1;
  for (let n = total; n >= dernier; n--) { const c = (total - n) % 7, rang = (o.rangs || { 0: 0, 1: 1, 2: 2, 3: 0, 4: 1, 5: 2 })[c]; if (rang === undefined) continue;
    const r = (o.programmeA ? o.programmeA(n) : prog)[rang];
    out.push({ id: id++, date: jourN(n), routineId: r.id, routineName: r.name, exercises: r.exercises.map(e => { const k = compteur[e.name] = (compteur[e.name] || 0) + 1, R = (o.regles || {})[e.name], actif = R && n <= R.de; if (actif && !(e.name in dep)) dep[e.name] = k;
      const w0 = 40 + (actif ? dep[e.name] : k);
      return { name: e.name, repsTarget: e.repsTarget, rest: e.rest, sets: Array.from({ length: e.sets }, (_, i) => { const x = actif ? R.faire(k - dep[e.name], i, e.sets, w0) : { weight: w0, reps: 10 };
        const s = { weight: x.weight, reps: x.reps, done: true }; const rir = x.rir === undefined ? conforme(i, e.sets, x.reps) : x.rir; if (rir !== null) { s.rir = rir; s.rirSaisi = true; } return s; }) }; }) }); }
  return out;
}
const bloque = de => ({ de, faire: (k, i, n, w) => ({ weight: w, reps: 10 }) });
const baisse = de => ({ de, faire: (k, i, n, w) => ({ weight: w, reps: Math.max(3, 10 - k), rir: 0 }) });
const FAT = v => { const f = { _repondu: {} }; CE.FATIGUE_CRITERES.forEach(c => { f[c.cle] = v; f._repondu[c.cle] = AUJ; }); return f; };
const go = (sessions, routines, o) => ARB.arbitrer(CE, Object.assign({ sessions, routines: routines || PROG() }, o && o.donnees), Object.assign({ maintenant: AUJ }, o && o.options));
const M = (r, m) => r.muscles.find(x => x.muscle === m), series = p => ARB.totalSeries(CE, p);
const accepter = (r, prog, dec, le) => { const a = CE.appliquerProposition(prog, r.proposition, { le }); assert.ok(a.ok, a.raison); return { prog: a.routines, dec: CE.enregistrerDecision(dec, r.proposition, 'acceptee', le) }; };

const TOUT = { 'Élévations latérales haltères': bloque(42), 'Élévations latérales câble unilatéral': bloque(42) };
t('tout progresse : « continue », aucune proposition', () => { const r = go(histoire()); assert.strictEqual(r.statut, 'programme_ok', JSON.stringify([r.message, r.detail])); assert.strictEqual(r.proposition, null); assert.ok(M(r, 'Dos').verdict === 'progresse'); });
t('trop peu de donnees : dit tel quel', () => { const r = go(histoire({ jours: 5 })); assert.strictEqual(r.statut, 'donnees_insuffisantes'); assert.strictEqual(go([]).statut, 'donnees_insuffisantes'); });
t('une seule mauvaise seance : rien n est propose', () => { const r = go(histoire({ regles: { 'Hack squat machine': { de: 2, faire: (k, i, n, w) => ({ weight: w, reps: 6, rir: 0 }) } } })); assert.strictEqual(r.proposition, null); assert.ok(['programme_ok', 'surveiller'].indexOf(r.statut) >= 0); });
t('un exercice bloque, le reste du muscle avance : nouvelle fourchette, memes series', () => {
  const r = go(histoire({ regles: { 'Rowing barre': bloque(42) } })); assert.strictEqual(r.statut, 'proposition', JSON.stringify([r.message, r.detail])); assert.strictEqual(r.proposition.type, 'fourchette'); assert.strictEqual(r.proposition.cible.exercice, 'Rowing barre'); assert.ok(/\d+ séances à .* sans vraie progression/.test(r.detail), r.detail); });
t('tout le muscle bloque : en retard ; sans remplacant ni volume en cause : fourchette', () => { const r = go(histoire({ regles: TOUT })); const m = M(r, 'Deltoïde lat.'); assert.strictEqual(m.verdict, 'stagne', JSON.stringify(m)); assert.strictEqual(m.retard, true); assert.strictEqual(r.statut, 'proposition'); assert.strictEqual(r.proposition.muscle, 'Deltoïde lat.'); });
t('stagnation avec trop de marge : conseil d effort, programme inchange', () => { const r = go(histoire({ regles: { 'Rowing barre': { de: 42, faire: (k, i, n, w) => ({ weight: w, reps: 10, rir: 4 + (i % 2) }) } } })); assert.strictEqual(r.statut, 'effort', JSON.stringify([r.message, r.detail])); assert.strictEqual(r.proposition, null); });
t('memes resultats avec de moins en moins de marge : surveille, rien d ajoute', () => { const r = go(histoire({ regles: { 'Rowing barre': { de: 24, faire: (k, i, n, w) => ({ weight: w, reps: 10, rir: Math.max(0, 8 - k - (i > 2 ? 1 : 0)) }) } } })); assert.strictEqual(r.proposition, null, JSON.stringify([r.message, r.detail])); });
t('RIR manquant : rien avant 5 semaines, et jamais de serie ajoutee', () => {
  const sans = de => ({ de, faire: (k, i, n, w) => ({ weight: w, reps: 10, rir: null }) }); const court = go(histoire({ regles: { 'Rowing barre': sans(11) } })); assert.strictEqual(court.proposition, null, JSON.stringify([court.message, court.detail]));
  const long = go(histoire({ regles: { 'Rowing barre': sans(42) } })); assert.strictEqual(long.statut, 'proposition'); assert.notStrictEqual(long.proposition.type, 'transferer_serie'); });
t('haut de fourchette sans charge connue au-dessus : ce n est pas une stagnation de programme', () => { const r = go(histoire({ regles: { 'Rowing barre': { de: 42, faire: (k, i, n, w) => ({ weight: w, reps: 12 }) } } })); assert.strictEqual(r.proposition, null, JSON.stringify([r.message, r.detail])); });
t('hausse de charge recente (45x12 x4 puis 47,5x8) : reprise normale, jamais prise pour une stagnation', () => { const r = go(histoire({ regles: { 'Rowing barre': { de: 24, faire: (k, i, n, w) => k < 6 ? ({ weight: 45, reps: 12 }) : ({ weight: 47.5, reps: 8 }) } } })); assert.strictEqual(r.proposition, null, r.message); });
t('fatigue declaree elevee : recuperer d abord, aucune modification', () => { const r = go(histoire({ regles: { 'Rowing barre': bloque(42) } }), null, { donnees: { fatigue: FAT(3) } }); assert.strictEqual(r.proposition, null); assert.ok(/récupère/.test(r.message + r.detail)); });

// Volume : reference avec 5 series de lateral, aujourd'hui 3 (programme allege par l'utilisateur il y a 35 jours) ; les autres muscles progressent.
const avecSeries = (o) => { const p = PROG(); p.forEach(r => r.exercises.forEach(e => { if (o[e.name]) e.sets = o[e.name]; })); return p; };
const LAT = ['Élévations latérales haltères', 'Élévations latérales câble unilatéral'];
const sousVolume = regles => histoire({ programmeA: n => n > 35 ? avecSeries({ [LAT[0]]: 5, [LAT[1]]: 5, 'Curl marteau haltères': 2, 'Pec deck (Butterfly)': 2 }) : PROG(), regles: regles || TOUT });
t('muscle bloque sous sa reference : une serie vient d un muscle qui progresse, MEME seance, total et duree constants', () => {
  const r = go(sousVolume()); assert.strictEqual(M(r, 'Deltoïde lat.').stimulation, 'sous_stimule', JSON.stringify(M(r, 'Deltoïde lat.'))); assert.strictEqual(r.statut, 'proposition', JSON.stringify([r.message, r.detail])); assert.strictEqual(r.proposition.type, 'transferer_serie');
  const a = CE.appliquerProposition(PROG(), r.proposition, {}); assert.ok(a.ok); assert.strictEqual(series(a.routines), series(PROG())); assert.ok(CE.dureeProgramme(a.routines).totalSecondes <= CE.dureeProgramme(PROG()).totalSecondes); assert.ok(LAT.indexOf(r.proposition.cible.exercice) >= 0); });
t('muscle en baisse au-dessus de sa reference : une serie part vers un muscle qui a de la marge, total constant ; pas de double conseil de charge', () => {
  const p = avecSeries({ 'Rowing barre': 5, 'Tirage vertical unilatéral': 5, 'Curl barre EZ': 2 });
  const s = histoire({ programmeA: n => n > 35 ? avecSeries({ 'Rowing barre': 3, 'Tirage vertical unilatéral': 3 }) : p, regles: { 'Rowing barre': baisse(20), 'Tirage vertical unilatéral': baisse(20) } });
  const r = go(s, p); assert.strictEqual(M(r, 'Dos').verdict, 'regresse', JSON.stringify(M(r, 'Dos'))); assert.strictEqual(M(r, 'Dos').stimulation, 'surcharge'); assert.strictEqual(r.statut, 'proposition', JSON.stringify([r.message, r.detail])); assert.strictEqual(r.proposition.type, 'transferer_serie');
  const a = CE.appliquerProposition(p, r.proposition, {}); assert.strictEqual(series(a.routines), series(p)); assert.ok(/Rowing|Tirage/.test(r.proposition.apres.depuis.exercice)); assert.ok(r.proposition.remplaceCharge.indexOf('Rowing barre') >= 0); });
t('aucune serie recuperable sans rallonger : pas de serie ajoutee', () => { const p = PROG(); p[1].exercises.slice(2).forEach(e => { e.rest = 30; }); const r = go(sousVolume(), p); assert.ok(!r.proposition || r.proposition.type !== 'transferer_serie', r.message); });

// Remplacement : seulement un exercice deja fait et plus productif.
t('remplacement : exercice deja pratique et meilleur ; jamais un exercice inconnu', () => {
  const p0 = PROG(); p0[1].exercises[1] = EX('Élévations latérales machine', 3); const s = histoire({ programmeA: n => n > 60 ? p0 : PROG(), regles: TOUT });
  const r = go(s); assert.strictEqual(r.statut, 'proposition', r.message); assert.strictEqual(r.proposition.type, 'remplacer_exercice', r.message); assert.strictEqual(r.proposition.apres.exercice, 'Élévations latérales machine');
  const faits = new Set(s.flatMap(x => x.exercises.map(e => e.name))); assert.ok(faits.has(r.proposition.apres.exercice)); });

t('correction 3 : volume sous la reference -> la serie d abord ; sans solution, la cause est dite, jamais une autre fourchette', () => {
  const p = PROG(); p[1].exercises.slice(2).forEach(e => { e.sets = 2; }); const pp = o => histoire({ programmeA: n => n > 35 ? avecSeries({ [LAT[0]]: 5, [LAT[1]]: 5 }) : p, regles: o }); const r = go(pp(TOUT), p);
  assert.strictEqual(r.proposition, null, r.message); assert.ok(/Épaules – côté : [\d,]+ séries directes par semaine, contre [\d,]+ d'habitude/.test(r.detail), r.detail); assert.strictEqual(r.detail.split('Épaules – côté :').length, 2, 'phrase dite une seule fois'); });
t('correction 3 : fatigue declaree et muscle en baisse -> recuperer d abord, aucune modification du programme', () => {
  const p = avecSeries({ 'Rowing barre': 5, 'Tirage vertical unilatéral': 5, 'Curl barre EZ': 2 }), s = histoire({ programmeA: n => n > 35 ? avecSeries({ 'Rowing barre': 3, 'Tirage vertical unilatéral': 3 }) : p, regles: { 'Rowing barre': baisse(20), 'Tirage vertical unilatéral': baisse(20) } });
  assert.ok(go(s, p).proposition); const r = go(s, p, { donnees: { fatigue: FAT(3) } }); assert.strictEqual(r.proposition, null, r.message); assert.ok(/récupère/.test(r.message)); });
t('correction 2 : remplacement seulement par un mouvement du meme type (isolation / polyarticulaire, memes muscles secondaires)', () => {
  const p0 = PROG(); p0[1].exercises[2] = EX('Développé couché barre', 3); const pecs = { 'Pec deck (Butterfly)': bloque(42), 'Développé couché haltères': bloque(42) };
  const s = histoire({ programmeA: n => n > 60 ? p0 : PROG(), regles: pecs }), r = go(s); assert.strictEqual(r.statut, 'proposition', r.message); assert.ok(r.proposition.type !== 'remplacer_exercice' || r.proposition.cible.exercice === 'Développé couché haltères', r.message);
  const q0 = PROG(); q0[0].exercises[0] = EX('Tirage poulie haute prise large', 4); const d = go(histoire({ programmeA: n => n > 60 ? q0 : PROG(), regles: { 'Rowing barre': bloque(42), 'Tirage vertical unilatéral': bloque(42) } }));
  assert.ok(!d.proposition || d.proposition.type !== 'remplacer_exercice' || d.proposition.cible.exercice === 'Tirage vertical unilatéral', d.message); });
const PPL = () => [{ id: 1, name: 'PUSH 1', exercises: [EX('Développé couché haltères', 3), EX('Pec deck (Butterfly)', 3), EX('Dips lestés', 3)] }, { id: 2, name: 'PULL', exercises: [EX('Rowing barre', 3), EX('Tirage vertical unilatéral', 3), EX('Curl barre EZ', 3)] },
  { id: 3, name: 'PUSH 2', exercises: [EX('Développé militaire haltères', 3), EX('Élévations latérales haltères', 3), EX('Extension triceps câble corde', 3)] }];
const PPLavant = () => { const p = PPL(); const x = p[0].exercises[1]; p[0].exercises[1] = p[2].exercises[1]; p[2].exercises[1] = x; return p; };
const pecsBloques = { 'Développé couché haltères': bloque(42), 'Pec deck (Butterfly)': bloque(42) }, jouerPPL = (rangs, prog, avant) => go(histoire({ rangs, programmeA: n => n > 42 ? (avant || PPLavant)() : (prog || PPL)(), regles: pecsBloques }), (prog || PPL)());
t('correction 2 : echange accepte dans la meme famille, jours espaces', () => { const r = jouerPPL({ 0: 0, 2: 1, 4: 2 }); assert.strictEqual(r.proposition && r.proposition.type, 'echanger_exercices', JSON.stringify([r.message, M(r, 'Pectoraux')])); assert.strictEqual(r.proposition.apres.routineNom, 'PUSH 2');
  const a = CE.appliquerProposition(PPL(), r.proposition, {}); assert.strictEqual(series(a.routines), series(PPL())); });
t('correction 2 : echange refuse s il fait travailler le meme muscle deux jours de suite (calendrier reel, ou jours ecrits dans le programme)', () => {
  let r = jouerPPL({ 0: 0, 1: 2, 4: 1 }); assert.ok(!r.proposition || r.proposition.type !== 'echanger_exercices', r.message);
  const jours = () => { const p = PPL(); p[0].day = 'LUNDI'; p[1].day = 'JEUDI'; p[2].day = 'MARDI'; return p; }; r = jouerPPL({ 0: 0, 2: 1, 4: 2 }, jours); assert.ok(!r.proposition || r.proposition.type !== 'echanger_exercices', r.message); });
t('correction 2 : jamais un exercice de Push dans une seance Pull', () => { const seul = () => { const p = PPL(); p[2].exercises.forEach(e => { e.sets = 4; }); return p; }, av = () => { const p = seul(), x = p[0].exercises[1]; p[0].exercises[1] = p[1].exercises[2]; p[1].exercises[2] = x; return p; };
  const r = jouerPPL({ 0: 0, 2: 1, 4: 2 }, seul, av); assert.ok(!r.proposition || r.proposition.type !== 'echanger_exercices', r.message); });

t('correction 3 : frequence tombee, echange impossible -> la cause est dite, pas de nouvelle fourchette', () => { const r = jouerPPL({ 0: 0, 1: 2, 4: 1 }); assert.strictEqual(r.proposition, null, r.message); assert.ok(/Pectoraux : travaillé [\d,]+ fois par semaine, contre [\d,]+ d'habitude/.test(r.detail), r.detail); });
// Test de priorite du plan : plusieurs problemes le meme jour, retires un par un.
t('priorite : fatigue generale > regression > stagnation la plus ancienne > une mauvaise seance > rien', () => {
  const P1 = avecSeries({ 'Rowing barre': 5, 'Tirage vertical unilatéral': 5, 'Curl barre EZ': 2 }), avant = n => n > 35 ? avecSeries({ 'Rowing barre': 3, 'Tirage vertical unilatéral': 3 }) : P1;
  const dos = { 'Rowing barre': baisse(20), 'Tirage vertical unilatéral': baisse(20) }, epaule = { 'Élévations latérales haltères': bloque(45) }, biceps = { 'Curl marteau haltères': bloque(40) }, quad = { 'Hack squat machine': { de: 2, faire: (k, i, n, w) => ({ weight: w, reps: 6, rir: 0 }) } };
  const tous = {}; ['Développé couché haltères', 'Pec deck (Butterfly)', 'Leg curl assis machine', 'Leg curl couché machine', 'Leg extension machine'].forEach(n => { tous[n] = baisse(12); });
  const jouer = o => go(histoire({ programmeA: avant, regles: Object.assign({}, ...o) }), P1);
  let r = jouer([dos, epaule, biceps, quad, tous]); assert.strictEqual(r.statut, 'fatigue', JSON.stringify([r.message, r.detail])); assert.strictEqual(r.proposition, null); assert.strictEqual(r.chargesEnPause, true);
  r = jouer([dos, epaule, biceps, quad]); assert.strictEqual(r.proposition && r.proposition.muscle, 'Dos', r.message);
  r = jouer([epaule, biceps, quad]); assert.strictEqual(r.proposition && r.proposition.cible.exercice, 'Élévations latérales haltères', r.message);
  r = jouer([biceps, quad]); assert.strictEqual(r.proposition, null, r.message); assert.ok(/Biceps : [\d,]+ séries directes par semaine, contre [\d,]+ d'habitude/.test(r.detail), r.detail); // cause connue (volume de biceps reduit) : dite, jamais remplacee par une fourchette
 
  r = jouer([quad]); assert.strictEqual(r.proposition, null); r = jouer([]); assert.strictEqual(r.statut, 'programme_ok', JSON.stringify([r.message, r.detail])); });
t('memes donnees dans un autre ordre : reponse identique ; donnees recues jamais modifiees', () => { const s = histoire({ regles: { 'Rowing barre': bloque(42) } }), p = PROG(), gel = JSON.stringify([s, p]); const a = go(s, p), b = go(s.slice().reverse(), p); assert.deepStrictEqual([b.message, b.proposition.id], [a.message, a.proposition.id]); assert.strictEqual(JSON.stringify([s, p]), gel); });

// Suivi des decisions
const suite = (prog, depuis, jours, regles) => histoire({ programme: prog, jours: depuis, jusqua: depuis - jours, regles }).map((s, i) => Object.assign(s, { id: 90000 + i }));
t('accepte : essai de 2 seances sans autre proposition ; refuse : muscle tranquille pendant 3 seances, puis propose de nouveau', () => {
  const s = histoire({ jusqua: 7, regles: { 'Rowing barre': bloque(49) } }), r = go(s, null, { options: { maintenant: jourN(7) } }); assert.strictEqual(r.statut, 'proposition', r.message); const le = jourN(7) + 'T23:00:00Z';
  const x = accepter(r, PROG(), null, le); const e = go(s, x.prog, { donnees: { decisions: x.dec }, options: { maintenant: jourN(6) } }); assert.strictEqual(e.statut, 'essai', e.message); assert.strictEqual(e.proposition, null);
  const refus = CE.enregistrerDecision(null, r.proposition, 'refusee', le); const f = go(s, null, { donnees: { decisions: refus }, options: { maintenant: jourN(6) } }); assert.strictEqual(f.proposition, null); assert.ok(/préféré ne rien changer/.test(f.detail), f.detail);
  const s2 = histoire({ regles: { 'Rowing barre': bloque(49) } }), g = go(s2, null, { donnees: { decisions: CE.enregistrerDecision(null, r.proposition, 'refusee', jourN(15) + 'T23:00:00Z') } }); assert.strictEqual(g.proposition && g.proposition.cible.exercice, 'Rowing barre', g.message + g.detail); });
t('efficacite mesuree : efficace / sans effet, avec les chiffres avant et apres ; un remede sans effet n est pas repropose', () => {
  const s = histoire({ jusqua: 28, regles: { 'Rowing barre': bloque(70) } }), le = jourN(28) + 'T23:00:00Z', r = go(s, null, { options: { maintenant: jourN(28) } }); const x = accepter(r, PROG(), null, le); assert.strictEqual(r.proposition.type, 'fourchette');
  const f = r.proposition.apres.fourchette, reps = CE.lireFourchette(f).min + 1; const apres = (bon) => s.concat(suite(x.prog, 27, 27, { 'Rowing barre': { de: 27, faire: (k, i, n) => ({ weight: 60 + (bon ? k : 0), reps }) } }));
  const bon = go(apres(true), x.prog, { donnees: { decisions: x.dec } }); assert.strictEqual(bon.suivi[0].bilan.statut, 'efficace', JSON.stringify(bon.suivi[0].bilan)); assert.ok(/efficace : \d+ progressions? sur \d+ \(avant : 0 sur 3\)/.test(bon.suivi[0].texte), bon.suivi[0].texte); assert.strictEqual(bon.suivi[0].conseilAnnuler, false);
  const nul = go(apres(false), x.prog, { donnees: { decisions: x.dec } }); assert.strictEqual(nul.suivi[0].bilan.statut, 'sans_effet'); assert.strictEqual(nul.suivi[0].conseilAnnuler, true); assert.ok(!nul.proposition || !(nul.proposition.type === 'fourchette' && nul.proposition.cible.exercice === 'Rowing barre')); });
t('changement de volume : bilan seulement apres 28 jours ; les deux muscles restent au calme', () => { const s = sousVolume(), r = go(s), le = AUJ + 'T23:00:00Z', x = accepter(r, PROG(), null, le); const b = go(s.concat(suite(x.prog, -1, 13).map(z => z)), x.prog, { donnees: { decisions: x.dec }, options: { maintenant: jourN(-14) } }); assert.strictEqual(b.suivi[0].bilan.statut, 'en_cours'); assert.ok(/4 semaines|suivi en cours/.test(b.suivi[0].texte)); assert.ok(!b.proposition || [r.proposition.muscle, r.proposition.muscleDonneur].indexOf(b.proposition.muscle) < 0); });
t('jamais de derive : accepter tout, 12 fois de suite, garde le meme total de series et n allonge jamais la semaine', () => {
  let prog = PROG(), dec = null, n = 0; const d0 = CE.dureeProgramme(prog), s0 = series(prog), base = histoire({ programmeA: n => n > 35 ? avecSeries({ [LAT[0]]: 5, [LAT[1]]: 5, 'Curl marteau haltères': 2, 'Pec deck (Butterfly)': 2, 'Leg extension machine': 6, 'Hack squat machine': 6, 'Leg curl assis machine': 2, 'Leg curl couché machine': 2 }) : PROG(), regles: Object.assign({ 'Leg extension machine': bloque(42), 'Hack squat machine': bloque(42) }, TOUT) });
  for (let i = 0; i < 12; i++) { const r = go(base, prog, { donnees: { decisions: dec }, options: { maintenant: AUJ } }); if (!r.proposition) { // on force la suite : decisions anciennes, seances inchangees
      if (!dec) break; Object.values(dec.decisions).forEach(d => { d.le = jourN(120 - i) + 'T00:00:00Z'; }); continue; }
    n++; const x = accepter(r, prog, dec, AUJ + 'T0' + (i % 10) + ':00:00Z'); prog = x.prog; dec = x.dec; const d = CE.dureeProgramme(prog); assert.strictEqual(series(prog), s0); assert.ok(d.totalSecondes <= d0.totalSecondes); d.seances.forEach((z, j) => assert.ok(z.secondes - d0.seances[j].secondes <= 60, z.nom)); }
  assert.ok(n >= 2, 'au moins 2 acceptations testees : ' + n); });

// Correction 4 : une solution qui a echoue n'est pas repetee sur le meme muscle
const DOS5 = () => avecSeries({ 'Rowing barre': 5, 'Tirage vertical unilatéral': 5, 'Curl barre EZ': 2 }), dosBaisse = o => histoire(Object.assign({ programmeA: n => n > 65 ? avecSeries({ 'Rowing barre': 3, 'Tirage vertical unilatéral': 3 }) : DOS5(), regles: { 'Rowing barre': lent(62), 'Tirage vertical unilatéral': lent(62) } }, o));
const lent = de => ({ de, faire: (k, i, n, w) => ({ weight: w, reps: Math.max(3, 14 - Math.floor((k + (i % 2)) / 1.6)), rir: 0 }) });
t('correction 4 : transfert de serie defavorable -> jamais un autre transfert sur ce muscle, meme avec un autre exercice', () => {
  const m0 = 40, s0 = dosBaisse({ jusqua: m0 }), r0 = go(s0, DOS5(), { options: { maintenant: jourN(m0) } }); assert.strictEqual(r0.proposition && r0.proposition.type, 'transferer_serie', r0.message);
  const x = accepter(r0, DOS5(), null, jourN(m0) + 'T23:00:00Z'), s1 = dosBaisse({}), sans = go(s1, x.prog), avec = go(s1, x.prog, { donnees: { decisions: x.dec } });
  assert.ok(['defavorable', 'sans_effet'].includes(avec.suivi[0].bilan.statut), JSON.stringify(avec.suivi[0].bilan)); assert.strictEqual(sans.proposition && sans.proposition.type, 'transferer_serie', 'sans historique, il serait propose : ' + sans.message + sans.detail);
  assert.ok(!avec.proposition || avec.proposition.type !== 'transferer_serie', avec.message); assert.ok(/n'a pas aidé, je ne le repropose pas/.test(avec.detail) || avec.proposition, avec.detail);
  const id = Object.keys(x.dec.decisions)[0], an = clone(x.dec); an.decisions[id].annulee = true; an.decisions[id].statut = 'refusee'; an.decisions[id].annuleeLe = jourN(10) + 'T23:00:00Z'; const apres = go(s1, DOS5(), { donnees: { decisions: an } }); assert.ok(!apres.proposition || apres.proposition.type !== 'transferer_serie', 'annule apres un mauvais bilan : ' + apres.message); });

// Annulation
const cas = () => [go(histoire({ regles: { 'Rowing barre': bloque(42) } })), go(sousVolume())];
t('annuler : programme strictement identique ; modifications manuelles et exercice deplace respectes', () => { cas().forEach(r => { const x = accepter(r, PROG(), null, AUJ + 'T10:00:00Z'), d = Object.values(x.dec.decisions)[0]; assert.notDeepStrictEqual(x.prog, PROG()); const a = ARB.annuler(CE, x.prog, d); assert.ok(a.ok && a.n > 0); assert.deepStrictEqual(a.routines, PROG());
    const m = clone(x.prog); m[0].exercises[2].sets = 6; m[2].exercises.reverse(); const b = ARB.annuler(CE, m, d); const attendu = PROG(); attendu[0].exercises[2].sets = 6; attendu[2].exercises.reverse(); assert.deepStrictEqual(b.routines, attendu); }); });
t('annuler un transfert a moitie modifie a la main : rien n est touche (le volume reste celui choisi)', () => { const r = cas()[1], x = accepter(r, PROG(), null, AUJ + 'T10:00:00Z'), d = Object.values(x.dec.decisions)[0], m = clone(x.prog); m[1].exercises.find(e => e.name === r.proposition.cible.exercice).sets = 6; const a = ARB.annuler(CE, m, d); assert.strictEqual(a.n, 0); assert.deepStrictEqual(a.routines, m); });

// Branchement dans l'appli (vrai code)
const fnSrc = sig => { const i = SRC.indexOf(sig); assert.ok(i >= 0, sig); let d = 0; for (let p = SRC.indexOf('{', SRC.indexOf(')', i)); p < SRC.length; p++) { if (SRC[p] === '{') d++; if (SRC[p] === '}' && --d === 0) return SRC.slice(i, p + 1); } };
const appli = arb => { const c = { console: { warn() {} }, cleExercice: n => String(n).trim(), _coachOptions: () => require('../outils/env-appli.js').COACH, optionsMuscles: () => ({}) }; c.window = c; c.TatankaArbitre = arb; vm.createContext(c); vm.runInContext(['function avecCoachGlobal(', 'function calculPropositionsCoach('].map(fnSrc).join('\n'), c); return c; };
t('appli : V4 eteinte ou arbitre absent = resultat du moteur inchange ; arbitre allume = une seule voix sur le programme', () => {
  const s = histoire({ regles: { 'Rowing barre': bloque(42) } }), a = appli(ARB), sans = appli(undefined);
  assert.strictEqual(a.calculPropositionsCoach(CE, s, PROG(), null, null, false).global, undefined); assert.strictEqual(sans.calculPropositionsCoach(CE, s, PROG(), null, null, true).global, undefined);
  const r = a.calculPropositionsCoach(CE, s, PROG(), null, null, true); assert.ok(r.global); assert.ok(r.propositions.every(p => ARB.TYPES_PROGRAMME.indexOf(p.type) < 0));
  assert.ok(appli({ arbitrer() { throw new Error('x'); } }).calculPropositionsCoach(CE, s, PROG(), null, null, true).v4, 'panne de l arbitre : le coach V4 continue'); });
t('fichier charge par l appli et garde hors connexion', () => { assert.ok(SRC.includes('<script src="/coach-arbitre.js"></script>')); assert.ok(/"\/coach-arbitre\.js"/.test(fs.readFileSync(__dirname + '/../sw.js', 'utf8'))); assert.ok(!/localStorage|fetch\(|supabase/.test(fs.readFileSync(__dirname + '/../coach-arbitre.js', 'utf8'))); });

t('VRAIE CONFIGURATION : le coach global est bien allume dans index.html (production et Previews), eteint sur l\'ancienne page coach.html', () => {
  const lire = f => require('fs').readFileSync(require('path').join(__dirname, '..', f), 'utf8');
  assert.ok(/var COACH = \{[^}]*coachGlobal: true[^}]*\}/.test(lire('index.html')));
  assert.ok(!/var COACH = \{[^}]*coachGlobal: true[^}]*\}/.test(lire('coach.html')));
  assert.ok(/!_coachOptions\(\)\.coachGlobal\) return res;/.test(lire('index.html')));
});
if (process.env.REF_FILE) t('COPIE REELLE : rejoue date par date, aucune modification proposee pendant une progression ; donnees intactes', () => { const v = JSON.parse(fs.readFileSync(process.env.REF_FILE, 'utf8'))[0], gel = JSON.stringify(v), c = {}; [...new Set(v.sessions.map(s => s.date))].sort().slice(20).forEach(d => { const r = ARB.arbitrer(CE, { sessions: v.sessions.filter(s => s.date <= d), routines: v.routines }, { maintenant: d }); c[r.statut] = (c[r.statut] || 0) + 1; assert.strictEqual(r.proposition, null, d + r.message); }); assert.strictEqual(JSON.stringify(v), gel); console.log('     ' + JSON.stringify(c)); });
console.log('\n' + ok + '/' + (ok + ko) + ' tests passes'); process.exit(ko ? 1 : 0);
