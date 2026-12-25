// Tatanka femme : memes groupes que l'homme, zones dans l'image et sans chevauchement genant, images presentes hors connexion.
const assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm'), R = path.join(__dirname, '..'), SRC = fs.readFileSync(path.join(R, 'index.html'), 'utf8');
let n = 0, ok = 0; const t = (nom, f) => { n++; try { f(); ok++; console.log('OK   ' + nom); } catch (e) { console.log('ECHEC ' + nom + '\n     ' + e.message); process.exitCode = 1; } };
const c = {}; vm.createContext(c); const cut = (a, b) => { const i = SRC.indexOf(a); return SRC.slice(i, SRC.indexOf(b, i)); };
vm.runInContext((cut('const CARTE_MUSCLES', '// Contour arrondi') + cut('const ZONES_FEMME', 'function tatankaChoisi')).replace(/^const /gm, 'var '), c);
const H = c.TATANKAS.h, F = c.TATANKAS.f;
t('11 zones, memes identifiants, libelles et groupes du moteur que l homme', () => { assert.strictEqual(F.zones.length, 11); const k = z => JSON.stringify([z.id, z.label, z.groupes]); assert.deepStrictEqual(F.zones.map(k).join(), H.zones.map(k).join()); });
t('memes vues (face / dos) que l homme pour chaque muscle', () => F.zones.forEach((z, i) => assert.strictEqual(z.zones.map(x => x[0]).join(), H.zones[i].zones.map(x => x[0]).join(), z.id)));
t('chaque zone reste dans l image, cote gauche de l axe', () => F.zones.forEach(z => z.zones.forEach(([v, p]) => { assert.ok(p.length >= 5); p.forEach(([x, y]) => assert.ok(x >= 140 && x <= F.axes[v] && y >= 0 && y <= 1024, z.id + ' ' + x + ',' + y)); })));
t('le centre d une zone n appartient qu a un seul muscle', () => { const dans = (p, x, y) => { let d = false; for (let i = 0, j = p.length - 1; i < p.length; j = i++) if ((p[i][1] > y) !== (p[j][1] > y) && x < (p[j][0] - p[i][0]) * (y - p[i][1]) / (p[j][1] - p[i][1]) + p[i][0]) d = !d; return d; };
  F.zones.forEach(z => z.zones.forEach(([v, p]) => { const x = p.reduce((a, q) => a + q[0], 0) / p.length, y = p.reduce((a, q) => a + q[1], 0) / p.length; const l = F.zones.filter(o => o.zones.some(([w, q]) => w === v && dans(q, x, y))).map(o => o.id); assert.deepStrictEqual(l.join(), z.id); })); });
t('images presentes, legeres, et disponibles hors connexion', () => { const sw = fs.readFileSync(path.join(R, 'sw.js'), 'utf8'); [F.sombre, F.actif].forEach(f => { assert.ok(fs.statSync(path.join(R, f)).size < 150000, f); assert.ok(sw.indexOf('"/' + f + '"') > 0, f); }); });
console.log('\n' + ok + '/' + n + ' tests passes');
