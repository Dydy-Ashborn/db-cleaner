// Le client accepte son devis : statut « accepte » dans Firestore, mail au
// client (confirmation) et à DB Cleaner (alerte).
import { fsGet, fsSet, publique, json, envoyer, mailSimple, tableauDevis, esc, eur, frDate } from '../lib/devis.mjs';

const CRM = process.env.CRM_URL || 'https://dydy-ashborn.github.io/Vitro/';

export default async (req, context) => {
  if (req.method !== 'POST') return json({ error: 'Méthode non autorisée' }, 405);
  let b; try { b = await req.json(); } catch { return json({ error: 'Demande illisible' }, 400); }
  const t = String(b.t || '');
  const nom = String(b.nom || '').trim().slice(0, 80);
  if (!/^[A-Za-z0-9_-]{20,40}$/.test(t)) return json({ error: 'Lien invalide' }, 400);
  if (!b.accord) return json({ error: 'Cochez la case « Bon pour accord ».' }, 400);
  if (nom.length < 2) return json({ error: 'Écrivez votre nom et prénom pour signer.' }, 400);

  let d;
  try { d = await fsGet('dbc_demandes/' + t); } catch (e) { console.error(e); return json({ error: 'Service indisponible, réessayez dans un instant.' }, 502); }
  if (!d || d.status === 'archive') return json({ error: "Ce devis n'existe pas ou n'est plus disponible." }, 404);
  if (d.status === 'accepte' || d.status === 'planifie') return json({ ok: true, deja: true, devis: publique(d) });
  if (new Date(d.validite) < new Date()) return json({ error: "Ce devis a expiré. Demandez-en un nouveau ou écrivez-nous, on vous le renvoie." }, 410);

  const acc = {
    status: 'accepte', acceptedAt: new Date().toISOString(), acceptNom: nom,
    acceptIp: context.ip || req.headers.get('x-nf-client-connection-ip') || '', acceptUA: (req.headers.get('user-agent') || '').slice(0, 200)
  };
  try { await fsSet('dbc_demandes/' + t, acc); } catch (e) { console.error(e); return json({ error: "L'enregistrement a échoué, réessayez." }, 500); }
  Object.assign(d, acc);

  const owner = process.env.OWNER_EMAIL || process.env.GMAIL_USER;
  const tel = d.tel ? `<a href="tel:${esc(d.tel.replace(/\s/g, ''))}">${esc(d.tel)}</a>` : 'non renseigné';
  const envois = [
    envoyer({
      to: owner, replyTo: d.email, subject: `✅ Devis accepté : ${d.nom} · ${eur(d.calc.ttc)}`,
      html: mailSimple(`Devis accepté par ${esc(d.nom)}`,
        `<p style="margin:0 0 12px">Signé « ${esc(nom)} » le ${frDate(d.acceptedAt)}. Intervention à planifier.</p>
         <p style="margin:0 0 16px">📞 ${tel}<br>✉️ <a href="mailto:${esc(d.email)}">${esc(d.email)}</a><br>📍 ${esc([d.adresse, d.commune].filter(Boolean).join(', ') || 'adresse non renseignée')}${d.photos && d.photos.length ? '<br>📷 ' + d.photos.length + ' photo(s) dans le CRM' : ''}</p>
         ${tableauDevis(d)}`, d.ent, { href: CRM, label: 'Ouvrir le CRM' }),
      text: `Devis accepté par ${d.nom} (${eur(d.calc.ttc)}). Tel : ${d.tel || '-'} · ${d.email}`
    }),
    envoyer({
      to: d.email, replyTo: d.ent.email, subject: `Devis ${d.num} accepté, merci !`,
      html: mailSimple(`Merci ${esc(d.nom.split(' ')[0])}, c'est noté !`,
        `<p style="margin:0 0 12px">Votre devis <strong>${esc(d.num)}</strong> (${eur(d.calc.ttc)} par passage) est bien accepté.</p>
         <p style="margin:0">Je vous contacte très vite pour convenir d'une date d'intervention.${d.ent.tel ? ' Vous pouvez aussi m\'appeler au ' + esc(d.ent.tel) + '.' : ''}</p>`, d.ent),
      text: `Votre devis ${d.num} est accepté. Je vous contacte vite pour fixer une date.`
    })
  ];
  const res = await Promise.allSettled(envois);
  res.forEach(r => r.status === 'rejected' && console.error('Mail', r.reason && r.reason.message));
  return json({ ok: true, devis: publique(d) });
};

export const config = { path: '/api/devis-accept' };
