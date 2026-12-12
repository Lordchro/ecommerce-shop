<div align="center">

# 🛒 TechShop — Boutique E-commerce Full-Stack

**Une boutique en ligne complète : catalogue, panier, tunnel de commande, back-office d'administration et e-mails transactionnels — le tout en Node.js / Express / PostgreSQL, sans framework frontend.**

![Node.js](https://img.shields.io/badge/Node.js-18%2B-339933?style=flat-square&logo=node.js&logoColor=white)
![Express](https://img.shields.io/badge/Express-4.x-000000?style=flat-square&logo=express&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-14%2B-336791?style=flat-square&logo=postgresql&logoColor=white)
![JavaScript](https://img.shields.io/badge/Frontend-Vanilla%20JS-F7DF1E?style=flat-square&logo=javascript&logoColor=black)
![Resend](https://img.shields.io/badge/Emails-Resend%20API-000000?style=flat-square)
![Docker](https://img.shields.io/badge/Deploy-Docker-2496ED?style=flat-square&logo=docker&logoColor=white)
![License](https://img.shields.io/badge/License-MIT-blue?style=flat-square)

</div>

---

## 📸 Aperçu & Démo

> **Démo en ligne** : _URL de déploiement à renseigner ici._
>
> ![Aperçu](./docs/preview.png)

---

## ✨ Fonctionnalités clés

### 🧑‍💻 Parcours client
- **Catalogue produits** avec fiches détaillées, soldes & réductions, avis clients et **variantes produit** (chaque couleur a son propre prix, stock, image) + galerie multi-angles.
- **Recherche en temps réel**, **filtrage par catégorie** (chips dynamiques) et **tri** (pertinence, prix croissant/décroissant, dernière mise à jour).
- **Panier persistant** en `localStorage` (survit aux rechargements et à la fermeture du navigateur).
- **Tunnel de commande complet** : adresse de livraison, moyen de paiement (Carte bancaire, Apple Pay, Google Pay, Klarna), page de confirmation avec récapitulatif.
- **Comptes clients** : authentification par **code envoyé par e-mail** (sans mot de passe), OAuth Google/Apple (mode simulé en dev, désactivé en production), espace personnel avec **historique de commandes** et suivi.

### 🛠️ Back-office / Administration
- **Comptes admin hiérarchisés** (`superadmin`, `admin`, `support`) avec **permissions granulaires** (`products`, `sales`, `support`).
- **Gestion des produits** : CRUD complet, variantes produit (couleurs / prix / stock / image) et galerie d'images, avec validation stricte côté serveur.
- **Suivi des commandes** : mise à jour du statut, **numéro de suivi généré automatiquement à l'expédition**, date de livraison estimée.
- **Support client** : tickets ouverts par les clients, réponses et notes internes côté admin.
- **Sessions admin persistées en base** (survivent aux redémarrages du serveur).

### 📧 Notifications & Automatisation
- **E-mail de confirmation de commande** en HTML, envoyé via l'**API HTTP Resend** (compatible hébergement type Render où le SMTP sortant est bloqué), avec récapitulatif des articles, adresse de livraison et moyen de paiement.
- Envoi **non bloquant** : une panne de messagerie ne bloque jamais une commande (simple journalisation serveur).
- **Initialisation automatique de la base** au démarrage : création des tables, migrations défensives idempotentes, seed du catalogue et compte admin par défaut (mot de passe généré aléatoirement si non configuré).

---

## 🏗️ Architecture & Stack Technique

```
┌─────────────────────────────────────────────────────────┐
│  FRONTEND — HTML / CSS / JavaScript pur (dossier public/)│
│  Catalogue · Panier (localStorage) · Checkout · Compte   │
│  Back-office admin · Pages support / légales             │
└────────────────────────┬────────────────────────────────┘
                         │ fetch() → API REST JSON
┌────────────────────────▼────────────────────────────────┐
│  BACKEND — Node.js ≥ 18 + Express 4 (server.js)          │
│  Routes /api/* · Auth (codes e-mail, OAuth, admin)       │
│  RBAC (permissions) · Validation & sanitisation          │
└───────┬────────────────────────────────┬────────────────┘
        │ pg (Pool, requêtes paramétrées)│ HTTPS
┌───────▼───────────────┐  ┌─────────────▼────────────────┐
│  PostgreSQL            │  │  Services externes           │
│  users · products ·    │  │  Resend API (e-mails         │
│  orders · order_items ·│  │  transactionnels)            │
│  tickets · admin_      │  └──────────────────────────────┘
│  sessions              │
└────────────────────────┘
```

| Couche | Technologie | Rôle |
|---|---|---|
| **Frontend** | HTML5, CSS3, JavaScript (vanilla) | Interfaces boutique, checkout, compte client et admin (`public/`) |
| **Backend / API** | Node.js ≥ 18, Express 4 | API REST JSON, authentification, RBAC, validation des entrées |
| **Persistance** | PostgreSQL (`pg`) | 6 tables : `users`, `products`, `orders`, `order_items`, `tickets`, `admin_sessions` — schéma auto-créé + migrations |
| **Sécurité** | `crypto.scrypt` | Hachage des mots de passe (sel aléatoire, `timingSafeEqual`), requêtes SQL paramétrées |
| **E-mails** | Resend (API HTTP) | Confirmation de commande en HTML |
| **Déploiement** | Docker, PM2 (`ecosystem.config.js`) | Conteneurisation et gestion de processus |

### Endpoints API principaux

| Méthode | Route | Accès | Description |
|---|---|---|---|
| `GET` | `/api/products` | Public | Catalogue (avec variantes & galerie) |
| `GET` | `/api/products/:id` | Public | Fiche produit |
| `POST/PUT/DELETE` | `/api/products[/:id]` | Admin | Gestion du catalogue |
| `POST` | `/api/orders` | Public | Création de commande + e-mail |
| `GET` | `/api/orders/my-orders` | Client | Historique des commandes |
| `PUT` | `/api/orders/:id/status` | Admin (sales) | Statut, suivi, livraison estimée |
| `POST` | `/api/auth/request-code` · `/api/auth/login` | Public | Auth par code e-mail |
| `POST` | `/api/auth/oauth` · `/api/auth/me` | Public | OAuth / session client |
| `POST` | `/api/admin/login` · `/api/admin/verify` | Admin | Connexion / session admin |
| `GET/POST/PUT/DELETE` | `/api/admin/users[/:id]` | Super Admin | Comptes admin hiérarchisés |
| `POST/GET/PUT` | `/api/support/tickets[/:id]` | Public / Support | Tickets de support |

---

## 🚀 Installation & Lancement en local

### Prérequis
- **Node.js ≥ 18**
- **PostgreSQL** (local, Docker, ou base managée type Neon/Render)

### Pas-à-pas

```bash
# 1. Cloner le dépôt
git clone https://github.com/Lordchro/ecommerce-shop.git
cd ecommerce-shop

# 2. Installer les dépendances
npm install

# 3. Configurer l'environnement
#    Copier .env.example vers .env puis renseigner les variables
#    (voir tableau ci-dessous). Minimum requis : DATABASE_URL.
cp .env.example .env        # Linux / macOS
# Copy-Item .env.example .env   # Windows PowerShell

# 4. Démarrer PostgreSQL (exemple avec Docker)
docker run -d -p 5432:5432 -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=techshop postgres:16

# 5. Lancer le serveur (les tables et le catalogue sont créés automatiquement)
npm start
# → http://localhost:3000              (boutique)
# → http://localhost:3000/admin.html   (back-office)
```

> 💡 Au premier démarrage, un compte admin par défaut est créé. Si `ADMIN_PASSWORD` n'est pas défini dans `.env`, un mot de passe aléatoire fort est **affiché une seule fois dans la console**.

Avec Docker directement :

```bash
docker build -t techshop .
docker run -p 3000:3000 --env-file .env techshop
```

---

## 🔐 Variables d'environnement

À définir dans un fichier `.env` (copié depuis `.env.example`, jamais commité — voir `.gitignore`).

| Variable | Requise | Description |
|---|---|---|
| `PORT` | Non | Port d'écoute du serveur (défaut : `3000`) |
| `NODE_ENV` | Non | `development` ou `production`. En production : codes d'auth non loggés, OAuth simulé désactivé, SSL PostgreSQL activé |
| `DATABASE_URL` | **Oui** | Chaîne de connexion PostgreSQL (ex. `postgres://user:password@localhost:5432/techshop`) |
| `ADMIN_KEY` | Non | Clé Super Admin (header `x-admin-key`) — générer une valeur aléatoire forte |
| `ADMIN_USERNAME` | Non | Identifiant du compte admin par défaut (défaut : `admin`) |
| `ADMIN_PASSWORD` | Non | Mot de passe du compte admin par défaut ; sinon généré aléatoirement et affiché une fois en console |
| `RESEND_API_KEY` | Non | Clé API [Resend](https://resend.com) pour les e-mails de confirmation ; si absente, les commandes restent validées (envoi ignoré) |
| `EMAIL_FROM` | Non | Expéditeur des e-mails (défaut : `TechShop <onboarding@resend.dev>`) |
| `GOOGLE_CLIENT_ID` | Non | Client ID OAuth Google (mode démo local si vide) |
| `APPLE_CLIENT_ID` | Non | Client ID OAuth Apple (mode démo local si vide) |

---

## 📂 Structure du projet

```
├── server.js              # Serveur Express + API REST complète
├── db.js                  # Pool PostgreSQL, schéma, migrations, seed
├── services/mailer.js     # E-mails transactionnels (Resend)
├── public/                # Frontend (HTML/CSS/JS vanilla)
│   ├── index.html         # Catalogue
│   ├── product.html       # Fiche produit (variantes, galerie)
│   ├── checkout.html      # Tunnel de commande
│   ├── account.html       # Espace client
│   ├── admin.html         # Back-office
│   └── js/ css/           # Logique et styles
├── tests/                 # Tests unitaires
├── data/                  # Données legacy JSON (migrées vers PostgreSQL)
├── Dockerfile             # Conteneur de production
└── ecosystem.config.js    # Configuration PM2
```

---

## 🧪 Tests

```bash
node tests/auth-nav.test.js
```

---

## 👤 Auteur

**Lordchro**

- 🌐 Portfolio : [lordchro.github.io](https://lordchro.github.io)
- 💻 GitHub : [@Lordchro](https://github.com/Lordchro)

---

## 📄 Licence

Ce projet est distribué sous licence [MIT](LICENSE).