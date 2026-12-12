// ============================================================
// NOTIFICATION DE FIN DE REPOS : appele par l'appli.
//  GET  ?cle=1                       -> cle publique de notification (pour l'abonnement du telephone)
//  POST {action:"programmer", abonnement, delai, titre, texte} -> { id } (rappel differe chez QStash)
//  POST {action:"annuler", id}       -> rappel annule (repos passe, nouvelle serie, fin de seance)
// Rien n'est stocke : l'adresse de notification voyage dans le rappel lui-meme.
// ============================================================
const W = require('./_webpush.js');

function pret(env) { return !!(env.QSTASH_TOKEN && env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY && env.QSTASH_CURRENT_SIGNING_KEY); }
function texteCourt(s, max) { return typeof s === 'string' ? s.replace(/[\u0000-\u001f]/g, ' ').slice(0, max) : ''; }

async function handler(req, res) {
  const env = process.env;
  res.setHeader('Cache-Control', 'no-store');
  if (!pret(env)) return res.status(503).json({ erreur: 'notifications non configurees' });

  if (req.method === 'GET') return res.status(200).json({ cle: env.VAPID_PUBLIC_KEY });
  if (req.method !== 'POST') return res.status(405).json({ erreur: 'methode' });

  // Appels venant d'une autre page que l'appli : refuses.
  const origine = req.headers.origin;
  if (origine && origine !== W.adresse(req, '')) return res.status(403).json({ erreur: 'origine' });

  let d = req.body;
  if (typeof d === 'string') { try { d = JSON.parse(d); } catch (e) { d = null; } }
  if (!d || typeof d !== 'object') return res.status(400).json({ erreur: 'corps' });

  try {
    if (d.action === 'annuler') {
      if (typeof d.id !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(d.id)) return res.status(400).json({ erreur: 'id' });
      const s = await W.annulerRappel(d.id, env);
      return res.status(200).json({ ok: s < 300 || s === 404 });
    }
    if (d.action === 'programmer') {
      const delai = Math.round(Number(d.delai));
      if (!(delai >= 5 && delai <= 600)) return res.status(400).json({ erreur: 'delai' });
      if (!W.abonnementValide(d.abonnement)) return res.status(400).json({ erreur: 'abonnement' });
      const message = {
        abonnement: { endpoint: d.abonnement.endpoint, keys: { p256dh: d.abonnement.keys.p256dh, auth: d.abonnement.keys.auth } },
        titre: texteCourt(d.titre, 60) || 'Repos terminé',
        texte: texteCourt(d.texte, 140)
      };
      const id = await W.programmerRappel(W.adresse(req, '/api/repos-envoyer'), JSON.stringify(message), delai, env);
      return res.status(200).json({ id });
    }
    return res.status(400).json({ erreur: 'action' });
  } catch (e) {
    // 429 = limite gratuite du jour atteinte : l'appli continue sans notification.
    console.warn('[repos-notif]', e.message, e.detail || '');
    return res.status(e.statut === 429 ? 429 : 502).json({ erreur: 'rappel indisponible' });
  }
}

module.exports = handler;
