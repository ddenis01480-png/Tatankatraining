// Lancer : node tests/notif-repos.test.js
// Notification de fin de repos : chiffrement, signature VAPID, signature QStash,
// fonctions Vercel (avec faux reseau), gardien sw.js (affichage), et branchement dans index.html.
const fs = require('fs'), path = require('path'), crypto = require('crypto'), vm = require('vm'), assert = require('assert');
const R = path.join(__dirname, '..');
const W = require(path.join(R, 'api/_webpush.js'));
let ok = 0, total = 0;
async function t(nom, f) { total++; try { await f(); ok++; } catch (e) { console.log('ECHEC', nom, '\n ', e.message); } }

// Dechiffrement cote telephone (implementation independante, RFC 8291) pour verifier le chiffrement.
function dechiffrer(corps, ua, auth) {
  const sel = corps.subarray(0, 16), idlen = corps[20], asPublic = corps.subarray(21, 21 + idlen), chiffre = corps.subarray(21 + idlen);
  const partage = ua.computeSecret(asPublic);
  const info = Buffer.concat([Buffer.from('WebPush: info\0'), ua.getPublicKey(), asPublic]);
  const ikm = Buffer.from(crypto.hkdfSync('sha256', partage, auth, info, 32));
  const cek = Buffer.from(crypto.hkdfSync('sha256', ikm, sel, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(crypto.hkdfSync('sha256', ikm, sel, Buffer.from('Content-Encoding: nonce\0'), 12));
  const d = crypto.createDecipheriv('aes-128-gcm', cek, nonce);
  d.setAuthTag(chiffre.subarray(chiffre.length - 16));
  const clair = Buffer.concat([d.update(chiffre.subarray(0, chiffre.length - 16)), d.final()]);
  assert.strictEqual(clair[clair.length - 1], 2, 'delimiteur de dernier bloc');
  return clair.subarray(0, clair.length - 1).toString('utf8');
}
function nouveauTelephone() {
  const ua = crypto.createECDH('prime256v1'); ua.generateKeys(); const auth = crypto.randomBytes(16);
  return { ua, auth, abonnement: { endpoint: 'https://web.push.apple.com/QGHtest123', keys: { p256dh: W.b64u(ua.getPublicKey()), auth: W.b64u(auth) } } };
}
function clesVapid() { const e = crypto.createECDH('prime256v1'); e.generateKeys(); return { pub: W.b64u(e.getPublicKey()), priv: W.b64u(e.getPrivateKey()) }; }
function jetonQstash(cle, sub, corps, decalage) {
  const n = Math.floor(Date.now() / 1000) + (decalage || 0);
  const h = W.b64u(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const p = W.b64u(JSON.stringify({ iss: 'Upstash', sub, exp: n + 300, nbf: n, iat: n, jti: 'x', body: W.b64u(crypto.createHash('sha256').update(corps).digest()) }));
  return h + '.' + p + '.' + W.b64u(crypto.createHmac('sha256', cle).update(h + '.' + p).digest());
}
function fauxRes() { const r = { code: 0, corps: null, entetes: {} }; r.status = c => { r.code = c; return r; }; r.json = j => { r.corps = j; return r; }; r.end = () => r; r.setHeader = (k, v) => { r.entetes[k] = v; }; return r; }
function fauxReq(methode, corps, entetes) {
  const { Readable } = require('stream');
  const req = Readable.from(typeof corps === 'string' ? [corps] : []);
  req.method = methode; req.headers = Object.assign({ host: 'tatankatraining-git-notif-repos-x.vercel.app' }, entetes || {}); req.body = corps;
  return req;
}

(async () => {
  await t('chiffrement : le telephone retrouve exactement le message', () => {
    const tel = nouveauTelephone();
    const msg = JSON.stringify({ titre: 'Repos terminé', texte: 'Prochaine série : Développé couché (série 3)' });
    assert.strictEqual(dechiffrer(W.chiffrer(msg, tel.abonnement.keys.p256dh, tel.abonnement.keys.auth), tel.ua, tel.auth), msg);
  });
  await t('chiffrement : un autre telephone ne peut pas lire', () => {
    const a = nouveauTelephone(), b = nouveauTelephone();
    assert.throws(() => dechiffrer(W.chiffrer('secret', a.abonnement.keys.p256dh, a.abonnement.keys.auth), b.ua, b.auth));
  });
  await t('VAPID : signature ES256 verifiable avec la cle publique, audience = service de notification', () => {
    const k = clesVapid();
    const j = W.jetonVapid('https://web.push.apple.com/abc', k.pub, k.priv, 'https://tatankatraining.vercel.app');
    const [h, p, s] = j.split('.'); const pub = W.deB64u(k.pub);
    const cle = crypto.createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: W.b64u(pub.subarray(1, 33)), y: W.b64u(pub.subarray(33)) }, format: 'jwk' });
    assert.ok(crypto.verify('sha256', Buffer.from(h + '.' + p), { key: cle, dsaEncoding: 'ieee-p1363' }, W.deB64u(s)));
    const c = JSON.parse(W.deB64u(p)); assert.strictEqual(c.aud, 'https://web.push.apple.com'); assert.ok(c.exp > Date.now() / 1000);
  });
  await t('QStash : signature acceptee (cle actuelle ou suivante), refusee si corps/adresse/cle/date faux', () => {
    const url = 'https://h.vercel.app/api/repos-envoyer', corps = '{"a":1}', env = { QSTASH_CURRENT_SIGNING_KEY: 'c1', QSTASH_NEXT_SIGNING_KEY: 'c2' };
    assert.ok(W.signatureQstashValide(jetonQstash('c1', url, corps), url, corps, env));
    assert.ok(W.signatureQstashValide(jetonQstash('c2', url, corps), url, corps, env));
    assert.ok(!W.signatureQstashValide(jetonQstash('c3', url, corps), url, corps, env));
    assert.ok(!W.signatureQstashValide(jetonQstash('c1', url, corps), url, corps + ' ', env));
    assert.ok(!W.signatureQstashValide(jetonQstash('c1', 'https://autre/api/repos-envoyer', corps), url, corps, env));
    assert.ok(!W.signatureQstashValide(jetonQstash('c1', url, corps, -1000), url, corps, env));
    assert.ok(!W.signatureQstashValide('', url, corps, env));
  });
  await t('abonnement : seuls les services de notification connus sont acceptes', () => {
    const tel = nouveauTelephone();
    assert.ok(W.abonnementValide(tel.abonnement));
    assert.ok(W.abonnementValide(Object.assign({}, tel.abonnement, { endpoint: 'https://fcm.googleapis.com/fcm/send/abc' })));
    assert.ok(!W.abonnementValide(Object.assign({}, tel.abonnement, { endpoint: 'https://pirate.example.com/x' })));
    assert.ok(!W.abonnementValide(Object.assign({}, tel.abonnement, { endpoint: 'http://web.push.apple.com/x' })));
    assert.ok(!W.abonnementValide({ endpoint: tel.abonnement.endpoint, keys: { p256dh: 'abc', auth: 'def' } }));
  });

  // ---- fonctions Vercel avec faux reseau ----
  const k = clesVapid();
  const ENV = { QSTASH_TOKEN: 'jeton', QSTASH_CURRENT_SIGNING_KEY: 'c1', QSTASH_NEXT_SIGNING_KEY: 'c2', VAPID_PUBLIC_KEY: k.pub, VAPID_PRIVATE_KEY: k.priv };
  const envAvant = Object.assign({}, process.env); Object.assign(process.env, ENV);
  const appels = []; const fetchAvant = global.fetch;
  global.fetch = async (url, o) => { appels.push({ url, o }); if (/\/v2\/publish\//.test(url)) return { ok: true, status: 201, text: async () => '{"messageId":"msg_123"}' }; return { ok: true, status: 201, text: async () => '' }; };
  const notif = require(path.join(R, 'api/repos-notif.js')), envoyer = require(path.join(R, 'api/repos-envoyer.js'));
  const tel = nouveauTelephone();
  let corpsPublie = '';

  await t('repos-notif : cle publique donnee en GET', async () => { const r = fauxRes(); await notif(fauxReq('GET'), r); assert.strictEqual(r.corps.cle, k.pub); });
  await t('repos-notif : programmer -> QStash avec delai, sans relance, vers repos-envoyer du meme hote', async () => {
    const r = fauxRes(); appels.length = 0;
    await notif(fauxReq('POST', { action: 'programmer', abonnement: tel.abonnement, delai: 90, titre: 'Repos terminé', texte: 'Prochaine série : Squat (série 2)' }, { origin: 'https://tatankatraining-git-notif-repos-x.vercel.app' }), r);
    assert.strictEqual(r.code, 200); assert.strictEqual(r.corps.id, 'msg_123');
    assert.strictEqual(appels[0].url, 'https://qstash.upstash.io/v2/publish/https://tatankatraining-git-notif-repos-x.vercel.app/api/repos-envoyer');
    assert.strictEqual(appels[0].o.headers['Upstash-Delay'], '90s'); assert.strictEqual(appels[0].o.headers['Upstash-Retries'], '0');
    corpsPublie = appels[0].o.body; assert.ok(!/Authorization/i.test(corpsPublie));
  });
  await t('repos-notif : refuse autre page, delai hors bornes, adresse inconnue, action inconnue', async () => {
    let r = fauxRes(); await notif(fauxReq('POST', { action: 'programmer', abonnement: tel.abonnement, delai: 90 }, { origin: 'https://pirate.example.com' }), r); assert.strictEqual(r.code, 403);
    r = fauxRes(); await notif(fauxReq('POST', { action: 'programmer', abonnement: tel.abonnement, delai: 4000 }), r); assert.strictEqual(r.code, 400);
    r = fauxRes(); await notif(fauxReq('POST', { action: 'programmer', abonnement: { endpoint: 'https://pirate.example.com/x', keys: tel.abonnement.keys }, delai: 90 }), r); assert.strictEqual(r.code, 400);
    r = fauxRes(); await notif(fauxReq('POST', { action: 'effacer' }), r); assert.strictEqual(r.code, 400);
  });
  await t('repos-notif : annuler -> DELETE du rappel chez QStash', async () => {
    const r = fauxRes(); appels.length = 0;
    await notif(fauxReq('POST', { action: 'annuler', id: 'msg_123' }), r);
    assert.strictEqual(r.code, 200); assert.strictEqual(appels[0].o.method, 'DELETE'); assert.ok(/\/v2\/messages\/msg_123$/.test(appels[0].url));
  });
  await t('repos-notif : limite gratuite atteinte (429) -> reponse 429, rien ne plante', async () => {
    const f = global.fetch; global.fetch = async () => ({ ok: false, status: 429, text: async () => 'quota' });
    const r = fauxRes(); await notif(fauxReq('POST', { action: 'programmer', abonnement: tel.abonnement, delai: 90 }), r);
    global.fetch = f; assert.strictEqual(r.code, 429);
  });
  await t('repos-notif : non configure -> 503 (aucune cle)', async () => {
    const tok = process.env.QSTASH_TOKEN; delete process.env.QSTASH_TOKEN;
    const r = fauxRes(); await notif(fauxReq('GET'), r); process.env.QSTASH_TOKEN = tok; assert.strictEqual(r.code, 503);
  });
  await t('repos-envoyer : signature valide -> notification chiffree envoyee au telephone', async () => {
    appels.length = 0; const r = fauxRes();
    const url = 'https://tatankatraining-git-notif-repos-x.vercel.app/api/repos-envoyer';
    await envoyer(fauxReq('POST', corpsPublie, { 'upstash-signature': jetonQstash('c1', url, corpsPublie), 'content-type': 'text/plain' }), r);
    assert.strictEqual(r.code, 200); assert.strictEqual(appels[0].url, tel.abonnement.endpoint);
    const h = appels[0].o.headers; assert.strictEqual(h['Content-Encoding'], 'aes128gcm'); assert.ok(h.Authorization.startsWith('vapid t=')); assert.strictEqual(h.TTL, '120');
    const m = JSON.parse(dechiffrer(appels[0].o.body, tel.ua, tel.auth));
    assert.strictEqual(m.titre, 'Repos terminé'); assert.strictEqual(m.texte, 'Prochaine série : Squat (série 2)');
  });
  await t('repos-envoyer : sans signature valide -> 401 et rien envoye', async () => {
    appels.length = 0; const r = fauxRes();
    await envoyer(fauxReq('POST', corpsPublie, { 'upstash-signature': jetonQstash('mauvaise', 'x', corpsPublie) }), r);
    assert.strictEqual(r.code, 401); assert.strictEqual(appels.length, 0);
  });
  global.fetch = fetchAvant; process.env = envAvant;

  // ---- gardien sw.js ----
  function chargerSW(fenetres) {
    const ec = {}, montrees = [], fermees = [];
    const self = { addEventListener: (n, f) => { ec[n] = f; }, location: { origin: 'https://h' },
      clients: { matchAll: async () => fenetres },
      registration: { showNotification: async (t, o) => { montrees.push({ t, o }); }, getNotifications: async () => [{ close: () => fermees.push(1) }] } };
    vm.runInNewContext(fs.readFileSync(path.join(R, 'sw.js'), 'utf8'), { self, caches: {}, fetch: () => {}, URL, Request: function () {}, setTimeout, clearTimeout, Promise, console });
    return { ec, montrees, fermees };
  }
  async function pousser(sw, data) { let p; sw.ec.push({ data: { json: () => data }, waitUntil: x => { p = x; } }); await p; }
  await t('sw.js : appli fermee -> notification affichee avec son, texte du serveur', async () => {
    const sw = chargerSW([]); await pousser(sw, { titre: 'Repos terminé', texte: 'Prochaine série : Squat' });
    assert.strictEqual(sw.montrees.length, 1); assert.strictEqual(sw.montrees[0].t, 'Repos terminé');
    assert.strictEqual(sw.montrees[0].o.body, 'Prochaine série : Squat'); assert.ok(!sw.montrees[0].o.silent); assert.strictEqual(sw.fermees.length, 0);
  });
  await t('sw.js : appli ouverte a l\'ecran -> affichee sans son puis retiree (le bip de l\'appli suffit)', async () => {
    const sw = chargerSW([{ visibilityState: 'visible' }]); await pousser(sw, { titre: 'Repos terminé' });
    assert.strictEqual(sw.montrees[0].o.silent, true); assert.strictEqual(sw.fermees.length, 1);
  });
  await t('sw.js : bouton d\'urgence intact, notif-repos.js dans la copie hors connexion', () => {
    const SW = fs.readFileSync(path.join(R, 'sw.js'), 'utf8');
    assert.ok(/var DESACTIVE = false;/.test(SW)); assert.ok(/self\.registration\.unregister\(\)/.test(SW));
    assert.ok(/"\/notif-repos\.js"/.test(SW)); assert.ok(fs.existsSync(path.join(R, 'notif-repos.js')));
  });

  // ---- branchement dans index.html ----
  await t('index.html : notif-repos.js charge, repos programme au lancement et annule au STOP / fin de seance', () => {
    const H = fs.readFileSync(path.join(R, 'index.html'), 'utf8');
    assert.ok(H.includes('<script src="/notif-repos.js"></script>'));
    assert.ok(/startTimer\(ex\.name, setIdx \+ 1, ex\.rest \|\| 90, prochaine\)/.test(H));
    assert.ok(/function stopTimer\(\) \{\s*notifAnnuler\(\);/.test(H));
    assert.ok(H.includes('useEffect(() => { if (!timerOn) notifAnnuler(); }, [timerOn]);'));
  });

  console.log(ok + '/' + total + ' tests passes');
  if (ok !== total) process.exit(1);
})();
