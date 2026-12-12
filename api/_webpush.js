// ============================================================
// NOTIFICATION DE FIN DE REPOS : outils communs (pas une fonction Vercel :
// les fichiers qui commencent par « _ » ne sont pas publies comme adresses).
// - Envoi d'une notification Web Push (chiffrement RFC 8291 + signature VAPID
//   RFC 8292) avec le module crypto de Node : aucune dependance a installer.
// - Programmation / annulation d'un rappel differe chez Upstash QStash.
// - Verification de la signature des appels de QStash.
// Aucune donnee d'entrainement ne passe ici : seulement l'adresse de
// notification du telephone et le texte a afficher.
// ============================================================
const crypto = require('crypto');

function b64u(buf) { return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
function deB64u(s) { return Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64'); }

// Services de notification reconnus (Apple, Google, Mozilla, Microsoft). Toute autre adresse est refusee.
const HOTES_PUSH = ['push.apple.com', 'fcm.googleapis.com', 'android.googleapis.com', 'push.services.mozilla.com', 'notify.windows.com'];
function abonnementValide(a) {
  if (!a || typeof a !== 'object' || typeof a.endpoint !== 'string' || a.endpoint.length > 1000) return false;
  if (!a.keys || typeof a.keys.p256dh !== 'string' || typeof a.keys.auth !== 'string') return false;
  let u; try { u = new URL(a.endpoint); } catch (e) { return false; }
  if (u.protocol !== 'https:') return false;
  if (!HOTES_PUSH.some(h => u.hostname === h || u.hostname.endsWith('.' + h))) return false;
  try { return deB64u(a.keys.p256dh).length === 65 && deB64u(a.keys.auth).length === 16; } catch (e) { return false; }
}

// Chiffrement du message (aes128gcm, un seul bloc).
function chiffrer(texte, p256dh, auth, test) {
  const uaPublic = deB64u(p256dh), secret = deB64u(auth);
  const ecdh = crypto.createECDH('prime256v1');
  if (test && test.clePrivee) ecdh.setPrivateKey(test.clePrivee); else ecdh.generateKeys();
  const asPublic = ecdh.getPublicKey();
  const partage = ecdh.computeSecret(uaPublic);
  const sel = test && test.sel ? test.sel : crypto.randomBytes(16);
  const info = Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic]);
  const ikm = Buffer.from(crypto.hkdfSync('sha256', partage, secret, info, 32));
  const cek = Buffer.from(crypto.hkdfSync('sha256', ikm, sel, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(crypto.hkdfSync('sha256', ikm, sel, Buffer.from('Content-Encoding: nonce\0'), 12));
  const c = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const chiffre = Buffer.concat([c.update(Buffer.concat([Buffer.from(texte, 'utf8'), Buffer.from([2])])), c.final(), c.getAuthTag()]);
  const rs = Buffer.alloc(4); rs.writeUInt32BE(4096, 0);
  return Buffer.concat([sel, rs, Buffer.from([asPublic.length]), asPublic, chiffre]);
}

// Jeton VAPID (prouve au service de notification que le message vient bien de Tatanka).
function jetonVapid(endpoint, clePublique, clePrivee, sujet) {
  const pub = deB64u(clePublique);
  const cle = crypto.createPrivateKey({ key: { kty: 'EC', crv: 'P-256', d: b64u(deB64u(clePrivee)), x: b64u(pub.subarray(1, 33)), y: b64u(pub.subarray(33, 65)) }, format: 'jwk' });
  const entete = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const corps = b64u(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: sujet }));
  const sig = crypto.sign('sha256', Buffer.from(entete + '.' + corps), { key: cle, dsaEncoding: 'ieee-p1363' });
  return entete + '.' + corps + '.' + b64u(sig);
}

async function envoyerNotification(abonnement, message, env) {
  const corps = chiffrer(JSON.stringify(message), abonnement.keys.p256dh, abonnement.keys.auth);
  const r = await fetch(abonnement.endpoint, {
    method: 'POST',
    headers: {
      'Authorization': 'vapid t=' + jetonVapid(abonnement.endpoint, env.VAPID_PUBLIC_KEY, env.VAPID_PRIVATE_KEY, env.VAPID_SUBJECT || 'https://tatankatraining.vercel.app') + ', k=' + env.VAPID_PUBLIC_KEY,
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      'TTL': '120',          // inutile de livrer une fin de repos avec plus de 2 min de retard
      'Urgency': 'high'
    },
    body: corps
  });
  return r.status;
}

// ---- QStash ----
function baseQstash(env) { return (env.QSTASH_URL || 'https://qstash.upstash.io').replace(/\/+$/, ''); }

async function programmerRappel(destination, corpsTexte, delaiSec, env) {
  const r = await fetch(baseQstash(env) + '/v2/publish/' + destination, {
    method: 'POST',
    headers: { 'Authorization': 'Bearer ' + env.QSTASH_TOKEN, 'Content-Type': 'text/plain', 'Upstash-Delay': delaiSec + 's', 'Upstash-Retries': '0' },
    body: corpsTexte
  });
  const t = await r.text();
  if (!r.ok) { const e = new Error('qstash ' + r.status); e.statut = r.status; e.detail = t.slice(0, 200); throw e; }
  return JSON.parse(t).messageId;
}

async function annulerRappel(id, env) {
  const r = await fetch(baseQstash(env) + '/v2/messages/' + encodeURIComponent(id), { method: 'DELETE', headers: { 'Authorization': 'Bearer ' + env.QSTASH_TOKEN } });
  return r.status;
}

// Signature QStash : jeton HS256 (cle actuelle, puis cle suivante), emetteur « Upstash »,
// adresse appelee identique, empreinte SHA-256 du corps identique, encore valable.
function verifierAvecCle(jeton, cle, destination, corpsTexte, maintenant) {
  if (!cle) return false;
  const p = String(jeton || '').split('.');
  if (p.length !== 3) return false;
  const attendu = crypto.createHmac('sha256', cle).update(p[0] + '.' + p[1]).digest();
  const recu = deB64u(p[2]);
  if (recu.length !== attendu.length || !crypto.timingSafeEqual(recu, attendu)) return false;
  let entete, c;
  try { entete = JSON.parse(deB64u(p[0]).toString()); c = JSON.parse(deB64u(p[1]).toString()); } catch (e) { return false; }
  if (entete.alg !== 'HS256') return false;
  const t = Math.floor((maintenant || Date.now()) / 1000);
  if (c.iss !== 'Upstash' || c.sub !== destination) return false;
  if (typeof c.exp !== 'number' || c.exp < t - 5) return false;
  if (typeof c.nbf === 'number' && c.nbf > t + 5) return false;
  const empreinte = b64u(crypto.createHash('sha256').update(corpsTexte, 'utf8').digest());
  return typeof c.body === 'string' && c.body.replace(/=+$/, '') === empreinte;
}
function signatureQstashValide(jeton, destination, corpsTexte, env, maintenant) {
  return verifierAvecCle(jeton, env.QSTASH_CURRENT_SIGNING_KEY, destination, corpsTexte, maintenant) ||
         verifierAvecCle(jeton, env.QSTASH_NEXT_SIGNING_KEY, destination, corpsTexte, maintenant);
}

// Adresse publique de cette fonction (meme hote que l'appel recu).
function adresse(req, chemin) { return 'https://' + String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim() + chemin; }

function lireCorps(req) {
  return new Promise((ok, ko) => {
    let d = '';
    req.on('data', x => { d += x; if (d.length > 20000) ko(new Error('trop gros')); });
    req.on('end', () => ok(d));
    req.on('error', ko);
  });
}

module.exports = { b64u, deB64u, abonnementValide, chiffrer, jetonVapid, envoyerNotification, programmerRappel, annulerRappel, signatureQstashValide, adresse, lireCorps };
