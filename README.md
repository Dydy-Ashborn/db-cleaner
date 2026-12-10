# DB Cleaner — site vitrine

Site vitrine de DB Cleaner, nettoyage de vitres à Sallanches et dans le Pays du Mont-Blanc.

- Une seule page statique (`index.html`), sans dépendance à construire.
- Hébergé sur Netlify.
- Devis automatique : le formulaire envoie la demande à `/api/devis` (fonction Netlify) qui calcule le prix avec les tarifs de l'appli DB Cleaner (Firestore `dbc_settings/config`, projet nettio-d70db), enregistre la demande dans Firestore `dbc_demandes`, garde les photos dans Netlify Blobs et envoie le devis par mail (Gmail).
- Le client accepte sur `/devis/?t=…` (`/api/devis-get`, `/api/devis-accept`) ; l'appli DB Cleaner affiche tout dans l'onglet Demandes.
- Variables Netlify à définir : `GMAIL_USER` (adresse Gmail) et `GMAIL_APP_PASSWORD` (mot de passe d'application Google). Facultatif : `OWNER_EMAIL` (copie des devis et alertes).
- Contact : dbartisandigital@gmail.com
