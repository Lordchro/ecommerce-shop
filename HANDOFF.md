# HANDOFF — TechShop

## 1) Objectif actuel
Boutique e-commerce TechShop (Express + PostgreSQL) — variantes produit + galerie d'images implémentées. `README.md` portfolio rédigé. TERMINÉ (hors test live — PostgreSQL absent de la machine).

## 2) Ce qui vient d'être fait + fichiers modifiés
- **`public/css/shop.css`** (2026-12-13, 2e correctif) : débordement horizontal + décalage vertical dans les cartes Bento (ex. carte « Audio ») sur mobile — la vignette de droite (« Enceinte Bluetooth Max ») sortait du cadre blanc. Cause : `.bento-subgrid` en `1fr 1fr` (min-width: auto par défaut sur les items de grille) + `.bento-tile-label` en `white-space: nowrap` → le libellé imposait sa largeur min-content à la colonne droite (débordement) et sa vignette carrée devenait plus haute (décalage). Correctif : `grid-template-columns: repeat(2, minmax(0, 1fr))`, `min-width: 0` + `align-items: stretch` sur `.bento-tile`, `min-width: 0` + `overflow-wrap: break-word` sur `.bento-tile-label` (l'ellipsis s'applique désormais). Rendu desktop inchangé.
- **`public/css/shop.css`** (2026-12-13) : correction du bug d'affichage mobile (< 768px) — grand espace vide (~230-260px) entre la barre catégories/tri du header et la première carte produit sur la page catalogue. Cause : double compensation du header fixe — `body { padding-top: var(--header-height) }` (base.css, = 232px sur mobile via `body:has(.header-categories)` dans layout.css) s'ajoutait à `.home-bento { margin-top: var(--header-height) }` et à `.home-bento[hidden] ~ .catalogue { padding-top: calc(var(--header-height) + 24px) }`. Correctif : nouveau bloc `@media (max-width: 767px)` en fin de section Bento qui remet `.home-bento { margin-top: 0 }` et les deux `padding-top` du catalogue à 16px. Desktop inchangé (les règles desktop sont conservées telles quelles).
- Historique précédent : **`README.md`** (créé) : analyse complète du code (`package.json`, `server.js` 1593 lignes / ~30 routes API, `db.js`, `services/mailer.js`, `.env.example`, frontend `public/`). Contenu : en-tête + badges Shields.io, aperçu/démo (placeholder — aucune URL de déploiement détectée dans le repo), fonctionnalités (catalogue/recherche/filtres/tri, panier localStorage, tunnel de commande, auth par code e-mail, admin hiérarchisé RBAC, suivi commandes + n° de suivi auto, tickets support, e-mail Resend non bloquant), schéma ASCII + tableau stack, table des endpoints API, installation locale (npm + Docker), tableau des 10 variables d'environnement (sans secrets), structure du projet, tests, auteur (lordchro.github.io / GitHub Lordchro). Vérifié : aucune donnée sensible, structure des titres validée.
- Historique précédent : variantes produit (`variants`/`images` JSONB dans `db.js`, sanitizers + routes dans `server.js`, formulaires admin, fiche produit client).

## 3) Commandes / tests qui fonctionnent
- `node tests/auth-nav.test.js` → OK (relancé).
- `node server.js` nécessite une `DATABASE_URL` PostgreSQL reachable (installer PostgreSQL ou Docker, ou base distante type Neon/Render).

## 4) Prochaine étape exacte
Renseigner dans `README.md` : (a) l'URL de la démo en ligne une fois déployée, (b) ajouter une capture d'écran `docs/preview.png`. Puis, pour le test live : `docker run -d -p 5432:5432 -e POSTGRES_PASSWORD=... -e POSTGRES_DB=techshop postgres:16` → `node server.js` → vérifier variantes/galerie côté admin et client.

## Dernière demande
Analyser tout le code source et rédiger un `README.md` complet orienté portfolio/recruteurs.