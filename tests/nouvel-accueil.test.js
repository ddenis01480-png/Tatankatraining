// Nouvel accueil et page Etat musculaire : vrai code de index.html (fonctions sans JSX), moteur et arbitre reels.
const assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm');
const R = path.join(__dirname, '..'), SRC = fs.readFileSync(path.join(R, 'index.html'), 'utf8'), CE = require('../coach-engine.js'), ARB = require('../coach-arbitre.js');
let n = 0, ok = 0; const t = (nom, f) => { n++; try { f(); ok++; console.log('OK   ' + nom); } catch (e) { console.log('ECHEC ' + nom + '\n     ' + String(e.message).slice(0, 400)); process.exitCode = 1; } };
const coupe = (a, b) => { const i = SRC.indexOf(a), j = SRC.indexOf(b, i); assert.ok(i >= 0 && j > i, a); return SRC.slice(i, j); };
const c = { console, window: {} }; vm.createContext(c);
vm.runInContext(coupe('const CATEGORIES_MUSCLES', '// Un seul calcul du coach').replace(/^const /gm, 'var '), c);
const J = x => JSON.parse(JSON.stringify(x)), mu = (muscle, verdict, compte) => ({ muscle, libelle: muscle, verdict, compte: compte || null, texteVerdict: verdict });

t('chaque verdict du coach a UNE categorie, celle demandee ; « progresse lentement » et « a surveiller » a part', () => {
  const att = { progresse: 'progression', ralentit: 'lent', a_surveiller: 'surveiller', stagne: 'difficulte', regresse: 'difficulte', illisible: 'sans', indirect: 'sans', non_travaille: 'sans' };
  const src = fs.readFileSync(path.join(R, 'coach-arbitre.js'), 'utf8').match(/var VERDICTS = \{([^}]*)\}/)[1];
  const verdicts = [...src.matchAll(/(\w+):/g)].map(m => m[1]); assert.deepStrictEqual(verdicts.slice().sort(), Object.keys(att).sort(), 'un verdict du coach n a pas de categorie');
  verdicts.forEach(v => { assert.strictEqual(c.categorieMuscle(v).id, att[v], v); assert.strictEqual(c.CATEGORIES_MUSCLES.filter(x => x.verdicts.indexOf(v) >= 0).length, 1); });
  assert.ok(!c.CATEGORIES_MUSCLES.some(x => /stable/i.test(x.label)), 'pas de compteur stable : ce verdict n existe pas');
});
t('compteurs : la somme fait toujours le nombre de muscles ; barre complete', () => {
  const l = [mu('a', 'progresse'), mu('b', 'ralentit'), mu('c', 'a_surveiller'), mu('d', 'stagne'), mu('e', 'regresse'), mu('f', 'illisible'), mu('g', 'indirect'), mu('h', 'non_travaille')], s = c.syntheseMuscles(l);
  assert.strictEqual(Object.values(s.par).reduce((a, x) => a + x.length, 0), 8); assert.strictEqual(s.barre.length, 8); assert.deepStrictEqual(J(Object.fromEntries(Object.entries(s.par).map(([k, v]) => [k, v.length]))), { progression: 1, lent: 1, surveiller: 1, difficulte: 2, sans: 3 });
});
t('« Progresse lentement » : ligne affichee seulement si un muscle est concerne', () => { assert.ok(/S\.par\.lent\.length > 0 && </.test(SRC)); assert.ok(/CATEGORIES_MUSCLES\.filter\(c => c\.id !== "lent"\)/.test(SRC)); });
t('charges : TOUTES gardees (12 sur 12), programme en premier, aucune limite dans le code', () => {
  const p = Array.from({ length: 12 }, (_, i) => ({ id: 'p' + i })), prog = { id: 'g' }, a = c.actionsCoach({ propositions: p, global: { proposition: prog, suivi: [], statut: 'proposition' } }, null);
  assert.strictEqual(a.charges.length, 12); assert.strictEqual(a.programme, prog);
  assert.strictEqual(c.enteteAccueil({ statut: 'proposition' }, a).texte, '13 réponses attendues : 1 pour ton programme, 12 pour tes charges.');
  const jsx = coupe('function AccueilCoach(', '// Detail lisible d'); assert.ok(/A\.charges\.map\(/.test(jsx)); assert.ok(!/charges\.slice|decisionsV4\.slice|suivi\.slice/.test(SRC)); assert.ok(jsx.indexOf('A.programme.titre') < jsx.indexOf('A.charges.map('));
});
t('entete : une phrase juste pour chaque statut du coach', () => {
  const A = k => ({ charges: Array(k).fill({}) });
  assert.strictEqual(c.enteteAccueil({ statut: 'programme_ok', message: 'M', detail: 'D' }, A(0)).texte, 'D'); assert.strictEqual(c.enteteAccueil({ statut: 'programme_ok', message: 'M', detail: 'D' }, A(1)).texte, '1 charge à valider.');
  assert.strictEqual(c.enteteAccueil({ statut: 'fatigue', message: 'F', detail: 'D' }, A(0)).titre, 'F'); assert.ok(/2 charges/.test(c.enteteAccueil({ statut: 'essai' }, A(2)).texte));
  assert.strictEqual(c.enteteAccueil({ statut: 'donnees_insuffisantes', message: 'Pas encore' }, A(0)).texte, 'Pas encore');
});
t('decisions : essai, conseil d annuler et anciennes decisions restent toutes accessibles', () => {
  const s = [{ id: 1, statut: 'acceptee', conseilAnnuler: false }, { id: 2, statut: 'acceptee', conseilAnnuler: true }, { id: 3, statut: 'refusee' }], d = { decisions: { a: { v4: true, statut: 'acceptee', le: '1' }, b: { v4: true, statut: 'acceptee', le: '3' }, c: { v4: true, statut: 'refusee', le: '2' } } };
  const a = c.actionsCoach({ propositions: [], global: { proposition: null, suivi: s, statut: 'essai' } }, d); assert.strictEqual(a.suivi.length, 2); assert.strictEqual(a.essai.id, 1); assert.deepStrictEqual(J(a.aAnnuler.map(x => x.id)), [2]); assert.deepStrictEqual(J(a.decisionsV4.map(x => x.id)), ['b', 'a']);
});
const ro = (id, k) => ({ id, name: 'R' + id + ' - Dos / Bras', exercises: Array(k === undefined ? 1 : k).fill({}) });
t('prochaine routine : suite de la derniere faite, boucle, routine vide ou supprimee ignoree', () => {
  const l = [ro(1), ro(2), ro(3, 0), ro(4)], s = (d, r, id) => ({ date: d, routineId: r, id: id || 1 });
  assert.strictEqual(c.prochaineRoutine(l, [s('2026-01-01', 1)]).id, 2); assert.strictEqual(c.prochaineRoutine(l, [s('2026-01-01', 2)]).id, 4); assert.strictEqual(c.prochaineRoutine(l, [s('2026-01-01', 4)]).id, 1);
  assert.strictEqual(c.prochaineRoutine(l, [s('2026-01-05', 99), s('2026-01-01', 1), s('2026-01-06', null)]).id, 2); assert.strictEqual(c.prochaineRoutine(l, [s('2026-01-05', 2), s('2026-01-01', 4)]).id, 4, 'ordre des dates');
  assert.strictEqual(c.prochaineRoutine(l, []).id, 1); assert.strictEqual(c.prochaineRoutine([], []), null); assert.strictEqual(c.prochaineRoutine([ro(1, 0)], []), null);
  assert.deepStrictEqual(J(c.nomRoutine(ro(1))), { court: 'R1', suite: 'Dos / Bras' }); assert.strictEqual(c.nomRoutine({ name: 'Libre' }).court, 'Libre');
});
t('semaine : chaque seance comptee une seule fois ; affichage du tonnage', () => {
  const m = Date.parse('2026-12-25T12:00:00Z'), s = d => ({ date: d, exercises: [{ sets: [{ weight: '100', reps: '10' }, { weight: '', reps: 5 }] }] });
  assert.deepStrictEqual(J(c.resumeSemaine([s('2026-12-10'), s('2026-12-20'), s('2026-12-22'), s('2026-12-24')], m)), { seances: 3, tonnage: 3000 }); assert.strictEqual(c.tonnageTexte(42791), '42,8 t'); assert.strictEqual(c.tonnageTexte(0), '—'); assert.strictEqual(c.tonnageTexte(800), '800 kg');
});
t('V4 eteinte ou coach absent : accueil d origine ; panne : repli sur l accueil d origine', () => {
  assert.ok(/function accueilCoachActif\(\) \{ return _coachV4Actif\(\) && !!_coachOptions\(\)\.coachGlobal && !!window\.TatankaArbitre && !!coachEngine\(\); \}/.test(SRC));
  assert.ok(/return accueilCoachActif\(\) \? <RepliEcran repli=\{actuel\}>/.test(SRC)); assert.ok(/if \(pret && !r\) return <HomeTab /.test(SRC));
});
t('accueil d origine : code strictement identique a la production', () => {
  const { execSync } = require('child_process'); let base; try { base = execSync('git show cb08cb0:index.html', { cwd: R, maxBuffer: 1e8, stdio: ['ignore', 'pipe', 'ignore'] }).toString(); } catch (e) { console.log('     (reference absente, ignore)'); return; }
  const f = s => { const i = s.indexOf('function HomeTab('); return s.slice(i, s.indexOf('\n}\n', i)); }; const net = s => s.replace(/\},_aLeCoach\(\)\?0:a\); \},0\)\);[^\n]*/, '},a); },0));'); // seule difference admise : tonnage corrige pour les comptes qui ont le coach, inchange pour les autres
  assert.strictEqual(net(f(SRC)), net(f(base))); const g = s => { const i = s.indexOf('function CoachPropositions('); return s.slice(i, s.indexOf('function HomeTab(')); }; assert.strictEqual(g(SRC), g(base));
});
t('Tatanka : choix enregistre par compte, exporte, jamais ecrase par un import ; carte unique et memes couleurs que l ajout d exercice', () => {
  assert.ok(/tatanka: "it3_tatanka"/.test(SRC)); assert.ok(/tatankaDejaChoisi\(\) \? \{ tatanka: tatankaChoisi\(\) \}/.test(SRC)); assert.ok(/&& !load\(KEYS\.tatanka\)\) save\(KEYS\.tatanka, data\.tatanka\)/.test(SRC));
  assert.strictEqual((SRC.match(/function CarteMuscles\(/g) || []).length, 1); assert.strictEqual((SRC.match(/<CarteMuscles /g) || []).length, 2); assert.ok(/fill="#ff6600" opacity="0\.5"/.test(SRC)); assert.ok(/\|\| TATANKAS\.h;/.test(SRC));
});
t('choix du Tatanka a la premiere ouverture : une seule fois, jamais pendant une seance, jamais avec le coach desactive', () => {
  assert.ok(/if \(aChoisir && !currentSets\) return <ChoixTatanka /.test(SRC)); assert.ok(/useState\(\(\) => !tatankaDejaChoisi\(\)\)/.test(SRC)); assert.strictEqual((SRC.match(/<ChoixTatanka /g) || []).length, 1); assert.ok(!/ChoixTatanka/.test(coupe('function HomeTab(', 'const CATEGORIES_MUSCLES')));
  let v = null; const x = { load: () => v, KEYS: {} }; vm.createContext(x); vm.runInContext(coupe('function tatankaChoisi()', 'function enregistrerTatanka'), x);
  assert.strictEqual(x.tatankaDejaChoisi(), false); assert.strictEqual(x.tatankaChoisi(), 'h'); v = 'f'; assert.strictEqual(x.tatankaDejaChoisi(), true); assert.strictEqual(x.tatankaChoisi(), 'f'); v = 'abc'; assert.strictEqual(x.tatankaDejaChoisi(), false);
});
t('aucune ecriture dans les nouveaux ecrans, sauf le choix du Tatanka et les fonctions de decision existantes', () => {
  const b = coupe('const CATEGORIES_MUSCLES', 'const FREQ_OPTIONS'); assert.deepStrictEqual(b.match(/\bsave\([^)]*\)/g), ['save(KEYS.tatanka, s)']); assert.ok(!/_ecrireVerifie|lsSetNs|localStorage|fetch\(|supa/.test(b));
});
if (process.env.REF_FILE && fs.existsSync(process.env.REF_FILE)) t('COPIE REELLE : 160 seances, 6 routines, chiffres de la maquette retrouves, copie intacte', () => {
  const v = JSON.parse(fs.readFileSync(process.env.REF_FILE))[0], avant = JSON.stringify(v), g = ARB.arbitrer(CE, v, { maintenant: '2026-12-25' }), s = c.syntheseMuscles(g.muscles);
  assert.strictEqual(v.sessions.length, 160); assert.strictEqual(v.routines.length, 6); assert.strictEqual(s.total, 15); assert.strictEqual(s.par.progression.length, 10); assert.strictEqual(s.par.sans.length, 5); assert.deepStrictEqual(J(s.reguliers.map(m => m.muscle)), ['Dos', 'Deltoïde post.', 'Pectoraux']);
  assert.ok(/^LEGS 1/.test(c.prochaineRoutine(v.routines, v.sessions).name)); assert.deepStrictEqual(J(c.resumeSemaine(v.sessions, Date.parse('2026-12-25T17:00:00Z'))), { seances: 4, tonnage: 42791 }); assert.strictEqual(JSON.stringify(v), avant);
});
console.log('\n' + ok + '/' + n + ' tests passes');
