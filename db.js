/* ============================================================
   TechShop — db.js
   Persistance PostgreSQL : pool de connexions, requêtes
   paramétrées, création du schéma (initDb) et initialisation
   des données (catalogue produits + compte admin par défaut).

   Configuration via variable d'environnement (.env) :
   - DATABASE_URL : chaîne de connexion PostgreSQL
     (ex. postgres://user:password@localhost:5432/techshop)

   Le hachage des mots de passe réutilise la même méthode que
   l'historique du projet : crypto.scrypt avec sel aléatoire,
   format « selHex:hashHex ».
   ============================================================ */

'use strict';

const crypto = require('crypto');
const { Pool } = require('pg');

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error(
    '[db] DATABASE_URL est manquante. Copiez .env.example vers .env et ' +
      "renseignez par exemple : DATABASE_URL=postgres://user:password@localhost:5432/techshop"
  );
}

// Pool de connexions. En production (hébergeurs type Render/Neon qui
// imposent SSL), on active SSL sans vérification du certificat ; en
// développement local, aucune SSL n'est requise.
const pool = new Pool({
  connectionString,
  ssl:
    process.env.NODE_ENV === 'production'
      ? { rejectUnauthorized: false }
      : false,
});

pool.on('error', (err) => {
  // Erreur inattendue sur une connexion idle du pool : on la journalise
  // sans tuer le processus (le pool remplace la connexion fautive).
  console.error('[db] Erreur inattendue du pool PostgreSQL :', err);
});

/** Exécute une requête paramétrée ($1, $2…) sur le pool. */
function query(text, params) {
  return pool.query(text, params);
}

/* ---------- Hachage / vérification des mots de passe (scrypt) ---------- */

// Hachage scrypt avec sel aléatoire → « selHex:hashHex »
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

/* ---------- Catalogue de produits initial (seed) ---------- */

// Inséré uniquement si la table products est vide au démarrage.
const INITIAL_PRODUCTS = [
  {
    name: 'Laptop Pro 14"',
    category: 'Ordinateurs',
    price: 1499.99,
    image:
      'https://images.unsplash.com/photo-1496181133206-80ce9b88a853?q=80&w=800&auto=format&fit=crop',
    description:
      'Laptop ultra-fin 14" avec écran Retina, 16 Go de RAM, 512 Go SSD et une autonomie de 18 h. Idéal pour la création et le développement.',
    stock: 7,
    onSale: true,
    discountPercent: 15,
  },
  {
    name: 'Smartphone X15 Pro',
    category: 'Téléphones',
    price: 999,
    image:
      'https://images.unsplash.com/photo-1510558445639-8886278981ef?q=80&w=800&auto=format&fit=crop',
    description:
      'Smartphone 6,1" avec triple capteur photo 50 Mpx, charge rapide 45 W et 256 Go de stockage. Le compagnon parfait au quotidien.',
    stock: 25,
  },
  {
    name: 'Casque Audio Wireless Pro',
    category: 'Audio',
    price: 349.9,
    image:
      'https://images.unsplash.com/photo-1505740420928-5e560c06d30e?q=80&w=800&auto=format&fit=crop',
    description:
      "Casque sans fil à réduction de bruit active, 30 h d'autonomie et son haute résolution. Confort premium pour le travail et les déplacements.",
    stock: 29,
  },
  {
    name: 'Montre Connectée Fit S9',
    category: 'Wearables',
    price: 399.99,
    image:
      'https://images.unsplash.com/photo-1523275335684-37898b6baf30?q=80&w=800&auto=format&fit=crop',
    description:
      "Montre connectée avec GPS intégré, suivi du sommeil, plus de 100 modes sport et 18 h d'autonomie. Bracelet interchangeable inclus.",
    stock: 18,
  },
  {
    name: 'Appareil Photo Mirrorless R5',
    category: 'Photo',
    price: 2899,
    image:
      'https://images.unsplash.com/photo-1526170375885-4d8ecf77b99f?q=80&w=800&auto=format&fit=crop',
    description:
      'Boîtier mirrorless 45 Mpx avec vidéo 8K, stabilisation 5 axes et autofocus IA. Pour les photographes et vidéastes exigeants.',
    stock: 5,
  },
  {
    name: 'Enceinte Bluetooth Max',
    category: 'Audio',
    price: 199.99,
    image:
      'https://images.unsplash.com/photo-1608043152269-423dbba4e7e1?q=80&w=800&auto=format&fit=crop',
    description:
      "Enceinte nomade 360° résistante à l'eau (IP67), 20 h d'autonomie et grave profond. Le son partout, même en plein air.",
    stock: 40,
  },
  {
    name: 'Clavier Mécanique RGB',
    category: 'Accessoires',
    price: 129.9,
    image:
      'https://images.unsplash.com/photo-1587829741351-2cf9c89b6a06?q=80&w=800&auto=format&fit=crop',
    description:
      'Clavier mécanique sans fil avec switches tactiles, rétroéclairage RGB personnalisable et silence optimisé. Frappe précise garantie.',
    stock: 55,
  },
  {
    name: 'Souris Ergonomique MX',
    category: 'Accessoires',
    price: 89.9,
    image:
      'https://images.unsplash.com/photo-1527864550417-7fd91fc51a46?q=80&w=800&auto=format&fit=crop',
    description:
      "Souris ergonomique sans fil avec capteur haute précision, molette à double mode et connexion multi-appareils (jusqu'à 3).",
    stock: 60,
  },
];

function verifyPassword(password, stored) {
  const parts = String(stored || '').split(':');
  if (parts.length !== 2) return false;
  const candidate = crypto.scryptSync(String(password), parts[0], 64);
  const expected = Buffer.from(parts[1], 'hex');
  if (candidate.length !== expected.length) return false;
  return crypto.timingSafeEqual(candidate, expected);
}
/* ---------- Création du schéma ---------- */

// Schéma complet. Les colonnes « additionnelles » (commentées) conservent
// les fonctionnalités déjà présentes dans l'application : soldes produits
// et tri « Dernière mise à jour », comptes admin hiérarchisés avec
// permissions, réponses aux tickets de support, suivi de livraison.
const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  name TEXT,
  email TEXT UNIQUE,
  password_hash TEXT,
  role TEXT NOT NULL DEFAULT 'user',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  username TEXT UNIQUE,
  permissions JSONB,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  provider TEXT NOT NULL DEFAULT 'email',
  pending_code TEXT,
  code_expires_at BIGINT
);

CREATE TABLE IF NOT EXISTS products (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  price NUMERIC(10,2) NOT NULL,
  old_price NUMERIC(10,2),
  category TEXT NOT NULL DEFAULT '',
  image TEXT NOT NULL DEFAULT '',
  stock INTEGER NOT NULL DEFAULT 0,
  colors JSONB NOT NULL DEFAULT '[]'::jsonb,
  reviews JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  on_sale BOOLEAN NOT NULL DEFAULT FALSE,
  discount_percent INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS orders (
  id SERIAL PRIMARY KEY,
  order_number TEXT UNIQUE NOT NULL,
  user_id INTEGER REFERENCES users(id) NULL,
  email TEXT NOT NULL DEFAULT '',
  shipping_address JSONB,
  payment_method TEXT,
  total_amount NUMERIC(10,2) NOT NULL,
  status TEXT NOT NULL DEFAULT 'En cours de traitement',
  tracking_number TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  estimated_delivery TIMESTAMPTZ,
  status_updated_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS order_items (
  id SERIAL PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id INTEGER REFERENCES products(id),
  product_name TEXT NOT NULL,
  quantity INTEGER NOT NULL,
  unit_price NUMERIC(10,2) NOT NULL,
  color TEXT
);

CREATE TABLE IF NOT EXISTS tickets (
  id SERIAL PRIMARY KEY,
  user_id INTEGER REFERENCES users(id) NULL,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  subject TEXT NOT NULL,
  message TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'Ouvert',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reply TEXT NOT NULL DEFAULT '',
  internal_note TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
`;

/* ---------- Initialisation des données (seed) ---------- */

/** Insère le catalogue initial si la table products est vide. */
async function seedProducts() {
  const countResult = await query('SELECT COUNT(*)::int AS count FROM products');
  if (countResult.rows[0].count > 0) return;

  for (const p of INITIAL_PRODUCTS) {
    await query(
      `INSERT INTO products
         (name, description, price, category, image, stock, on_sale, discount_percent)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        p.name,
        p.description || '',
        p.price,
        p.category,
        p.image || '',
        p.stock,
        p.onSale === true,
        Math.floor(Number(p.discountPercent) || 0),
      ]
    );
  }
  console.log(`[db] Catalogue initial inséré : ${INITIAL_PRODUCTS.length} produits.`);
}

/** Crée un compte admin par défaut si aucun compte admin n'existe. */
async function seedAdmin() {
  const countResult = await query(
    'SELECT COUNT(*)::int AS count FROM users WHERE username IS NOT NULL'
  );
  if (countResult.rows[0].count > 0) return;

  const username = process.env.ADMIN_USERNAME || 'admin';
  let password = process.env.ADMIN_PASSWORD;
  if (!password) {
    // Pas de mot de passe configuré : on en génère un fort et on l'affiche
    // une seule fois dans la console (à changer immédiatement via l'admin).
    password = crypto.randomBytes(9).toString('base64url');
    console.warn(
      `[db] Compte admin « ${username} » créé avec le mot de passe généré : ${password}\n` +
        '     (définissez ADMIN_PASSWORD dans .env pour le contrôler).'
    );
  }

  await query(
    `INSERT INTO users (name, username, password_hash, role, permissions, active)
     VALUES ($1, $2, $3, 'admin', $4::jsonb, TRUE)`,
    [
      'Administrateur',
      username,
      hashPassword(password),
      JSON.stringify(['products', 'sales', 'support']),
    ]
  );
  console.log(`[db] Compte admin par défaut créé : « ${username} ».`);
}

/**
 * Crée les tables si besoin puis initialise les données (catalogue +
 * compte admin). Appelée au démarrage de server.js avant app.listen().
 */
async function initDb() {
  await query(SCHEMA_SQL);
  console.log('[db] Schéma PostgreSQL vérifié/créé.');
  await seedProducts();
  await seedAdmin();
}

module.exports = {
  pool,
  query,
  initDb,
  hashPassword,
  verifyPassword,
};