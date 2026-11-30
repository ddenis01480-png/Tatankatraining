// Lancer : node tests/coach-v4.test.js     (avec tes donnees : EXPORT_FILE=/chemin/export.json node tests/coach-v4.test.js)
// Moteur 0.21.0 : coach V4 (regles validees le 30/11/2026). Verifie :
//   - que la progression actuelle (conseilProgression : +1 rep par seance, derniere serie d'abord) est STRICTEMENT inchangee ;
//   - que les propositions sans l'option v4 sont strictement identiques a celles de la version en production (ef00c24) ;
//   - les regles V4 : RIR vise, capacite serie par serie, hausse lue dans l'historique, prolongation jusqu'a 15, retour, baisse.
process.env.TZ = 'Europe/Paris';
const fs = require('fs'), path = require('path'), assert = require('assert');
const E = require('../coach-engine.js');
const EXPORT_FILE = process.env.EXPORT_FILE || null;
// Moteur de la production actuelle (ef00c24), pour la comparaison stricte. Fichier fourni ou lu dans git.
const PROD = (() => {
  const f = process.env.PROD_ENGINE || path.join(require('os').tmpdir(), 'coach-engine-prod-ef00c24.js');
  if (!fs.existsSync(f)) fs.writeFileSync(f, require('child_process').execSync('git show ef00c24:coach-engine.js', { cwd: path.join(__dirname, '..') }));
  return require(f);
})();
const addDays = (d, n) => { const p = d.split('-').map(Number); return new Date(Date.UTC(p[0], p[1] - 1, p[2] + n)).toISOString().slice(0, 10); };
const J = '2026-11-28';
let nid = 1;
// Series : "40x12,40x12,40x11" ; rir : tableau (une valeur par serie, null = non saisi), nombre (toutes), ou null (aucun).
const sets = (txt, rir) => txt.split(',').map((y, i) => { const [w, r] = y.split('x').map(Number); const v = Array.isArray(rir) ? rir[i] : rir;
  return v === null || v === undefined ? { weight: w, reps: r, rir: '', rirSaisi: false, done: true } : { weight: w, reps: r, rir: v, rirReel: v, rirSaisi: true, done: true }; });
const sess = (date, exos) => ({ id: nid++, date, routineId: 1, routineName: 'Push', exercises: exos });
const ex = (name, txt, rt, rir) => ({ name, repsTarget: rt || '8-12', sets: sets(txt, rir) });
const routine = (exos) => [{ id: 1, name: 'Push', day: '', exercises: exos.map(([nm, s, rt, extra]) => Object.assign({ name: nm, sets: s, repsTarget: rt || '8-12', rest: 90 }, extra || {})) }];
// Seances datees en remontant depuis J (derniere = J - 1), une tous les 3 jours.
const suite = (name, rt, liste) => liste.map(([txt, rir], i) => sess(addDays(J, -1 - (liste.length - 1 - i) * 3), [ex(name, txt, rt, rir)]));
const P4 = (sessions, routines, o) => E.propositionsAdaptation({ sessions, routines }, Object.assign({ maintenant: J, v4: true }, o || {}));
const H = (sessions, nom) => E.historiqueExercice(E.normaliserSeances(sessions), nom);
const DC = 'Développé couché haltères', CM = 'Curl marteau haltères';

const tests = []; const t = (n, f) => tests.push([n, f]); const infos = []; const info = s => infos.push(s);

t('Progression actuelle strictement inchangee : conseilProgression identique a la production sur des cas de reference', () => {
  const cas = [['40x8,40x8,40x8,40x8'], ['40x8,40x8,40x8,40x9'], ['40x8,40x10,40x10,40x10'], ['40x12,40x12,40x12,40x12'], ['40x9,40x9,40x8'], ['40x11,40x12,40x12,40x12']];
  cas.forEach(([txt]) => {
    const l = [sess(addDays(J, -1), [ex(DC, txt, '8-12', [2, 2, 1, 1])])];
    const o = { fourchette: '8-12', seriesPrevues: 4, aujourdhui: J };
    assert.deepStrictEqual(E.conseilProgression(H(l, DC), o), PROD.conseilProgression(PROD.historiqueExercice(PROD.normaliserSeances(l), DC), o), txt);
  });
  // Ordre actuel : 8/8/8/8 -> derniere serie ; 8/10/10/10 -> serie 1.
  const c1 = E.conseilProgression(H([sess(addDays(J, -1), [ex(DC, '40x8,40x8,40x8,40x8')])], DC), { fourchette: '8-12', seriesPrevues: 4, aujourdhui: J });
  assert.deepStrictEqual([c1.action, c1.serie, c1.reps], ['ajouter_rep', 4, 9]);
});

t('RIR vise selon la place de chaque serie dans la fourchette (exemple A du document V4)', () => {
  const v = (reps, rt) => reps.map((r, i) => E.rirViseV4(i + 1, reps.length, r, rt || '8-12'));
  assert.deepStrictEqual(v([8, 8, 9, 10]), [2, 2, 1.5, 1]);
  assert.deepStrictEqual(v([11, 11, 12, 12]), [2, 2, 1, 1]);
  assert.deepStrictEqual(v([8, 8, 8, 8]), [2, 2, 2, 2]);
  assert.deepStrictEqual(v([10, 11, 12, 13], '10-15'), [2, 2, 1.5, 1]);
  assert.deepStrictEqual(v([12, 12, 12]), [2, 1, 1]);
  assert.ok([8, 9, 10, 15].every(r => E.rirViseV4(1, 1, r, '8-15') <= 2), 'jamais au-dessus de 2');
});

t('Capacite lue serie par serie, puis tendance (exemple de la regle corrigee)', () => {
  const lect = (rirPrec, rirJour, rirAvant) => {
    const l = [];
    if (rirAvant) l.push(sess('2026-11-20', [ex(DC, '40x10,40x10,40x10,40x10', '8-12', rirAvant)]));
    l.push(sess('2026-11-23', [ex(DC, '40x10,40x10,40x10,40x10', '8-12', rirPrec)]), sess('2026-11-26', [ex(DC, '40x10,40x10,40x10,40x10', '8-12', rirJour)]));
    const h = H(l, DC); return E.lectureSeanceV4(h[h.length - 1], '8-12', h[h.length - 2], h[h.length - 3]);
  };
  // Precedente : capacite 12/12/11/11.
  assert.strictEqual(lect([2, 2, 1, 1], [3, 2, 2, 1]).tendance, 'stable', '+1/0/+1/0 : stable');
  assert.strictEqual(lect([2, 2, 1, 1], [4, 2, 3, 1]).tendance, 'hausse', '+2/0/+2/0 : hausse');
  assert.strictEqual(lect([2, 2, 1, 1], [5, 0, 2, 1]).tendance, 'incertaine', '+3/-2/+1/0 : incertaine');
  // +1 deux fois de suite sur les memes series -> hausse.
  assert.strictEqual(lect([3, 3, 1, 1], [4, 4, 1, 1], [2, 2, 1, 1]).tendance, 'hausse');
  // RIR saisi sur 2 series sur 4 : sous le minimum de 3 -> non mesure.
  const r = lect([2, 2, 1, 1], [2, 2, null, null]); assert.strictEqual(r.mesurable, false); assert.strictEqual(r.rirMinimum, 3);
});

t('Hausse : charge suivante lue dans l\'historique (curl marteau 10 -> 12 kg, jamais 11,25), performance reelle avant estimation', () => {
  const l = suite(CM, '10-15', [['10x15,10x15,10x15', [2, 1, 1]], ['12x10,12x10,12x10', [2, 1, 1]], ['10x13,10x13,10x13', [2, 1, 1]], ['10x15,10x15,10x15', [2, 1, 1]]]);
  const r = P4(l, routine([[CM, 3, '10-15']]));
  const p = r.propositions.find(x => x.cible.exercice === CM);
  assert.ok(p, 'une proposition'); assert.strictEqual(p.apres.charge, 12); assert.strictEqual(p.titre, 'Passer de 10 à 12 kg');
  assert.ok(/déjà fait 10 répétitions/.test(p.raison), p.raison); assert.strictEqual(p.v4, true);
  info(p.titre + ' — ' + p.raison);
});

t('Hausse sans charge connue au-dessus : aucun increment invente, conseil « plus petite charge disponible »', () => {
  const l = suite(DC, '8-12', [['40x12,40x12,40x12,40x12', [2, 2, 1, 1]]]);
  const r = P4(l, routine([[DC, 4]]));
  assert.strictEqual(r.propositions.filter(x => x.cible.exercice === DC && x.type === 'charge').length, 0);
  const d = r.v4.exercices.find(x => x.exercice === DC); assert.ok(/plus petite charge disponible au-dessus de 40 kg/.test(d.conseil), d.conseil);
});

t('Historique defavorable a la charge suivante -> fourchette temporaire 8-15 (exemple C)', () => {
  const l = suite(DC, '8-12', [['16x12,16x12,16x12,16x12', [2, 2, 1, 1]], ['18x7,18x6,18x6,18x6', [1, 0, 0, 0]], ['16x12,16x12,16x12,16x12', [2, 2, 1, 1]]]);
  const R = routine([[DC, 4]]), r = P4(l, R), p = r.propositions.find(x => x.cible.exercice === DC);
  assert.strictEqual(p.type, 'fourchette_temporaire'); assert.deepStrictEqual([p.apres.fourchette, p.apres.charge, p.apres.chargeSuivante, p.apres.origine], ['8-15', 16, 18, '8-12']);
  const a = E.appliquerProposition(R, p, { le: '2026-11-28T10:00:00Z' }); assert.ok(a.ok);
  const e = a.routines[0].exercises[0]; assert.deepStrictEqual([e.repsTarget, e.fourchetteOrigine, e.chargeSuivanteV4, e.chargeCible], ['8-15', '8-12', 18, undefined]);
  info(p.titre + ' — ' + p.raison);
});

t('Hausse ratee sans charge intermediaire -> reprendre l\'ancienne charge en 8-15 ; puis hausse qui retablit 8-12 (exemple E)', () => {
  const l = suite(DC, '8-12', [['12x12,12x12,12x12,12x12', [2, 2, 1, 1]], ['14x7,14x6,14x6,14x6', [1, 0, 0, 0]], ['14x6,14x6,14x6,14x5', [0, 0, 0, 0]]]);
  const R = routine([[DC, 4]]), p = P4(l, R).propositions.find(x => x.cible.exercice === DC);
  assert.strictEqual(p.type, 'fourchette_temporaire'); assert.deepStrictEqual([p.apres.charge, p.apres.fourchette, p.apres.chargeSuivante], [12, '8-15', 14]);
  assert.strictEqual(p.titre, 'Reprendre 12 kg en 8-15 répétitions (temporaire)');
  const a = E.appliquerProposition(R, p, { le: J + 'T10:00:00Z' }); const e = a.routines[0].exercises[0];
  assert.deepStrictEqual([e.repsTarget, e.chargeCible, e.fourchetteOrigine], ['8-15', 12, '8-12']);
  // Plus tard : 15 partout a 12 kg en 8-15 -> hausse a 14 kg, l'ancien essai ne compte plus (12 reps seulement avant) ; 8-12 retabli.
  const l2 = l.concat([sess(addDays(J, 30), [ex(DC, '12x15,12x15,12x15,12x15', '8-15', [2, 2, 1, 1])])]);
  const r2 = E.propositionsAdaptation({ sessions: l2, routines: a.routines }, { maintenant: addDays(J, 31), v4: true });
  const p2 = r2.propositions.find(x => x.cible.exercice === DC);
  assert.deepStrictEqual([p2.type, p2.apres.charge, p2.apres.retablirFourchette], ['charge', 14, '8-12']);
  assert.ok(/Estimation à 14 kg : environ 8/.test(p2.raison), p2.raison);
  const a2 = E.appliquerProposition(a.routines, p2, { le: addDays(J, 31) + 'T10:00:00Z' }); const e2 = a2.routines[0].exercises[0];
  assert.deepStrictEqual([e2.repsTarget, e2.chargeCible, e2.fourchetteOrigine], ['8-12', 14, undefined]);
  // Avec une charge intermediaire deja utilisee (13 kg) : retour a 13 kg.
  const l3 = [sess('2026-10-01', [ex(DC, '13x8,13x8,13x8,13x8', '8-12', null)])].concat(l);
  const p3 = P4(l3, R).propositions.find(x => x.cible.exercice === DC);
  assert.deepStrictEqual([p3.type, p3.apres.charge, p3.titre], ['charge', 13, 'Revenir de 14 à 13 kg']);
});

t('Baisse : -5 % vers une charge connue, jamais plus de -10 %, pas de baisse si la force est stable (exemple F)', () => {
  assert.deepStrictEqual(E.baisseV4(45, [40, 42.5, 45], 'baisse', true), { type: 'baisse', depuis: 45, vers: 42.5, pct: 5.6 });
  const m = E.baisseV4(12, [10, 12], 'baisse', true); assert.strictEqual(m.type, 'charge_manquante'); assert.ok(/entre 10,8 et 12 kg/.test(m.texte), m.texte);
  assert.strictEqual(E.baisseV4(45, [42.5, 45], 'stable', true).type, 'pas_de_baisse');
  assert.strictEqual(E.baisseV4(45, [45], 'non_mesuree', false).type, 'charge_manquante');
});

t('Retour arriere : annuler une decision acceptee la marque refusee (jamais reproposee avec les memes chiffres), rien n\'est efface', () => {
  const p = { id: 'x', type: 'charge', cible: { exercice: DC, fourchette: '8-12' }, avant: { charge: 40 }, apres: { charge: 42.5 }, titre: 'Passer de 40 à 42,5 kg', raison: 'r', v4: true };
  const d = E.enregistrerDecision(null, p, 'acceptee', '2026-11-28T10:00:00Z'); assert.strictEqual(d.decisions.x.v4, true);
  const a = E.annulerDecision(d, 'x', '2026-11-29T10:00:00Z'); assert.ok(a.ok);
  assert.deepStrictEqual([a.decisions.decisions.x.statut, a.decisions.decisions.x.annulee, a.decisions.decisions.x.titre], ['refusee', true, 'Passer de 40 à 42,5 kg']);
  assert.strictEqual(E.annulerDecision(a.decisions, 'x').ok, false);
});

t('Sans l\'option v4 : propositions strictement identiques a la production (scenarios ci-dessus)', () => {
  const sc = [suite(CM, '10-15', [['10x15,10x15,10x15', 2], ['10x15,10x15,10x15', 2], ['10x15,10x15,10x15', 2]]),
    suite(DC, '8-12', [['40x10,40x10,40x10', 2], ['40x10,40x10,40x10', 2], ['40x10,40x10,40x10', 2], ['40x10,40x10,40x10', 2], ['40x9,40x9,40x9', 2], ['40x7,40x7,40x7', 2]])];
  sc.forEach(l => { const R = routine([[CM, 3, '10-15'], [DC, 3]]);
    const a = E.propositionsAdaptation({ sessions: l, routines: R }, { maintenant: J }), b = PROD.propositionsAdaptation({ sessions: l, routines: R }, { maintenant: J });
    delete a.version; delete b.version; assert.deepStrictEqual(a, b); assert.strictEqual(a.v4, undefined); });
});

if (EXPORT_FILE) {
  const EXP = JSON.parse(fs.readFileSync(EXPORT_FILE, 'utf8'));
  t('Tes donnees : conseil de progression identique a la production pour chaque exercice, a chaque seance', () => {
    const fn = n => String(n || '').trim(); let nb = 0;
    const seances = E.normaliserSeances(EXP.sessions), seancesP = PROD.normaliserSeances(EXP.sessions);
    const noms = [...new Set(seances.flatMap(s => s.exercices.map(e => e.nom)))];
    noms.forEach(nom => { const h = E.historiqueExercice(seances, nom), hp = PROD.historiqueExercice(seancesP, nom);
      h.forEach((x, i) => { const o = { fourchette: x.fourchette.texte || '', seriesPrevues: 4, aujourdhui: x.date };
        assert.deepStrictEqual(E.conseilProgression(h.slice(0, i + 1), o), PROD.conseilProgression(hp.slice(0, i + 1), o), nom + ' ' + x.date); nb++; }); });
    info(nb + ' conseils compares : tous identiques a la production');
  });
  t('Tes donnees : propositions sans v4 identiques a la production ; avec v4, aucun plantage et aucune donnee modifiee', () => {
    const avant = JSON.stringify(EXP), dates = ['2026-08-01', '2026-10-01', '2026-11-28'];
    dates.forEach(dt => { const S = EXP.sessions.filter(s => s.date <= dt);
      const a = E.propositionsAdaptation({ sessions: S, routines: EXP.routines, fatigue: EXP.fatigue }, { maintenant: dt }), b = PROD.propositionsAdaptation({ sessions: S, routines: EXP.routines, fatigue: EXP.fatigue }, { maintenant: dt });
      delete a.version; delete b.version; assert.deepStrictEqual(a, b, dt);
      const c = E.propositionsAdaptation({ sessions: S, routines: EXP.routines, fatigue: EXP.fatigue }, { maintenant: dt, v4: true });
      if (dt === '2026-11-28') { info('V4 au 28/11 : ' + c.v4.exercices.length + ' exercices analyses, ' + c.propositions.length + ' proposition(s)');
        c.propositions.forEach(p => info('  - ' + p.titre)); } });
    assert.strictEqual(JSON.stringify(EXP), avant, 'donnees intactes');
  });
}

let ok = 0;
for (const [n, f] of tests) { try { f(); ok++; console.log('OK   ' + n); } catch (e) { console.log('FAIL ' + n + '\n     -> ' + String(e.message || e).split('\n').slice(0, 6).join(' | ')); } }
infos.forEach(s => console.log('       info : ' + s));
console.log('\n' + ok + '/' + tests.length + ' tests passes'); process.exitCode = ok === tests.length ? 0 : 1;
