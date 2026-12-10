// Sert une photo jointe à une demande de devis (clé = jeton de la demande / numéro)
import { getStore } from '@netlify/blobs';

export default async (req) => {
  const k = new URL(req.url).searchParams.get('k') || '';
  if (!/^[A-Za-z0-9_-]{20,40}\/\d$/.test(k)) return new Response('Lien invalide', { status: 400 });
  const r = await getStore('photos').getWithMetadata(k, { type: 'arrayBuffer' });
  if (!r) return new Response('Photo introuvable', { status: 404 });
  return new Response(r.data, { headers: { 'Content-Type': (r.metadata && r.metadata.type) || 'image/jpeg', 'Cache-Control': 'private, max-age=86400' } });
};

export const config = { path: '/api/photo' };
