// ============================================================
// NOTIFICATION DE FIN DE REPOS : appele par QStash a la fin du delai.
// Verifie que l'appel vient bien de QStash (signature), puis envoie la
// notification au telephone. Repond toujours 200 a QStash une fois la
// signature verifiee : une fin de repos renvoyee en retard ne sert a rien.
// ============================================================
const W = require('./_webpush.js');

async function handler(req, res) {
  const env = process.env;
  if (req.method !== 'POST') return res.status(405).end();
  let corps = '';
  try { corps = await W.lireCorps(req); } catch (e) { corps = ''; }
  if (!corps && typeof req.body === 'string') corps = req.body;

  if (!W.signatureQstashValide(req.headers['upstash-signature'], W.adresse(req, '/api/repos-envoyer'), corps, env)) {
    return res.status(401).json({ erreur: 'signature' });
  }
  let m;
  try { m = JSON.parse(corps); } catch (e) { return res.status(200).json({ ok: false }); }
  if (!m || !W.abonnementValide(m.abonnement)) return res.status(200).json({ ok: false });
  try {
    const statut = await W.envoyerNotification(m.abonnement, { titre: m.titre, texte: m.texte }, env);
    // 404 / 410 : le telephone a retire l'autorisation ; rien a faire de plus (rien n'est stocke).
    return res.status(200).json({ ok: statut >= 200 && statut < 300, statut });
  } catch (e) {
    console.warn('[repos-envoyer]', e.message);
    return res.status(200).json({ ok: false });
  }
}

module.exports = handler;
