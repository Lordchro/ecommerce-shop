# HANDOFF — TechShop

## 1) Objectif actuel
Préparation mise en ligne — pages légales + configuration d'hébergement : TERMINÉ.

## 2) Ce qui vient d'être fait + fichiers modifiés
- **Pages légales créées** (même header/footer/CSS `info.css` que `retours.html`) : `public/mentions-legales.html` (éditeur, hébergeur, contact, PI avec champs `[À COMPLÉTER]`), `public/cgv.html` (7 articles : prix, commande, paiement, livraison, rétractation 14/30 j, garanties, litiges), `public/confidentialite.html` (RGPD : données, cookies/localStorage, conservation, droits).
- **Footers mis à jour** : `index.html`, `livraison.html`, `paiement-securise.html`, `retours.html`, `reviews.html`, `support.html` → liens Mentions légales / CGV / Confidentialité ajoutés.
- **`server.js`** : middleware d'en-têtes de sécurité (nosniff, X-Frame-Options, Referrer-Policy, Permissions-Policy, HSTS si production) ; `PORT = process.env.PORT || 3000` déjà présent.
- **`package.json`** : ajout `"engines": { "node": ">=18.0.0" }` (script `start` déjà présent).
- **Fichiers hébergement créés** : `ecosystem.config.js` (PM2), `Dockerfile` (node:18-alpine, USER node, volume `data/` conseillé), `.dockerignore`.

## 3) Commandes / tests qui fonctionnent
- `node --check server.js` + `node --check ecosystem.config.js` : OK ; `package.json` JSON valide.
- Aucun chemin absolu `C:\...` codé en dur dans le projet.
- Serveur démarré : `/mentions-legales.html`, `/cgv.html`, `/confidentialite.html`, `/index.html` → **200 OK** avec `X-Content-Type-Options: nosniff`.
- Balises HTML équilibrées sur les 3 nouvelles pages (section/ul/main/footer).

## 4) Prochaine étape exacte
Remplir les champs `[À COMPLÉTER]` de `public/mentions-legales.html` (identité, SIRET, hébergeur, e-mail), puis déployer (Render/Railway : `npm start` ; VPS : `pm2 start ecosystem.config.js` ; conteneur : `docker build -t techshop .`).

## Dernière demande
Ajouter les pages légales (mentions, CGV, confidentialité/RGPD), les liens footer et la configuration d'hébergement (PORT, engines, PM2, Docker, en-têtes de sécurité) sans changer le design.