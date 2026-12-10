// Renvoie un devis (données publiques) pour la page d'acceptation /devis/?t=…
import { fsGet, publique, json } from '../lib/devis.mjs';

export default async (req) => {
  const t = new URL(req.url).searchParams.get('t') || '';
  if (!/^[A-Za-z0-9_-]{20,40}$/.test(t)) return json({ error: 'Lien invalide' }, 400);
  let d;
  try { d = await fsGet('dbc_demandes/' + t); } catch (e) { console.error(e); return json({ error: 'Service indisponible, réessayez dans un instant.' }, 502); }
  if (!d || d.status === 'archive') return json({ error: "Ce devis n'existe pas ou n'est plus disponible." }, 404);
  return json(publique(d));
};

export const config = { path: '/api/devis-get' };
