// Reçoit une demande de devis du site, calcule le prix, l'enregistre dans
// Firestore (collection « demandes », lue par l'appli DB Cleaner) et envoie
// le devis au client par mail, avec un lien pour l'accepter.
import { getStore } from '@netlify/blobs';
import { getReglages, calculer, fsSet, token, numero, mailDevis, envoyer, json, COMMUNES, FREQ_LABELS } from '../lib/devis.mjs';

const MAX_PHOTOS = 6, MAX_PHOTO = 1_600_000; // ~1,2 Mo d'image par photo (en base64)
const okEmail = e => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e);
const txt = (v, n = 200) => String(v ?? '').trim().slice(0, n);

export default async (req, context) => {
  if (req.method !== 'POST') return json({ error: 'Méthode non autorisée' }, 405);
  let b;
  try { b = await req.json(); } catch { return json({ error: 'Demande illisible' }, 400); }
  if (b.site) return json({ ok: true }); // pot de miel anti-robots

  const nom = txt(b.nom, 80), email = txt(b.email, 120).toLowerCase(), tel = txt(b.tel, 30);
  if (!nom) return json({ error: 'Indiquez votre nom.' }, 400);
  if (!okEmail(email)) return json({ error: 'Indiquez un email valide pour recevoir le devis.' }, 400);
  const lignes = (Array.isArray(b.lignes) ? b.lignes : []).slice(0, 30).map(l => ({
    type: txt(l.type, 20), qty: Math.min(200, Math.max(0, parseInt(l.qty) || 0)), deuxFaces: l.deuxFaces !== false, haut: !!l.haut
  })).filter(l => l.qty > 0);
  if (!lignes.length) return json({ error: 'Ajoutez au moins une vitre.' }, 400);

  // Limite : 5 demandes par heure et par adresse IP
  const ip = context.ip || req.headers.get('x-nf-client-connection-ip') || 'inconnue';
  try {
    const rl = getStore('limites');
    const cle = 'ip-' + ip.replace(/[^a-zA-Z0-9]/g, '_');
    const now = Date.now();
    const liste = ((await rl.get(cle, { type: 'json' })) || []).filter(t => now - t < 3600_000);
    if (liste.length >= 5) return json({ error: 'Trop de demandes. Réessayez dans une heure ou écrivez-nous par mail.' }, 429);
    liste.push(now); await rl.setJSON(cle, liste);
  } catch (e) { console.error('Limite', e.message); }

  const commune = txt(b.commune, 60);
  const km = commune in COMMUNES ? COMMUNES[commune] : null;
  const frequence = b.frequence in FREQ_LABELS ? b.frequence : 'ponctuel';
  const formule = ['exterieur', 'essentielle', 'integrale'].includes(b.formule) ? b.formule : '';
  const demande = { lignes, cadre: !!b.cadre, encombre: !!b.encombre, frequence, km };

  const { tarif, ent, tva } = await getReglages();
  const calc = calculer(demande, tarif, tva);
  if (!calc) return json({ error: 'Ajoutez au moins une vitre.' }, 400);

  const id = token();
  const now = new Date();
  const d = {
    id, num: numero(), createdAt: now.toISOString(), validite: new Date(now.getTime() + 30 * 864e5).toISOString(),
    status: 'envoye', source: 'site',
    nom, email, tel, type: txt(b.type, 30) || 'Particulier', adresse: txt(b.adresse, 160), commune: commune === 'Autre' ? txt(b.autreCommune, 60) : commune,
    horsZone: km === null, frequence, formule, cadre: demande.cadre, encombre: demande.encombre, message: txt(b.message, 1500),
    lignes, calc, ip,
    ent: { nomCommercial: ent.nomCommercial, nomEI: ent.nomEI, siret: ent.siret, adresse: ent.adresse, tel: ent.tel, email: ent.email, mentionTVA: ent.mentionTVA, paiements: ent.paiements, numTVA: ent.numTVA || '' },
    photos: []
  };

  // Photos : stockées chez Netlify, affichées dans l'appli via /.netlify/functions/photo
  const photos = (Array.isArray(b.photos) ? b.photos : []).slice(0, MAX_PHOTOS);
  if (photos.length) {
    const store = getStore('photos');
    for (let i = 0; i < photos.length; i++) {
      const m = /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/.exec(String(photos[i]));
      if (!m || m[2].length > MAX_PHOTO) continue;
      const key = `${id}/${i}`;
      try { await store.set(key, Buffer.from(m[2], 'base64'), { metadata: { type: m[1] } }); d.photos.push(key); }
      catch (e) { console.error('Photo', e.message); }
    }
  }

  try { await fsSet('dbc_demandes/' + id, d); }
  catch (e) { console.error(e); return json({ error: "L'enregistrement a échoué. Écrivez-nous à " + ent.email + '.' }, 500); }

  let mailOk = true;
  try {
    const m = mailDevis(d);
    await envoyer({ to: email, bcc: process.env.OWNER_EMAIL || process.env.GMAIL_USER, replyTo: ent.email, subject: `Votre devis DB Cleaner ${d.num}`, html: m.html, text: m.text });
  } catch (e) {
    mailOk = false; console.error('Mail', e.message);
    await fsSet('dbc_demandes/' + id, { status: 'erreur_mail', erreur: String(e.message).slice(0, 300) }).catch(() => {});
  }
  return json({ ok: true, mailOk });
};

export const config = { path: '/api/devis' };
