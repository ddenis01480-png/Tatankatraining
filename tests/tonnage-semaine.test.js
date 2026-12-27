// Accueil : tonnage des 7 derniers jours. Chaque seance ne doit etre comptee qu'une fois (l'ancien calcul repartait du total precedent).
// Teste la VRAIE ligne de index.html et de coach.html. Copie reelle : REF_FILE=... (facultatif, jamais modifiee).
const assert = require('assert'), fs = require('fs'), path = require('path');
let n = 0, ok = 0; const t = (nom, f) => { n++; try { f(); ok++; console.log('OK   ' + nom); } catch (e) { console.log('ECHEC ' + nom + '\n     ' + e.message); process.exitCode = 1; } };
const calcul = fichier => { const l = fs.readFileSync(path.join(__dirname, '..', fichier), 'utf8').match(/const weekTonnage = [^\n]*/g); assert.strictEqual(l.length, 1); return (w, coach) => new Function('weekSessions', '_aLeCoach', l[0] + '\n return weekTonnage;')(w, () => coach !== false); };
const serie = (w, r) => ({ weight: w, reps: r }), seance = (...ex) => ({ exercises: ex.map(sets => ({ sets })) });
const attendu = l => Math.round(l.reduce((a, s) => a + (s.exercises || []).reduce((b, e) => b + (e.sets || []).reduce((c, z) => c + (z.weight && z.reps ? parseFloat(z.weight) * parseInt(z.reps) : 0), 0), 0), 0));
for (const f of ['index.html', 'coach.html']) {
  const c = calcul(f);
  t(f + ' : aucune seance = 0', () => assert.strictEqual(c([]), 0));
  t(f + ' : une seance, plusieurs exercices', () => assert.strictEqual(c([seance([serie(100, 10), serie(100, 8)], [serie(20, 10)])]), 2000));
  t(f + ' : trois seances de 1000 kg = 3000 kg (l ancien calcul donnait 7000)', () => assert.strictEqual(c([1, 2, 3].map(() => seance([serie(100, 10)]))), 3000));
  t(f + ' : compte sans le coach : affichage inchange', () => assert.strictEqual(c([1, 2, 3].map(() => seance([serie(100, 10)])), false), 7000));
  t(f + ' : series vides, texte et seance sans exercice', () => assert.strictEqual(c([seance([serie('', 10), serie('62.5', '8'), serie(50, '')]), {}, { exercises: [{}] }]), 500));
}
if (process.env.REF_FILE && fs.existsSync(process.env.REF_FILE)) t('COPIE REELLE : total juste a chaque jour d entrainement, copie intacte', () => {
  const brut = fs.readFileSync(process.env.REF_FILE, 'utf8'), v = JSON.parse(brut)[0], avant = JSON.stringify(v), c = calcul('index.html'); let jours = 0;
  assert.strictEqual(v.sessions.length, 160);
  for (const d of new Set(v.sessions.map(s => s.date))) { const l = v.sessions.filter(s => { const k = (Date.parse(d) - Date.parse(s.date)) / 864e5; return k >= 0 && k <= 7; }); assert.strictEqual(c(l), attendu(l), d); jours++; }
  assert.strictEqual(c(v.sessions), attendu(v.sessions)); assert.strictEqual(JSON.stringify(v), avant); console.log('     ' + jours + ' jours verifies');
});
console.log('\n' + ok + '/' + n + ' tests passes');
