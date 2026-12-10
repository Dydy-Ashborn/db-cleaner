// Outils partagés par les fonctions de devis : tarifs, calcul, Firestore, mails.
// Les tarifs viennent de l'appli DB Cleaner (Firestore dbc_settings/config), pour
// que le devis automatique donne le même prix que le calculateur.
import crypto from 'node:crypto';
import nodemailer from 'nodemailer';

export const PROJECT = process.env.FIREBASE_PROJECT || 'nettio-d70db';
export const API_KEY = process.env.FIREBASE_API_KEY || 'AIzaSyDeudIcTvD-Tp-YJbi2EBn8vFihv38Ar6E';
const FS = `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents`;

// Mêmes types et temps (minutes par face) que l'appli
export const VITRES = [
  { id: 'petiteFen', label: 'Petite fenêtre', hint: 'WC, cave, lucarne', temps: 1 },
  { id: 'fenetre', label: 'Fenêtre simple', hint: '1 vantail', temps: 2 },
  { id: 'double', label: 'Double fenêtre', hint: '2 vantaux', temps: 4 },
  { id: 'grandeFen', label: 'Grande fenêtre', hint: 'plus de 1,5 m²', temps: 4 },
  { id: 'porte', label: 'Porte vitrée', hint: "porte d'entrée, boutique", temps: 3 },
  { id: 'porteFen', label: 'Porte-fenêtre', hint: '', temps: 3 },
  { id: 'baie', label: 'Baie vitrée', hint: 'par vantail', temps: 5 },
  { id: 'vitrine', label: 'Vitrine', hint: 'panneau de 2 à 4 m²', temps: 5 },
  { id: 'grandeVit', label: 'Grande vitrine', hint: 'plus de 4 m²', temps: 8 },
  { id: 'miroir', label: 'Miroir', hint: '', temps: 2 },
  { id: 'douche', label: 'Paroi de douche', hint: '', temps: 4 }
];
const VITRE = Object.fromEntries(VITRES.map(v => [v.id, v]));
const TEMPS_DEFAUT = Object.fromEntries(VITRES.map(v => [v.id, v.temps]));
export const TARIF_DEFAUT = { taux: 38, minimum: 25, majHaut: 30, minEncombre: 2, majCadre: 50, remiseRec: 0, arrondi: 5, prixLitre: 2.05, conso: 8, margeRoute: 50, kmGratuit: 0, trajetPct: 50, vitesse: 50, temps: TEMPS_DEFAUT };
export const ENT_DEFAUT = { nomCommercial: 'DB Cleaner', nomEI: 'Dylan Braz', siret: '102 527 264 00018', adresse: '74700 Sallanches', tel: '', email: 'dbartisandigital@gmail.com', mentionTVA: 'TVA non applicable, art. 293 B du CGI', paiements: 'Liquide · Virement · Carte bancaire', tvaMode: 'auto', tauxTVA: 20, numTVA: '' };

// Distance aller depuis Sallanches (km par la route, arrondi)
export const COMMUNES = {
  'Sallanches': 3, 'Domancy': 4, 'Passy': 6, 'Cordon': 6, 'Combloux': 8, 'Le Fayet': 8,
  'Saint-Gervais-les-Bains': 10, 'Magland': 9, 'Megève': 13, 'Cluses': 16, 'Les Houches': 22, 'Chamonix-Mont-Blanc': 30
};
export const FORMULES = { exterieur: 'Extérieur', essentielle: 'Essentielle', integrale: 'Intégrale' };
export const FREQ_LABELS = { ponctuel: 'Une fois', hebdo: 'Toutes les semaines', '2sem': 'Toutes les 2 semaines', mensuel: 'Tous les mois', trimestriel: 'Tous les 3 mois' };

// ---------- Firestore (API REST) ----------
const toFs = v => {
  if (v === null || v === undefined) return { nullValue: null };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(toFs) } };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (typeof v === 'object') return { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, toFs(x)])) } };
  return { stringValue: String(v) };
};
const fromFs = v => {
  if (!v) return null;
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('nullValue' in v) return null;
  if ('timestampValue' in v) return v.timestampValue;
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(fromFs);
  if ('mapValue' in v) return Object.fromEntries(Object.entries(v.mapValue.fields || {}).map(([k, x]) => [k, fromFs(x)]));
  return null;
};
export async function fsGet(path) {
  const r = await fetch(`${FS}/${path}?key=${API_KEY}`);
  if (r.status === 404) return null;
  if (!r.ok) throw new Error('Firestore GET ' + r.status + ' ' + (await r.text()).slice(0, 200));
  const j = await r.json();
  return fromFs({ mapValue: { fields: j.fields || {} } });
}
// Écrit les champs donnés (les autres champs du document sont gardés)
export async function fsSet(path, data) {
  const mask = Object.keys(data).map(k => 'updateMask.fieldPaths=' + encodeURIComponent('`' + k + '`')).join('&');
  const r = await fetch(`${FS}/${path}?key=${API_KEY}&${mask}`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields: toFs(data).mapValue.fields })
  });
  if (!r.ok) throw new Error('Firestore PATCH ' + r.status + ' ' + (await r.text()).slice(0, 200));
}

export async function getReglages() {
  let s = null;
  try { s = await fsGet('dbc_settings/config'); } catch (e) { console.error('Réglages', e.message); }
  const t = (s && s.tarif) || {};
  const tarif = { ...TARIF_DEFAUT, ...t, temps: { ...TEMPS_DEFAUT, ...(t.temps || {}) } };
  const ent = { ...ENT_DEFAUT, ...((s && s.entreprise) || {}) };
  if (!ent.nomCommercial || ent.nomCommercial === 'Vitro') ent.nomCommercial = 'DB Cleaner';
  const tva = ent.tvaMode === 'oui' ? (ent.tauxTVA || 20) : ent.tvaMode === 'non' ? 0 : ((s && s.tvaTaux) || 0);
  return { tarif, ent, tva };
}

// ---------- Calcul : même logique que le calculateur de l'appli ----------
const ceilTo = (n, step) => Math.ceil(n / step - 1e-9) * step;
export function calculer(demande, T, tva) {
  const prixMin = min => min / 60 * T.taux;
  const lignes = [];
  let base = 0, temps = 0, nb = 0;
  for (const l of demande.lignes) {
    const v = VITRE[l.type]; if (!v || !(l.qty > 0)) continue;
    let t = (T.temps[l.type] || 0) * (l.deuxFaces ? 2 : 1);
    if (demande.cadre) t *= 1 + (T.majCadre || 0) / 100;
    if (l.haut) t *= 1 + (T.majHaut || 0) / 100;
    if (demande.encombre) t += T.minEncombre || 0;
    const pu = prixMin(t), sub = l.qty * pu;
    const opts = [l.deuxFaces ? 'intérieur et extérieur' : '1 face'];
    if (l.haut) opts.push('en hauteur');
    if (demande.cadre) opts.push('encadrements compris');
    lignes.push({ type: l.type, label: v.label, opts: opts.join(', '), qty: l.qty, pu, sub, deuxFaces: !!l.deuxFaces, haut: !!l.haut });
    base += sub; temps += l.qty * t; nb += l.qty;
  }
  if (!nb) return null;
  const rec = demande.frequence && demande.frequence !== 'ponctuel';
  const remise = rec && T.remiseRec ? base * T.remiseRec / 100 : 0;
  const km = demande.km;
  let route = 0, routeMin = 0;
  if (km && km > (T.kmGratuit || 0)) {
    const essence = km * 2 * T.conso / 100 * T.prixLitre;
    routeMin = km * 2 / (T.vitesse || 50) * 60;
    route = Math.ceil(essence * (1 + T.margeRoute / 100) + routeMin / 60 * T.taux * (T.trajetPct || 0) / 100 - 1e-9);
  }
  const avant = base - remise + route;
  const ht = ceilTo(Math.max(avant, T.minimum), Math.max(1, Math.round(T.arrondi || 5)));
  const extra = [];
  if (remise) extra.push({ label: 'Remise passage régulier (−' + T.remiseRec + ' %)', sub: -remise });
  if (route) extra.push({ label: 'Déplacement (' + km * 2 + ' km aller-retour)', sub: route });
  if (avant < T.minimum) extra.push({ label: 'Minimum par passage', sub: T.minimum - avant });
  const ajust = ht - Math.max(avant, T.minimum);
  if (ajust > 0.004) extra.push({ label: 'Arrondi au ' + Math.max(1, Math.round(T.arrondi || 5)) + ' €', sub: ajust });
  const montantTVA = tva ? Math.round(ht * tva) / 100 : 0;
  return { lignes, extra, nb, ht, tva, montantTVA, ttc: Math.round((ht + montantTVA) * 100) / 100, temps: Math.round(temps + routeMin), route, km };
}

// ---------- Divers ----------
export const token = () => crypto.randomBytes(18).toString('base64url');
export const numero = () => {
  const d = new Date();
  return 'DEV-' + d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0') + '-' + crypto.randomBytes(2).toString('hex').toUpperCase();
};
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const eur = n => (Math.round(n * 100) / 100).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';
export const frDate = iso => new Date(iso).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Europe/Paris' });
export const siteUrl = () => (process.env.URL || 'https://db-cleaner.netlify.app').replace(/\/$/, '');
export const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });

// Données publiques d'une demande (sans IP ni infos internes)
export function publique(d) {
  return {
    num: d.num, createdAt: d.createdAt, validite: d.validite, status: d.status, acceptedAt: d.acceptedAt || null, acceptNom: d.acceptNom || null,
    client: { nom: d.nom, type: d.type, adresse: d.adresse, commune: d.commune, email: d.email, tel: d.tel },
    frequence: d.frequence, freqLabel: FREQ_LABELS[d.frequence] || '', formule: FORMULES[d.formule] || '', cadre: d.cadre, encombre: d.encombre,
    calc: d.calc, ent: d.ent, nbPhotos: (d.photos || []).length
  };
}

// ---------- Mails ----------
let transport = null;
export function mailer() {
  if (!transport) {
    if (!process.env.GMAIL_USER || !process.env.GMAIL_APP_PASSWORD) throw new Error('GMAIL_USER / GMAIL_APP_PASSWORD manquants');
    transport = nodemailer.createTransport({ service: 'gmail', auth: { user: process.env.GMAIL_USER, pass: process.env.GMAIL_APP_PASSWORD.replace(/\s/g, '') } });
  }
  return transport;
}
export async function envoyer({ to, subject, html, text, replyTo, bcc }) {
  const from = `"DB Cleaner" <${process.env.GMAIL_USER}>`;
  return mailer().sendMail({ from, to, bcc, replyTo, subject, html, text });
}

// Gabarit commun des mails (tableaux + styles en ligne pour Gmail, Outlook, Apple Mail)
const NAVY = '#0d2040', ACC = '#1a9fd4', SOFT = '#eef3f7', MUT = '#4f6178', LINE = '#d9e3ec';
export function cadreMail(contenu, ent) {
  const site = siteUrl();
  return `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light only"><meta name="supported-color-schemes" content="light"><title>DB Cleaner</title>
<style>@media (max-width:480px){.px{padding-left:22px!important;padding-right:22px!important}.h1{font-size:25px!important}.prix{font-size:40px!important}}</style></head>
<body style="margin:0;padding:0;background:${SOFT};font-family:Archivo,Helvetica,Arial,sans-serif;color:${NAVY};-webkit-text-size-adjust:100%">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${SOFT}"><tr><td align="center" style="padding:20px 10px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:22px;overflow:hidden">
<tr><td align="center" style="background:${NAVY};padding:26px 20px 22px">
<img src="${site}/logo.jpg" width="190" alt="DB Cleaner, nettoyage de vitres" style="display:block;width:190px;max-width:70%;height:auto;border:0;border-radius:10px">
</td></tr>
<tr><td style="height:4px;line-height:4px;font-size:0;background:${ACC}">&nbsp;</td></tr>
<tr><td class="px" style="padding:32px 34px 30px">${contenu}</td></tr>
<tr><td align="center" class="px" style="background:#ffffff;border-top:1px solid ${LINE};color:${MUT};padding:20px 34px 26px;font-size:12px;line-height:1.7">
<strong style="color:${NAVY}">${esc(ent.nomCommercial)}</strong> · Nettoyage de vitres<br>
${esc(ent.nomEI)} (EI) · Siret ${esc(ent.siret)} · ${esc(ent.adresse)}<br>
<a href="${site}" style="color:${ACC};text-decoration:none">${site.replace(/^https?:\/\//, '')}</a></td></tr>
</table></td></tr></table></body></html>`;
}

// Comme les devis de l'appli : désignation et quantité, sans prix détaillés, puis le total
export function tableauDevis(d) {
  const c = d.calc;
  const th = `font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:${MUT};padding-bottom:6px;border-bottom:2px solid ${NAVY}`;
  const ligne = (label, sous, qte) => `<tr>
<td style="padding:11px 0;border-bottom:1px solid ${LINE};font-size:15px;line-height:1.4">${label}${sous ? `<br><span style="color:${MUT};font-size:13px">${sous}</span>` : ''}</td>
<td align="right" style="padding:11px 0;border-bottom:1px solid ${LINE};font-size:15px;color:${MUT};white-space:nowrap">${qte ?? ''}</td></tr>`;
  let rows = c.lignes.map(l => ligne(esc(l.label), esc(l.opts), l.qty)).join('');
  if (c.route) rows += ligne('Déplacement inclus', '', '');
  const tot = c.tva
    ? `<tr><td align="right" style="padding:12px 0 2px;font-size:14px;color:${MUT}">Total HT</td><td align="right" style="padding:12px 0 2px;font-size:14px;white-space:nowrap">${eur(c.ht)}</td></tr>
       <tr><td align="right" style="padding:2px 0;font-size:14px;color:${MUT}">TVA ${c.tva} %</td><td align="right" style="padding:2px 0;font-size:14px;white-space:nowrap">${eur(c.montantTVA)}</td></tr>`
    : '';
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse">
<tr><th align="left" style="${th}">Désignation</th><th align="right" style="${th}">Qté</th></tr>
${rows}${tot}
<tr><td colspan="2" style="padding-top:14px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${NAVY};border-radius:14px"><tr>
<td style="padding:16px 18px;color:#b9cbe0;font-size:13px;letter-spacing:.06em;text-transform:uppercase">${c.tva ? 'Total TTC' : 'Total'}${d.frequence && d.frequence !== 'ponctuel' ? ' par passage' : ''}</td>
<td align="right" style="padding:16px 18px;color:#ffffff;font-size:26px;font-weight:800;white-space:nowrap">${eur(c.ttc)}</td></tr></table></td></tr>
</table>`;
}

// « Liquide · Virement · Carte bancaire » → « Liquide, virement ou carte bancaire. »
const paiements = p => { const l = String(p || '').split(/\s*·\s*/).filter(Boolean).map((x, i) => i ? x.toLowerCase() : x); return (l.length > 1 ? l.slice(0, -1).join(', ') + ' ou ' + l[l.length - 1] : l[0] || '') + '.'; };

// Salutation : « Bonjour Claire », mais « Bonjour Monsieur Martin » si le nom commence par une civilité
export function salut(nom) {
  const m = String(nom || '').trim().split(/\s+/);
  if (!m[0]) return 'Bonjour';
  if (/^(m\.?|mr|monsieur|mme|madame|mlle|mademoiselle)$/i.test(m[0])) return 'Bonjour ' + esc(m.join(' '));
  return 'Bonjour ' + esc(m[0]);
}

// Mail léger : le détail est sur la page du devis
export function mailDevis(d) {
  const lien = `${siteUrl()}/devis/?t=${d.id}`;
  const c = d.calc;
  const nb = c.nb + ' vitre' + (c.nb > 1 ? 's' : '');
  const freq = d.frequence && d.frequence !== 'ponctuel' ? FREQ_LABELS[d.frequence] : 'Passage unique';
  const pill = t => `<span style="display:inline-block;margin:3px 3px;padding:6px 12px;border-radius:999px;background:rgba(255,255,255,.1);color:#dce7f3;font-size:13px;white-space:nowrap">${esc(t)}</span>`;
  const etape = (n, titre, txt) => `<tr><td width="40" valign="top" style="padding:0 0 14px"><div style="width:30px;height:30px;line-height:30px;border-radius:50%;background:${SOFT};color:${ACC};font-weight:800;font-size:14px;text-align:center">${n}</div></td>
<td valign="top" style="padding:3px 0 14px;font-size:15px;line-height:1.45"><strong>${titre}</strong><br><span style="color:${MUT};font-size:14px">${txt}</span></td></tr>`;
  const tel = d.ent.tel ? `<a href="tel:${esc(d.ent.tel.replace(/\s/g, ''))}" style="color:${ACC};font-weight:700;text-decoration:none">${esc(d.ent.tel)}</a>` : '';
  const contenu = `
<p style="margin:0 0 10px;font-size:12px;font-weight:700;color:${ACC};letter-spacing:.12em;text-transform:uppercase">Votre devis · ${esc(d.num)}</p>
<h1 class="h1" style="margin:0 0 12px;font-size:28px;line-height:1.15;color:${NAVY}">${salut(d.nom)}, votre devis est prêt</h1>
<p style="margin:0 0 24px;font-size:16px;line-height:1.6;color:${MUT}">Merci pour votre demande. Voici notre proposition pour le nettoyage de vos vitres.</p>

<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${NAVY};border-radius:18px"><tr><td align="center" style="padding:26px 18px 22px">
${FORMULES[d.formule] ? `<p style="margin:0 0 6px;font-size:12px;font-weight:700;letter-spacing:.12em;text-transform:uppercase;color:${ACC}">Formule ${FORMULES[d.formule]}</p>` : ''}
<p class="prix" style="margin:0;font-size:46px;line-height:1.1;font-weight:800;color:#ffffff;white-space:nowrap">${eur(c.ttc)}</p>
<p style="margin:4px 0 14px;font-size:13px;color:#9fb2c8">${c.tva ? 'TTC' : 'Total'}${d.frequence && d.frequence !== 'ponctuel' ? ' par passage' : ''}</p>
${pill(nb)}${d.commune ? pill(d.commune) : ''}${pill(freq)}
</td></tr></table>

<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:24px 0 8px"><tr><td align="center" style="background:${ACC};border-radius:999px">
<a href="${lien}" style="display:block;padding:17px 20px;color:#ffffff;font-size:17px;font-weight:700;text-decoration:none;text-align:center">Voir le détail et accepter&nbsp;→</a></td></tr></table>
<p style="margin:0 0 28px;text-align:center;font-size:13px;color:${MUT}">Valable jusqu'au ${frDate(d.validite)}</p>

<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid ${LINE};padding-top:22px">
<tr><td colspan="2" style="padding:22px 0 14px;font-size:12px;font-weight:700;letter-spacing:.12em;text-transform:uppercase;color:${MUT}">La suite</td></tr>
${etape(1, 'Vous acceptez en ligne', 'Un clic sur le bouton, c\'est signé.')}
${etape(2, 'On fixe une date ensemble', 'Je vous contacte pour l\'intervention.')}
${etape(3, 'Vous payez après le passage', esc(paiements(d.ent.paiements)))}
</table>

<p style="margin:12px 0 0;font-size:15px;line-height:1.6">Une question ? Répondez à ce mail${tel ? ' ou appelez le ' + tel : ''}.</p>
<p style="margin:16px 0 0;font-size:15px;line-height:1.5">À bientôt,<br><strong>${esc(d.ent.nomEI.split(' ')[0] || 'Dylan')}</strong> <span style="color:${MUT}">· DB Cleaner</span></p>`;
  const text = `Bonjour,\n\nVotre devis ${d.num} est prêt.\nPour le voir et l'accepter : ${lien}\n\nDB Cleaner`;
  return { html: cadreMail(contenu, d.ent), text, lien };
}

export function mailSimple(titre, corpsHtml, ent, cta) {
  const btn = cta ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:22px 0 4px"><tr><td style="background:${ACC};border-radius:999px"><a href="${cta.href}" style="display:inline-block;padding:14px 28px;color:#ffffff;font-size:16px;font-weight:700;text-decoration:none">${esc(cta.label)}</a></td></tr></table>` : '';
  return cadreMail(`<h1 style="margin:0 0 14px;font-size:24px;line-height:1.2;color:${NAVY}">${titre}</h1><div style="font-size:15px;line-height:1.6;color:${NAVY}">${corpsHtml}</div>${btn}`, ent);
}
