const express = require('express');
const path = require('path');
const crypto = require('crypto');

// Charge les variables d'environnement depuis le fichier .env à la racine
// (ADMIN_KEY, PORT, RESEND_API_KEY…, DATABASE_URL). Ce fichier est ignoré
// par git (voir .gitignore).
require('dotenv').config();

// Service d'envoi d'e-mails transactionnels (confirmation de commande).
const { sendOrderConfirmationEmail } = require('./services/mailer');
// Persistance PostgreSQL : pool, requêtes paramétrées, création des tables
// et initialisation (catalogue produits + compte admin) au démarrage.
const { pool, query, initDb, hashPassword, verifyPassword } = require('./db');

const app = express();
const PORT = process.env.PORT || 3000;

// Mode démo : actif tant que NODE_ENV n'est pas « production ».
// En production : les codes d'authentification ne sont jamais renvoyés au
// client ni loggés (envoi par e-mail à brancher), et l'OAuth simulé est
// désactivé tant que de vraies clés client ne sont pas configurées.
const DEMO_MODE = process.env.NODE_ENV !== 'production';

// Convertit une date PostgreSQL (Date JS) en chaîne ISO, ou undefined.
function isoOrNull(date) {
  return date instanceof Date ? date.toISOString() : date || null;
}

// En-têtes de sécurité de base (équivalent léger de helmet, sans dépendance
// supplémentaire) : appliqués à toutes les réponses, statiques comprises.
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  if (!DEMO_MODE) {
    // HSTS : uniquement en production (derrière HTTPS), sinon bloque le local.
    res.setHeader('Strict-Transport-Security', 'max-age=63072000; includeSubDomains');
  }
  next();
});

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// Normalisation des champs « solde » d'un produit :
// - onSale : booléen (false par défaut)
// - discountPercent : entier 0-99 (0 par défaut)
// Si la solde est désactivée ou que le % est invalide, discountPercent retombe à 0.
function normalizeSaleFields(product) {
  product.onSale = product.onSale === true;
  const pct = Math.floor(Number(product.discountPercent) || 0);
  product.discountPercent =
    product.onSale && pct > 0 ? Math.min(99, pct) : 0;
  return product;
}

// Prix effectif appliqué à la commande : prix soldé si la solde est active,
// sinon prix normal (cohérent avec le prix affiché côté front).
function effectivePrice(product) {
  if (product.onSale && Number(product.discountPercent) > 0) {
    return (
      Math.round(product.price * (1 - product.discountPercent / 100) * 100) / 100
    );
  }
  return product.price;
}

// Convertit une ligne « products » (PostgreSQL) en objet produit attendu
// par le front (mêmes champs qu'avant la migration JSON).
function productFromRow(row) {
  return {
    id: row.id,
    name: row.name,
    category: row.category,
    price: Number(row.price),
    oldPrice: row.old_price !== null && row.old_price !== undefined
      ? Number(row.old_price)
      : null,
    image: row.image,
    description: row.description,
    stock: row.stock,
    onSale: row.on_sale === true,
    discountPercent: Number(row.discount_percent) || 0,
    colors: Array.isArray(row.colors) ? row.colors : [],
    // Variantes (couleurs : nom, hex, prix, stock, image dédiée) et galerie
    // d'images (angles de vue). Tableau vide = rétrocompatibilité : le
    // front utilise alors price / stock / image de base du produit.
    variants: Array.isArray(row.variants) ? row.variants : [],
    images: Array.isArray(row.images) ? row.images : [],
    reviews: Array.isArray(row.reviews) ? row.reviews : [],
    createdAt: isoOrNull(row.created_at),
    updatedAt: isoOrNull(row.updated_at),
  };
}

// Nettoyage des URLs d'images (angles de vue) fournies par le client.
// Accepte les http(s):// et les chemins relatifs (/img/…), chaîne par chaîne.
// Renvoie null si la valeur fournie n'est pas un tableau.
function sanitizeImages(list) {
  if (!Array.isArray(list)) return null;
  return list
    .map((u) => (typeof u === 'string' ? u.trim().slice(0, 2000) : ''))
    .filter((u) => u !== '' && (/^https?:\/\//i.test(u) || u.startsWith('/')))
    .slice(0, 30);
}

// Nettoyage des variantes produit (couleurs) fournies par le client.
// Format attendu : [{ name, colorHex, price, stock, image }]
// - name       : nom de la couleur (obligatoire, 1-60 caractères)
// - colorHex   : code couleur hex (#RRGGBB ou #RGB), sinon ''
// - price      : nombre > 0 (obligatoire)
// - stock      : entier >= 0 (0 par défaut)
// - image      : URL spécifique à la couleur (facultatif)
// Renvoie null si la valeur fournie n'est pas un tableau.
function sanitizeVariants(list) {
  if (!Array.isArray(list)) return null;
  const result = [];
  for (const v of list.slice(0, 50)) {
    if (!v || typeof v !== 'object') continue;
    const name = sanitizeText(v.name, 1, 60);
    const price = Number(v.price);
    if (!name || !Number.isFinite(price) || price <= 0) continue;
    let colorHex = typeof v.colorHex === 'string' ? v.colorHex.trim() : '';
    if (!/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(colorHex)) colorHex = '';
    result.push({
      name,
      colorHex,
      price: Math.round(price * 100) / 100,
      stock: Math.max(0, Math.floor(Number(v.stock) || 0)),
      image: boundedText(v.image, 2000),
    });
  }
  return result;
}

// Comparaison en temps constant (évite les attaques temporelles sur la clé).
function safeCompare(a, b) {
  const bufA = Buffer.from(String(a), 'utf8');
  const bufB = Buffer.from(String(b), 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

// Middleware : protège les routes d'écriture des produits (POST/PUT/DELETE).
// 1) Session Bearer : rôles « superadmin » ET « admin » (tous deux autorisés),
//    ou compte avec la permission « products » (attribuée par le Super Admin
//    depuis l'onglet Équipe & Accès).
// 2) Repli (compat) : clé admin envoyée par le front dans le header
//    "x-admin-key", comparée à process.env.ADMIN_KEY (fichier .env).
async function requireAdmin(req, res, next) {
  let session = null;
  try {
    session = await getSession(req);
  } catch (err) {
    console.error('[admin] Échec de vérification de la session :', err);
    return res.status(500).json({ error: 'Vérification de session impossible.' });
  }
  if (
    session &&
    (session.role === 'superadmin' ||
      session.role === 'admin' ||
      (Array.isArray(session.permissions) &&
        session.permissions.includes('products')))
  ) {
    req.session = session;
    return next();
  }

  const expectedKey = process.env.ADMIN_KEY;
  if (!expectedKey) {
    return res
      .status(500)
      .json({ error: 'ADMIN_KEY non configurée côté serveur (fichier .env).' });
  }
  const providedKey = req.headers['x-admin-key'];
  if (!providedKey || !safeCompare(providedKey, expectedKey)) {
    return res.status(401).json({ error: 'Accès admin refusé.' });
  }
  next();
}

// GET /api/admin/verify — permet au front de vérifier la clé saisie sur
// l'écran de connexion (200 si valide, 401 sinon) sans rien écrire.
app.get('/api/admin/verify', requireAdmin, (req, res) => {
  res.json({ ok: true });
});

// ---------- Gestion multi-comptes administrateurs (hiérarchisée) ----------
// Les comptes admin sont des lignes de la table « users » avec un username
// renseigné (colonne email laissée à NULL) :
// { id, name, username, password_hash (scrypt « sel:hash »), role, permissions, active, created_at }
// Le Super Admin principal reste défini via ADMIN_KEY dans le fichier .env
// et possède toutes les permissions par défaut.
const VALID_ROLES = ['superadmin', 'admin', 'support'];
const VALID_PERMISSIONS = ['products', 'sales', 'support'];
const SESSION_TTL_MS = 8 * 60 * 60 * 1000; // durée de vie d'une session : 8 h

// Sessions admin : persistées dans PostgreSQL (table « admin_sessions ») au
// lieu d'une Map en mémoire, pour survivre aux redémarrages / redéploiements
// du serveur (Render efface la mémoire et le disque à chaque déploiement).
// token -> { accountId, role, permissions, expiresAt }

// Retire les champs sensibles avant de renvoyer un compte admin au front.
function sanitizeAdmin(row) {
  return {
    id: row.id,
    username: row.username,
    role: row.role,
    permissions: Array.isArray(row.permissions) ? row.permissions : [],
    active: row.active,
    createdAt: isoOrNull(row.created_at),
  };
}

// Crée une session admin et la persiste dans PostgreSQL. « account » est une
// ligne de « users » (petit compte) ou l'objet synthétique
// { id: 'superadmin', role, permissions } pour le Super Admin via ADMIN_KEY.
async function createSession(account) {
  const token = crypto.randomBytes(32).toString('hex');
  const expiresAt = Date.now() + SESSION_TTL_MS;
  // Le Super Admin via ADMIN_KEY n'a pas d'id en base « users » :
  // account_id reste NULL.
  const accountId = typeof account.id === 'number' ? account.id : null;
  await query(
    `INSERT INTO admin_sessions (token, account_id, role, permissions, expires_at)
     VALUES ($1, $2, $3, $4::jsonb, $5)`,
    [
      token,
      accountId,
      account.role,
      JSON.stringify(Array.isArray(account.permissions) ? account.permissions : []),
      expiresAt,
    ]
  );
  return token;
}

// Récupère la session valide à partir du header « Authorization: Bearer <token> ».
// Lecture en PostgreSQL : la session reste valide après un redémarrage du serveur.
async function getSession(req) {
  const header = req.headers['authorization'] || '';
  if (!header.startsWith('Bearer ')) return null;
  const token = header.slice(7);
  const result = await query(
    'SELECT * FROM admin_sessions WHERE token = $1 LIMIT 1',
    [token]
  );
  const row = result.rows[0];
  if (!row) return null;
  if (Date.now() > Number(row.expires_at)) {
    await query('DELETE FROM admin_sessions WHERE token = $1', [token]);
    return null;
  }
  return {
    accountId: row.account_id,
    role: row.role,
    permissions: Array.isArray(row.permissions) ? row.permissions : [],
    expiresAt: Number(row.expires_at),
  };
}
// POST /api/admin/login — connexion par identifiants (petits comptes)
// ou par clé Super Admin (ADMIN_KEY du fichier .env).
// Réponse : { token, role, permissions, username }
app.post('/api/admin/login', async (req, res) => {
  try {
    const { username, password, adminKey } = req.body || {};

    // 1) Super Admin : la clé ADMIN_KEY confère tous les droits.
    const expectedKey = process.env.ADMIN_KEY;
    if (adminKey && expectedKey && safeCompare(adminKey, expectedKey)) {
      const permissions = [...VALID_PERMISSIONS];
      const token = await createSession({
        id: 'superadmin',
        role: 'superadmin',
        permissions,
      });
      return res.json({
        token,
        role: 'superadmin',
        permissions,
        username: 'superadmin',
      });
    }

    // 2) Petits comptes : username + password (comparés au hash scrypt).
    if (!username || !password) {
      return res.status(400).json({
        error: 'Identifiants requis : username/password ou adminKey.',
      });
    }
    if (
      typeof username !== 'string' ||
      typeof password !== 'string' ||
      username.length > 100 ||
      password.length > 128
    ) {
      return res.status(400).json({ error: 'Identifiants invalides.' });
    }
    const result = await query(
      'SELECT * FROM users WHERE username = $1 LIMIT 1',
      [username]
    );
    const account = result.rows[0];
    if (
      !account ||
      !account.active ||
      !verifyPassword(password, account.password_hash)
    ) {
      return res
        .status(401)
        .json({ error: 'Identifiants invalides ou compte désactivé.' });
    }

    const token = await createSession(account);
    res.json({
      token,
      role: account.role,
      permissions: account.permissions,
      username: account.username,
    });
  } catch (err) {
    res.status(500).json({ error: 'Erreur lors de la connexion.' });
  }
});

// Middleware : vérifie le token de session (Bearer) et l'attache à req.session.
async function requireAuth(req, res, next) {
  let session = null;
  try {
    session = await getSession(req);
  } catch (err) {
    console.error('[admin] Échec de vérification de la session :', err);
    return res.status(500).json({ error: 'Vérification de session impossible.' });
  }
  if (!session) {
    return res.status(401).json({ error: 'Session invalide ou expirée.' });
  }
  req.session = session;
  next();
}

// Middleware : réservé au Super Admin (session superadmin ou clé x-admin-key).
async function requireSuperAdmin(req, res, next) {
  let session = null;
  try {
    session = await getSession(req);
  } catch (err) {
    console.error('[admin] Échec de vérification de la session :', err);
    return res.status(500).json({ error: 'Vérification de session impossible.' });
  }
  if (session && session.role === 'superadmin') {
    req.session = session;
    return next();
  }
  // Repli : clé Super Admin envoyée directement dans le header.
  const expectedKey = process.env.ADMIN_KEY;
  const providedKey = req.headers['x-admin-key'];
  if (expectedKey && providedKey && safeCompare(providedKey, expectedKey)) {
    req.session = {
      accountId: 'superadmin',
      role: 'superadmin',
      permissions: [...VALID_PERMISSIONS],
    };
    return next();
  }
  return res.status(403).json({ error: 'Réservé au Super Admin.' });
}

// Middleware : fabrique un garde qui vérifie la permission requise pour la route.
// Le Super Admin passe toujours ; les autres comptes doivent avoir la permission.
function requirePermission(permission) {
  return async (req, res, next) => {
    let session = null;
    try {
      session = await getSession(req);
    } catch (err) {
      console.error('[admin] Échec de vérification de la session :', err);
      return res.status(500).json({ error: 'Vérification de session impossible.' });
    }
    if (!session) {
      return res.status(401).json({ error: 'Session invalide ou expirée.' });
    }
    if (
      session.role === 'superadmin' ||
      (Array.isArray(session.permissions) &&
        session.permissions.includes(permission))
    ) {
      req.session = session;
      return next();
    }
    return res
      .status(403)
      .json({ error: `Permission « ${permission} » requise.` });
  };
}
// GET /api/admin/users — liste des comptes (sans les hashes) — Super Admin.
app.get('/api/admin/users', requireSuperAdmin, async (req, res) => {
  try {
    const result = await query(
      'SELECT * FROM users WHERE username IS NOT NULL ORDER BY id'
    );
    res.json(result.rows.map(sanitizeAdmin));
  } catch (err) {
    res.status(500).json({ error: 'Impossible de lire les comptes.' });
  }
});

// POST /api/admin/users — crée un petit compte avec ses permissions — Super Admin.
app.post('/api/admin/users', requireSuperAdmin, async (req, res) => {
  try {
    const { username, password, permissions, role } = req.body || {};
    if (!username || !password) {
      return res
        .status(400)
        .json({ error: 'Champs requis : username et password.' });
    }
    if (
      typeof password !== 'string' ||
      password.length < 6 ||
      password.length > 128
    ) {
      return res
        .status(400)
        .json({
          error: 'Le mot de passe doit contenir entre 6 et 128 caractères.',
        });
    }
    const perms = sanitizePermissions(permissions) || [];
    const accountRole = role === 'support' ? 'support' : 'admin';

    const existing = await query(
      'SELECT 1 FROM users WHERE username = $1 LIMIT 1',
      [username]
    );
    if (existing.rowCount > 0) {
      return res
        .status(409)
        .json({ error: "Ce nom d'utilisateur existe déjà." });
    }

    const inserted = await query(
      `INSERT INTO users (name, username, password_hash, role, permissions, active)
       VALUES ($1, $2, $3, $4, $5::jsonb, TRUE) RETURNING *`,
      [username, username, hashPassword(password), accountRole, JSON.stringify(perms)]
    );
    res.status(201).json(sanitizeAdmin(inserted.rows[0]));
  } catch (err) {
    res.status(500).json({ error: "Erreur lors de la création du compte." });
  }
});

// PUT /api/admin/users/:id — modifie permissions / statut actif / mot de passe — Super Admin.
app.put('/api/admin/users/:id', requireSuperAdmin, async (req, res) => {
  try {
    const found = await query(
      'SELECT * FROM users WHERE id = $1 AND username IS NOT NULL LIMIT 1',
      [Number(req.params.id)]
    );
    const account = found.rows[0];
    if (!account) return res.status(404).json({ error: 'Compte introuvable.' });

    const { permissions, active, password, role } = req.body || {};

    // Construction dynamique de l'UPDATE (seuls les champs fournis).
    const updates = [];
    const values = [];
    let idx = 1;
    const push = (column, value) => {
      updates.push(`${column} = $${idx++}`);
      values.push(value);
    };

    if (permissions !== undefined) {
      const perms = sanitizePermissions(permissions);
      if (perms === null) {
        return res
          .status(400)
          .json({ error: 'permissions doit être un tableau de chaînes.' });
      }
      push('permissions', JSON.stringify(perms));
    }
    if (active !== undefined) {
      if (typeof active !== 'boolean') {
        return res
          .status(400)
          .json({ error: 'Le champ active doit être un booléen.' });
      }
      push('active', active);
    }
    if (role !== undefined && ['admin', 'support'].includes(role)) {
      push('role', role);
    }
    if (password !== undefined) {
      if (
        typeof password !== 'string' ||
        password.length < 6 ||
        password.length > 128
      ) {
        return res
          .status(400)
          .json({
            error: 'Le mot de passe doit contenir entre 6 et 128 caractères.',
          });
      }
      push('password_hash', hashPassword(password));
    }

    if (updates.length === 0) {
      return res.json(sanitizeAdmin(account));
    }

    const updated = await query(
      `UPDATE users SET ${updates.join(', ')}
       WHERE id = $${idx} AND username IS NOT NULL RETURNING *`,
      [...values, Number(req.params.id)]
    );
    // Désactiver un compte révoque immédiatement ses sessions actives
    // (sinon elles resteraient valides jusqu'à 8 h après désactivation).
    if (active === false) {
      await query('DELETE FROM admin_sessions WHERE account_id = $1', [
        Number(req.params.id),
      ]);
    }
    res.json(sanitizeAdmin(updated.rows[0]));
  } catch (err) {
    res
      .status(500)
      .json({ error: 'Erreur lors de la modification du compte.' });
  }
});

// DELETE /api/admin/users/:id — supprime un compte — Super Admin.
app.delete('/api/admin/users/:id', requireSuperAdmin, async (req, res) => {
  try {
    // La suppression du compte supprime en cascade ses sessions
    // (FK admin_sessions.account_id ON DELETE CASCADE).
    const deleted = await query(
      'DELETE FROM users WHERE id = $1 AND username IS NOT NULL',
      [Number(req.params.id)]
    );
    if (deleted.rowCount === 0) {
      return res.status(404).json({ error: 'Compte introuvable.' });
    }
    res.json({ message: 'Compte supprimé.' });
  } catch (err) {
    res
      .status(500)
      .json({ error: 'Erreur lors de la suppression du compte.' });
  }
});
// Normalise une liste de permissions fournie par le client
// (garde uniquement les valeurs connues, sans doublon).
function sanitizePermissions(list) {
  if (!Array.isArray(list)) return null;
  return [...new Set(list.filter((p) => VALID_PERMISSIONS.includes(p)))];
}

// ---------- Support client (tickets) ----------
// Tickets stockés dans la table PostgreSQL « tickets » :
// { id, user_id, name, email, subject, message, status, reply, internal_note, created_at, updated_at }
const TICKET_STATUSES = ['nouveau', 'en_cours', 'résolu'];

// Convertit une ligne « tickets » en objet attendu par le front.
function ticketFromRow(row) {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    subject: row.subject,
    message: row.message,
    status: row.status,
    reply: row.reply,
    internalNote: row.internal_note,
    createdAt: isoOrNull(row.created_at),
    updatedAt: isoOrNull(row.updated_at),
  };
}

// Validation basique d'une adresse e-mail (format simple, suffisant ici).
function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || ''));
}

// Validation stricte d'un texte borné : type, longueur min/max, trim.
// Renvoie null si la valeur est invalide.
function sanitizeText(value, min, max) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (trimmed.length < min || trimmed.length > max) return null;
  return trimmed;
}

// Tronque proprement une chaîne optionnelle (jamais null/undefined).
function boundedText(value, max) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

// POST /api/support/tickets — route PUBLIQUE : un client crée un ticket.
// Champs requis : name, email, subject, message. Statut initial : 'nouveau'.
app.post('/api/support/tickets', async (req, res) => {
  try {
    const { name, email, subject, message } = req.body || {};
    if (!isValidEmail(email)) {
      return res.status(400).json({ error: 'Adresse e-mail invalide.' });
    }
    const safeName = sanitizeText(name, 2, 100);
    const safeSubject = sanitizeText(subject, 2, 200);
    const safeMessage = sanitizeText(message, 5, 5000);
    if (!safeName || !safeSubject || !safeMessage) {
      return res.status(400).json({
        error:
          'Champs requis : name (2-100 caractères), email valide, subject (2-200) et message (5-5000).',
      });
    }

    const normalizedEmail = String(email).trim().toLowerCase();
    // Lie le ticket au compte client s'il existe (sinon user_id reste NULL).
    const owner = await query(
      'SELECT id FROM users WHERE email = $1 AND username IS NULL LIMIT 1',
      [normalizedEmail]
    );
    const userId = owner.rows[0] ? owner.rows[0].id : null;

    const inserted = await query(
      `INSERT INTO tickets (user_id, name, email, subject, message, status)
       VALUES ($1, $2, $3, $4, $5, 'nouveau') RETURNING *`,
      [userId, safeName, normalizedEmail, safeSubject, safeMessage]
    );
    res.status(201).json(ticketFromRow(inserted.rows[0]));
  } catch (err) {
    res
      .status(500)
      .json({ error: "Erreur lors de l'ouverture du ticket." });
  }
});

// GET /api/support/tickets — liste des tickets — permission 'support'.
app.get('/api/support/tickets', requirePermission('support'), async (req, res) => {
  try {
    const result = await query('SELECT * FROM tickets ORDER BY id DESC');
    res.json(result.rows.map(ticketFromRow));
  } catch (err) {
    res.status(500).json({ error: 'Impossible de lire les tickets.' });
  }
});

// PUT /api/support/tickets/:id — met à jour un ticket — permission 'support'.
// Champs modifiables : status ('nouveau'|'en_cours'|'résolu'),
// reply (réponse envoyée au client) et internalNote (note interne).
app.put('/api/support/tickets/:id', requirePermission('support'), async (req, res) => {
  try {
    const { status, reply, internalNote } = req.body || {};

    // Construction dynamique de l'UPDATE (seuls les champs fournis).
    const updates = [];
    const values = [];
    let idx = 1;
    const push = (column, value) => {
      updates.push(`${column} = $${idx++}`);
      values.push(value);
    };

    if (status !== undefined) {
      if (!TICKET_STATUSES.includes(status)) {
        return res.status(400).json({
          error: `Statut invalide. Valeurs possibles : ${TICKET_STATUSES.join(', ')}.`,
        });
      }
      push('status', status);
    }
    if (reply !== undefined) {
      if (typeof reply !== 'string') {
        return res
          .status(400)
          .json({ error: 'Le champ reply doit être une chaîne.' });
      }
      push('reply', reply);
    }
    if (internalNote !== undefined) {
      if (typeof internalNote !== 'string') {
        return res
          .status(400)
          .json({ error: 'Le champ internalNote doit être une chaîne.' });
      }
      push('internal_note', internalNote);
    }

    if (updates.length === 0) {
      const unchanged = await query(
        'SELECT * FROM tickets WHERE id = $1 LIMIT 1',
        [Number(req.params.id)]
      );
      if (unchanged.rows[0] === undefined) {
        return res.status(404).json({ error: 'Ticket introuvable.' });
      }
      return res.json(ticketFromRow(unchanged.rows[0]));
    }

    updates.push('updated_at = NOW()');
    const updated = await query(
      `UPDATE tickets SET ${updates.join(', ')} WHERE id = $${idx} RETURNING *`,
      [...values, Number(req.params.id)]
    );
    if (updated.rows[0] === undefined) {
      return res.status(404).json({ error: 'Ticket introuvable.' });
    }
    res.json(ticketFromRow(updated.rows[0]));
  } catch (err) {
    res
      .status(500)
      .json({ error: 'Erreur lors de la mise à jour du ticket.' });
  }
});

// ---------- Authentification client ----------
// Les clients sont des lignes de la table « users » sans username
// (role 'user') : { id, name, email, provider, password_hash?, pending_code?,
// code_expires_at?, created_at }
// Sessions client en mémoire (indépendantes des sessions admin) :
// token -> { userId, expiresAt }
const CLIENT_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // durée de vie : 7 jours
const QUICK_CODE_TTL_MS = 10 * 60 * 1000; // validité d'un code rapide : 10 min
const clientSessions = new Map();

// Retire les champs sensibles avant d'envoyer un client au front.
function sanitizeUser(row) {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    provider: row.provider,
    role: row.role,
    createdAt: isoOrNull(row.created_at),
  };
}

function createClientSession(user) {
  const token = crypto.randomBytes(32).toString('hex');
  clientSessions.set(token, {
    userId: user.id,
    expiresAt: Date.now() + CLIENT_SESSION_TTL_MS,
  });
  return token;
}

// Récupère le client authentifié à partir du header « Authorization: Bearer <token> ».
async function getClient(req) {
  const header = req.headers['authorization'] || '';
  if (!header.startsWith('Bearer ')) return null;
  const token = header.slice(7);
  const session = clientSessions.get(token);
  if (!session) return null;
  if (Date.now() > session.expiresAt) {
    clientSessions.delete(token);
    return null;
  }
  const result = await query(
    'SELECT * FROM users WHERE id = $1 AND username IS NULL LIMIT 1',
    [session.userId]
  );
  return result.rows[0] || null;
}

// POST /api/auth/request-code — « lien rapide » par e-mail : génère un code à
// 6 chiffres et le renvoie (mode démo — en production, il serait envoyé par
// e-mail via un service de messagerie ; le champ codeWouldBeEmailed vaut false
// tant qu'on est en démo).
app.post('/api/auth/request-code', async (req, res) => {
  try {
    const { email } = req.body || {};
    if (!isValidEmail(email)) {
      return res.status(400).json({ error: 'Adresse e-mail invalide.' });
    }
    const normalizedEmail = String(email).trim().toLowerCase();
    const found = await query(
      'SELECT * FROM users WHERE email = $1 AND username IS NULL LIMIT 1',
      [normalizedEmail]
    );
    const user = found.rows[0];
    if (!user) {
      return res
        .status(404)
        .json({ error: 'Aucun compte pour cet e-mail. Connectez-vous d’abord.' });
    }
    const code = String(Math.floor(100000 + Math.random() * 900000));
    await query(
      'UPDATE users SET pending_code = $1, code_expires_at = $2 WHERE id = $3',
      [code, Date.now() + QUICK_CODE_TTL_MS, user.id]
    );
    if (DEMO_MODE) {
      // Mode démo : le code est renvoyé directement (et affiché côté serveur).
      console.log(`[auth][démo] Code de connexion pour ${normalizedEmail} : ${code}`);
      res.json({ message: 'Code envoyé.', code, codeWouldBeEmailed: false });
    } else {
      // Production : le code ne quitte jamais le serveur (ni réponse, ni log).
      // TODO : l'envoyer par e-mail via un service de messagerie.
      res.json({ message: 'Code envoyé par e-mail.', codeWouldBeEmailed: true });
    }
  } catch (err) {
    res.status(500).json({ error: 'Erreur lors de l’envoi du code.' });
  }
});

// POST /api/auth/login — connexion / inscription rapide par e-mail.
// Modes acceptés :
//  - { email, password } : mot de passe (obligatoire si le compte en a un) ;
//  - { email, code }     : code rapide obtenu via /api/auth/request-code ;
//  - { email } seul      : si le compte existe sans mot de passe (créé via
//    OAuth), connexion directe ; sinon inscription rapide (mot de passe
//    optionnel, min. 6 caractères s'il est fourni).
// Réponse : { token, user: { id, email, name, provider, createdAt } }
app.post('/api/auth/login', async (req, res) => {
  try {
    const { email, name, password, code } = req.body || {};
    if (!isValidEmail(email)) {
      return res.status(400).json({ error: 'Adresse e-mail invalide.' });
    }
    if (
      password !== undefined &&
      (typeof password !== 'string' || password.length > 128)
    ) {
      return res.status(400).json({ error: 'Mot de passe invalide.' });
    }
    if (name !== undefined && typeof name !== 'string') {
      return res
        .status(400)
        .json({ error: 'Le champ name doit être une chaîne.' });
    }
    if (code !== undefined && (typeof code !== 'string' || !/^\d{6}$/.test(code))) {
      return res.status(400).json({ error: 'Code invalide.' });
    }
    const normalizedEmail = String(email).trim().toLowerCase();

    const found = await query(
      'SELECT * FROM users WHERE email = $1 AND username IS NULL LIMIT 1',
      [normalizedEmail]
    );
    let user = found.rows[0];

    // 1) Code rapide : doit correspondre au code en attente et non expiré.
    if (code) {
      if (
        !user ||
        !user.pending_code ||
        Date.now() > Number(user.code_expires_at || 0) ||
        !safeCompare(String(code), user.pending_code)
      ) {
        return res.status(401).json({ error: 'Code invalide ou expiré.' });
      }
      await query(
        'UPDATE users SET pending_code = NULL, code_expires_at = NULL WHERE id = $1',
        [user.id]
      );
    } else if (user && user.password_hash) {
      // 2) Compte avec mot de passe : vérification obligatoire.
      if (!password || !verifyPassword(password, user.password_hash)) {
        return res.status(401).json({ error: 'Mot de passe incorrect.' });
      }
    } else if (!user && !password) {
      return res.status(400).json({
        error:
          'Nouveau compte : mot de passe requis (ou utilisez un code rapide).',
      });
    }
    // else : compte existant sans mot de passe (OAuth) → connexion directe,
    // ou inscription rapide avec mot de passe fourni.

    // Inscription rapide si le client n’existe pas encore.
    if (!user) {
      if (password && String(password).length < 6) {
        return res.status(400).json({
          error: 'Le mot de passe doit contenir au moins 6 caractères.',
        });
      }
      const inserted = await query(
        `INSERT INTO users (email, name, password_hash, provider)
         VALUES ($1, $2, $3, 'email') RETURNING *`,
        [
          normalizedEmail,
          String(name || '').trim() || normalizedEmail.split('@')[0],
          password ? hashPassword(password) : null,
        ]
      );
      user = inserted.rows[0];
    } else if (name && name !== user.name) {
      await query('UPDATE users SET name = $1 WHERE id = $2', [
        String(name).trim(),
        user.id,
      ]);
      user.name = String(name).trim();
    }

    const token = createClientSession(user);
    res.json({ token, user: sanitizeUser(user) });
  } catch (err) {
    res.status(500).json({ error: 'Erreur lors de la connexion.' });
  }
});

// POST /api/auth/oauth — connexion Google / Apple.
// Mode démo (local) : { provider: 'google'|'apple', email, name } suffit ;
// le compte est créé/simulé sans appel externe.
// Préparation production : si GOOGLE_CLIENT_ID / APPLE_CLIENT_ID sont définis
// dans .env et qu’un idToken est fourni, le vérifier auprès de Google
// (https://oauth2.googleapis.com/tokeninfo?id_token=...) / Apple avant de
// créer la session (TODO : brancher les vraies clés plus tard).
const OAUTH_PROVIDERS = ['google', 'apple'];

app.post('/api/auth/oauth', async (req, res) => {
  try {
    const { provider, email, name, idToken } = req.body || {};
    if (!OAUTH_PROVIDERS.includes(provider)) {
      return res
        .status(400)
        .json({ error: 'Fournisseur invalide. Utilisez google ou apple.' });
    }

    // Mode réel (préparé) : vérification de l’idToken côté fournisseur.
    const hasRealKeys =
      (provider === 'google' && process.env.GOOGLE_CLIENT_ID) ||
      (provider === 'apple' && process.env.APPLE_CLIENT_ID);
    if (hasRealKeys) {
      if (!idToken) {
        return res.status(400).json({
          error: 'idToken requis pour la connexion OAuth réelle.',
        });
      }
      // TODO : vérifier l’idToken (signature + audience) avant la suite.
    } else if (!DEMO_MODE) {
      // Production sans clés OAuth configurées : la simulation est interdite.
      return res.status(503).json({
        error: 'Connexion OAuth non configurée côté serveur.',
      });
    }

    if (!isValidEmail(email)) {
      return res.status(400).json({ error: 'Adresse e-mail invalide.' });
    }
    const normalizedEmail = String(email).trim().toLowerCase();

    const found = await query(
      'SELECT * FROM users WHERE email = $1 AND username IS NULL LIMIT 1',
      [normalizedEmail]
    );
    let user = found.rows[0];
    if (!user) {
      const inserted = await query(
        `INSERT INTO users (email, name, provider)
         VALUES ($1, $2, $3) RETURNING *`,
        [
          normalizedEmail,
          String(name || '').trim() || normalizedEmail.split('@')[0],
          provider,
        ]
      );
      user = inserted.rows[0];
    }

    const token = createClientSession(user);
    res.json({ token, user: sanitizeUser(user) });
  } catch (err) {
    res.status(500).json({ error: 'Erreur lors de la connexion OAuth.' });
  }
});

// GET /api/auth/me — renvoie le client connecté à partir du token Bearer.
app.get('/api/auth/me', async (req, res) => {
  const user = await getClient(req);
  if (!user) {
    return res
      .status(401)
      .json({ error: 'Session client invalide ou expirée.' });
  }
  res.json({ user: sanitizeUser(user) });
});

// POST /api/auth/logout — invalide la session client courante.
app.post('/api/auth/logout', (req, res) => {
  const header = req.headers['authorization'] || '';
  if (header.startsWith('Bearer ')) {
    clientSessions.delete(header.slice(7));
  }
  res.json({ message: 'Déconnecté.' });
});

// GET /api/products (optionnel: ?category=Audio)
app.get('/api/products', async (req, res) => {
  try {
    const result = await query('SELECT * FROM products ORDER BY id');
    const products = result.rows.map(productFromRow);
    const { category } = req.query;
    if (category) {
      const filtered = products
        .filter(
          (p) => p.category.toLowerCase() === String(category).toLowerCase()
        )
        .map(normalizeSaleFields);
      return res.json(filtered);
    }
    res.json(products.map(normalizeSaleFields));
  } catch (err) {
    // Journalise l'erreur complète côté serveur (stack incluse) pour
    // faciliter le diagnostic en production, sans fuite de détails client.
    console.error(
      '[products] Échec de lecture du catalogue :',
      err && err.stack ? err.stack : err
    );
    res.status(500).json({ error: "Impossible de lire les produits." });
  }
});

// GET /api/products/:id
app.get('/api/products/:id', async (req, res) => {
  try {
    const result = await query('SELECT * FROM products WHERE id = $1 LIMIT 1', [
      Number(req.params.id),
    ]);
    const product = result.rows[0];
    if (!product) return res.status(404).json({ error: 'Produit introuvable.' });
    res.json(normalizeSaleFields(productFromRow(product)));
  } catch (err) {
    res.status(500).json({ error: "Impossible de lire le produit." });
  }
});

// POST /api/products (ajoute un nouveau produit — réservé à l'admin)
app.post('/api/products', requireAdmin, async (req, res) => {
  try {
    const { name, category, price, image, description, stock, variants, images } =
      req.body || {};
    if (
      !name ||
      !category ||
      typeof price !== 'number' ||
      !Number.isFinite(price) ||
      price <= 0
    ) {
      return res.status(400).json({
        error: "Champs requis : name, category et un price valide (> 0).",
      });
    }

    // Variantes et galerie d'images (facultatives) : tableau [{ name,
    // colorHex, price, stock, image }] et [url, …]. Absentes ou invalides
    // → tableau vide (le produit utilise price/stock/image de base).
    const safeVariants =
      sanitizeVariants(variants === undefined ? [] : variants) || [];
    const safeImages =
      sanitizeImages(images === undefined ? [] : images) || [];
    if (variants !== undefined && (!Array.isArray(variants) || safeVariants.length !== variants.length)) {
      return res.status(400).json({
        error:
          'Variantes invalides : chaque variante requiert un name et un price > 0.',
      });
    }
    if (images !== undefined && !Array.isArray(images)) {
      return res
        .status(400)
        .json({ error: 'images doit être un tableau d’URLs.' });
    }

    const inserted = await query(
      `INSERT INTO products
         (name, category, price, image, description, stock, on_sale, discount_percent, variants, images)
       VALUES ($1, $2, $3, $4, $5, $6, FALSE, 0, $7::jsonb, $8::jsonb) RETURNING *`,
      [
        name,
        category,
        Math.round(price * 100) / 100,
        image ||
          'https://images.unsplash.com/photo-1526304640581-d334cdbbf45e?auto=format&fit=crop&w=600&q=80',
        description || '',
        Math.max(0, Math.floor(Number(stock) || 0)),
        JSON.stringify(safeVariants),
        JSON.stringify(safeImages),
      ]
    );
    res.status(201).json(normalizeSaleFields(productFromRow(inserted.rows[0])));
  } catch (err) {
    res.status(500).json({ error: "Erreur lors de l'ajout du produit." });
  }
});

// PUT /api/products/:id (modifie un produit — réservé à l'admin)
app.put('/api/products/:id', requireAdmin, async (req, res) => {
  try {
    const found = await query('SELECT * FROM products WHERE id = $1 LIMIT 1', [
      Number(req.params.id),
    ]);
    const row = found.rows[0];
    if (!row) return res.status(404).json({ error: 'Produit introuvable.' });
    const product = normalizeSaleFields(productFromRow(row));

    const { name, category, price, image, description, stock, onSale, discountPercent, variants, images } =
      req.body || {};

    // Construction dynamique de l'UPDATE (seuls les champs fournis).
    const updates = [];
    const values = [];
    let idx = 1;
    const push = (column, value) => {
      updates.push(`${column} = $${idx++}`);
      values.push(value);
    };

    // Champs optionnels : on ne met à jour que ceux fournis,
    // mais si un price est envoyé il doit rester valide.
    if (price !== undefined) {
      const parsedPrice = Number(price);
      if (!Number.isFinite(parsedPrice) || parsedPrice <= 0) {
        return res.status(400).json({ error: 'Le prix doit être un nombre valide (> 0).' });
      }
      product.price = Math.round(parsedPrice * 100) / 100;
      push('price', product.price);
    }
    if (name !== undefined) { product.name = name; push('name', name); }
    if (category !== undefined) { product.category = category; push('category', category); }
    if (image !== undefined) { product.image = image; push('image', image); }
    if (description !== undefined) { product.description = description; push('description', description); }
    if (stock !== undefined) {
      product.stock = Math.max(0, Math.floor(Number(stock) || 0));
      push('stock', product.stock);
    }

    // Variantes (couleurs : nom, hex, prix, stock, image) et galerie
    // d'images (angles de vue) : champs optionnels, mis à jour seulement
    // s'ils sont fournis. Absents → conservation des valeurs existantes
    // (rétrocompatibilité avec les anciens clients de l'API).
    if (variants !== undefined) {
      const safeVariants = sanitizeVariants(variants);
      if (safeVariants === null || safeVariants.length !== variants.length) {
        return res.status(400).json({
          error:
            'Variantes invalides : tableau attendu, chaque variante requiert un name et un price > 0.',
        });
      }
      push('variants', JSON.stringify(safeVariants));
    }
    if (images !== undefined) {
      const safeImages = sanitizeImages(images);
      if (safeImages === null) {
        return res
          .status(400)
          .json({ error: 'images doit être un tableau d’URLs.' });
      }
      push('images', JSON.stringify(safeImages));
    }

    // Champs « solde » : onSale (booléen) et discountPercent (entier 0-99).
    if (onSale !== undefined) {
      if (typeof onSale !== 'boolean') {
        return res
          .status(400)
          .json({ error: 'Le champ onSale doit être un booléen.' });
      }
      product.onSale = onSale;
      push('on_sale', onSale);
    }
    if (discountPercent !== undefined) {
      const pct = Number(discountPercent);
      if (!Number.isInteger(pct) || pct < 0 || pct > 99) {
        return res
          .status(400)
          .json({ error: 'discountPercent doit être un entier entre 0 et 99.' });
      }
      product.discountPercent = pct;
      push('discount_percent', pct);
    }
    // Cohérence : pas de % de réduction si la solde est désactivée.
    if (!product.onSale) {
      product.discountPercent = 0;
      push('discount_percent', 0);
    }

    // Horodatage : toute modification du produit rafraîchit updatedAt.
    const updated = await query(
      `UPDATE products SET ${updates.length > 0 ? updates.join(', ') + ', ' : ''}updated_at = NOW()
       WHERE id = $${idx} RETURNING *`,
      [...values, Number(req.params.id)]
    );
    res.json(normalizeSaleFields(productFromRow(updated.rows[0])));
  } catch (err) {
    res.status(500).json({ error: "Erreur lors de la modification du produit." });
  }
});

// DELETE /api/products/:id (supprime un produit — réservé à l'admin)
app.delete('/api/products/:id', requireAdmin, async (req, res) => {
  try {
    const deleted = await query('DELETE FROM products WHERE id = $1', [
      Number(req.params.id),
    ]);
    if (deleted.rowCount === 0) {
      return res.status(404).json({ error: 'Produit introuvable.' });
    }
    res.json({ message: 'Produit supprimé.' });
  } catch (err) {
    // Violation de clé étrangère : le produit figure dans des commandes.
    if (err && err.code === '23503') {
      return res.status(409).json({
        error:
          'Impossible de supprimer ce produit : il est référencé dans une ou plusieurs commandes.',
      });
    }
    res.status(500).json({ error: 'Erreur lors de la suppression du produit.' });
  }
});

// ---------- Commandes (lecture PostgreSQL) ----------
// Convertit une ligne « orders » (+ ses order_items) en objet commande
// attendu par le front et par services/mailer.js.
function orderFromRow(row, items) {
  const order = {
    id: row.id,
    orderNumber: row.order_number,
    customer:
      row.shipping_address && typeof row.shipping_address === 'object'
        ? row.shipping_address
        : null,
    items: (items || []).map((it) => {
      const item = {
        id: it.product_id,
        name: it.product_name,
        price: Number(it.unit_price),
        quantity: it.quantity,
      };
      if (it.color) item.color = it.color;
      return item;
    }),
    total: Number(row.total_amount),
    status: row.status,
    createdAt: isoOrNull(row.created_at),
  };
  if (row.user_id !== null && row.user_id !== undefined) order.userId = row.user_id;
  if (row.email) order.email = row.email;
  if (row.payment_method) order.paymentMethod = row.payment_method;
  if (row.tracking_number) order.trackingNumber = row.tracking_number;
  if (row.estimated_delivery) order.estimatedDelivery = isoOrNull(row.estimated_delivery);
  if (row.status_updated_at) order.statusUpdatedAt = isoOrNull(row.status_updated_at);
  return normalizeOrderStatus(order);
}

// Charge les commandes (filtre SQL optionnel) avec leurs articles,
// de la plus récente à la plus ancienne.
async function loadOrdersWithItems(whereSql, params) {
  const ordersResult = await query(
    `SELECT * FROM orders ${whereSql || ''} ORDER BY created_at DESC, id DESC`,
    params || []
  );
  const orderIds = ordersResult.rows.map((o) => o.id);
  const itemsByOrder = new Map();
  if (orderIds.length > 0) {
    const itemsResult = await query(
      'SELECT * FROM order_items WHERE order_id = ANY($1) ORDER BY id',
      [orderIds]
    );
    for (const item of itemsResult.rows) {
      if (!itemsByOrder.has(item.order_id)) itemsByOrder.set(item.order_id, []);
      itemsByOrder.get(item.order_id).push(item);
    }
  }
  return ordersResult.rows.map((o) => orderFromRow(o, itemsByOrder.get(o.id) || []));
}

// GET /api/orders — route protégée :
// - staff (superadmin ou permission « sales ») : toutes les commandes ;
// - client authentifié (Bearer) : uniquement ses propres commandes ;
// - sans session valide : 401.
app.get('/api/orders', async (req, res) => {
  try {
    const session = await getSession(req);
    const isStaff =
      !!session &&
      (session.role === 'superadmin' ||
        (Array.isArray(session.permissions) &&
          session.permissions.includes('sales')));
    if (isStaff) {
      return res.json(await loadOrdersWithItems());
    }
    const client = await getClient(req);
    if (!client) {
      return res
        .status(401)
        .json({ error: 'Authentification requise pour consulter les commandes.' });
    }
    const orders = await loadOrdersWithItems(
      'WHERE user_id = $1 OR LOWER(email) = LOWER($2)',
      [client.id, client.email]
    );
    res.json(orders);
  } catch (err) {
    res.status(500).json({ error: "Impossible de lire les commandes." });
  }
});

// GET /api/orders/my-orders — espace client : commandes du client connecté,
// triées de la plus récente à la plus ancienne. Réservé aux clients
// authentifiés (Bearer) : sans token valide → 401.
app.get('/api/orders/my-orders', async (req, res) => {
  try {
    const client = await getClient(req);
    if (!client) {
      return res
        .status(401)
        .json({ error: 'Authentification requise pour consulter vos commandes.' });
    }
    const orders = await loadOrdersWithItems(
      'WHERE user_id = $1 OR LOWER(email) = LOWER($2)',
      [client.id, client.email]
    );
    res.json(orders);
  } catch (err) {
    res.status(500).json({ error: 'Impossible de lire vos commandes.' });
  }
});

// GET /api/orders/:id — détail d'une commande.
// Accessible uniquement : au client propriétaire de la commande (userId ou
// e-mail du checkout) ou au staff (superadmin / permission « sales »).
app.get('/api/orders/:id', async (req, res) => {
  try {
    const session = await getSession(req);
    const isStaff =
      !!session &&
      (session.role === 'superadmin' ||
        (Array.isArray(session.permissions) &&
          session.permissions.includes('sales')));
    const client = await getClient(req);
    if (!isStaff && !client) {
      return res
        .status(401)
        .json({ error: 'Authentification requise pour consulter cette commande.' });
    }

    const orders = await loadOrdersWithItems('WHERE id = $1', [
      Number(req.params.id),
    ]);
    const order = orders[0];
    if (!order) return res.status(404).json({ error: 'Commande introuvable.' });

    if (
      !isStaff &&
      order.userId !== client.id &&
      !(order.customer &&
        String(order.customer.email || '').toLowerCase() === client.email)
    ) {
      return res
        .status(403)
        .json({ error: 'Cette commande ne vous appartient pas.' });
    }
    res.json(order);
  } catch (err) {
    res.status(500).json({ error: 'Impossible de lire cette commande.' });
  }
});

// PUT /api/orders/:id/status — modification du statut d'une commande par le
// staff (superadmin ou permission « sales ») depuis l'espace admin.
// Champs : status (requis, statut officiel), trackingNumber (facultatif,
// généré automatiquement « TRK-YYYY-XXXX » si le passage à « Expédiée » n'en
// fournit pas), estimatedDelivery (facultatif, date ISO).
// La mise à jour est immédiatement visible dans le suivi de l'espace client.
app.put('/api/orders/:id/status', requirePermission('sales'), async (req, res) => {
  try {
    const found = await query('SELECT * FROM orders WHERE id = $1 LIMIT 1', [
      Number(req.params.id),
    ]);
    const row = found.rows[0];
    if (!row) return res.status(404).json({ error: 'Commande introuvable.' });

    const { status, trackingNumber, estimatedDelivery } = req.body || {};
    if (!ORDER_STATUSES.includes(status)) {
      return res.status(400).json({
        error: `Statut invalide. Valeurs possibles : ${ORDER_STATUSES.join(', ')}.`,
      });
    }

    // Numéro de suivi : saisie libre bornée, ou génération automatique à
    // l'expédition si aucun numéro n'est fourni.
    let tracking = row.tracking_number;
    if (trackingNumber !== undefined) {
      tracking = boundedText(trackingNumber, 60) || null;
    }
    if (status === 'Expédiée' && !tracking) {
      tracking = generateTrackingNumber();
    }

    let estimated = row.estimated_delivery;
    if (estimatedDelivery !== undefined) {
      const parsed = new Date(estimatedDelivery);
      if (Number.isNaN(parsed.getTime())) {
        return res.status(400).json({ error: 'estimatedDelivery invalide (ISO attendu).' });
      }
      estimated = parsed;
    }

    await query(
      `UPDATE orders
       SET status = $1, tracking_number = $2, estimated_delivery = $3, status_updated_at = NOW()
       WHERE id = $4`,
      [status, tracking, estimated, Number(req.params.id)]
    );

    const orders = await loadOrdersWithItems('WHERE id = $1', [
      Number(req.params.id),
    ]);
    res.json(orders[0]);
  } catch (err) {
    res.status(500).json({ error: 'Erreur lors de la mise à jour du statut.' });
  }
});

// ---------- Cycle de vie des commandes (suivi client) ----------
// Statuts officiels d'une commande. Ordre d'avancement :
// 'En attente' → 'En cours de traitement' → 'Expédiée' → 'Livrée',
// avec 'Annulée' comme issue alternative.
const ORDER_STATUSES = [
  'En attente',
  'En cours de traitement',
  'Expédiée',
  'Livrée',
  'Annulée',
];

// Anciens statuts (avant le passage au suivi client) : 'confirmed' était
// attribué à chaque commande. Ils sont normalisés à la lecture pour que
// l'espace client et l'admin affichent toujours un statut officiel.
const LEGACY_ORDER_STATUSES = {
  confirmed: 'En cours de traitement',
  pending: 'En attente',
};

// Normalise le statut d'une commande en place (ancien statut → statut officiel).
function normalizeOrderStatus(order) {
  if (order && LEGACY_ORDER_STATUSES[order.status]) {
    order.status = LEGACY_ORDER_STATUSES[order.status];
  }
  return order;
}

// Génère un numéro de suivi transporteur lisible : « TRK-2026-XXXX ».
function generateTrackingNumber() {
  const year = new Date().getFullYear();
  return `TRK-${year}-${String(Math.floor(1000 + Math.random() * 9000))}`;
}

// Délai de livraison estimé affiché dans le suivi : 4 jours après la commande.
const ESTIMATED_DELIVERY_DAYS = 4;

// Moyens de paiement autorisés à la commande (page checkout).
// Les anciens moyens (amex, bancontact, mb_way) sont volontairement rejetés.
const ALLOWED_PAYMENT_METHODS = ['apple_pay', 'google_pay', 'klarna', 'card'];

// Génère un numéro de commande unique et lisible : « TS-2026-XXXX »
// (XXXX = 4 chiffres aléatoires). On boucle jusqu'à obtenir un numéro
// non présent parmi les commandes existantes (collision très improbable).
async function generateOrderNumber() {
  const year = new Date().getFullYear();
  const result = await query('SELECT order_number FROM orders');
  const used = new Set(result.rows.map((r) => r.order_number).filter(Boolean));
  let candidate;
  do {
    const suffix = String(Math.floor(1000 + Math.random() * 9000)); // 1000-9999
    candidate = `TS-${year}-${suffix}`;
  } while (used.has(candidate));
  return candidate;
}

// POST /api/orders
app.post('/api/orders', async (req, res) => {
  try {
    const { items, customer, paymentMethod } = req.body || {};

    // Validation du moyen de paiement : facultatif (tolérance aux anciens
    // clients), mais si présent il doit appartenir à la liste autorisée.
    let safePaymentMethod = null;
    if (paymentMethod !== undefined && paymentMethod !== null && paymentMethod !== '') {
      if (typeof paymentMethod !== 'string' ||
          !ALLOWED_PAYMENT_METHODS.includes(paymentMethod.trim().toLowerCase())) {
        return res.status(400).json({ error: 'Zahlungsmethode nicht unterstützt.' });
      }
      safePaymentMethod = paymentMethod.trim().toLowerCase();
    }
    if (!Array.isArray(items) || items.length === 0 || items.length > 100) {
      return res
        .status(400)
        .json({ error: "La commande doit contenir entre 1 et 100 articles." });
    }

    // Validation stricte des articles : id entier positif, quantité entière 1-99.
    for (const item of items) {
      const productId = Number(item && item.id);
      const qty = Number(item && item.quantity);
      if (!Number.isInteger(productId) || productId <= 0) {
        return res.status(400).json({ error: 'Identifiant de produit invalide.' });
      }
      if (!Number.isInteger(qty) || qty < 1 || qty > 99) {
        return res
          .status(400)
          .json({ error: 'Quantité invalide (entier entre 1 et 99).' });
      }
    }

    // Validation stricte du client (facultatif, mais typé et borné).
    let safeCustomer = null;
    if (customer !== undefined && customer !== null) {
      if (typeof customer !== 'object' || Array.isArray(customer)) {
        return res.status(400).json({ error: 'Champ customer invalide.' });
      }
      const email = customer.email ? String(customer.email).trim() : '';
      if (email && !isValidEmail(email)) {
        return res.status(400).json({ error: 'Adresse e-mail invalide.' });
      }
      safeCustomer = {
        name: boundedText(customer.name, 200),
        firstName: boundedText(customer.firstName, 100),
        lastName: boundedText(customer.lastName, 100),
        email: email.toLowerCase(),
        address: boundedText(customer.address, 500),
        apartment: boundedText(customer.apartment, 100),
        postalCode: boundedText(customer.postalCode, 20),
        city: boundedText(customer.city, 100),
        country: boundedText(customer.country, 100),
        phone: boundedText(customer.phone, 50),
      };
    }

    // Lecture des produits en base (requête paramétrée).
    const productIds = items.map((it) => Number(it.id));
    const productsResult = await query(
      'SELECT * FROM products WHERE id = ANY($1)',
      [productIds]
    );
    const productsById = new Map(productsResult.rows.map((p) => [p.id, p]));
    const orderItems = [];

    for (const item of items) {
      const product = productsById.get(Number(item.id));
      if (!product) {
        return res
          .status(400)
          .json({ error: `Produit introuvable (id: ${item.id}).` });
      }
      const quantity = Number(item.quantity); // déjà validé ci-dessus
      if (product.stock < quantity) {
        return res.status(400).json({
          error: `Stock insuffisant pour « ${product.name} » (disponible: ${product.stock}).`,
        });
      }
      const orderItem = {
        id: product.id,
        name: product.name,
        price: effectivePrice(productFromRow(product)), // prix soldé si solde active
        quantity,
      };
      // Couleur choisie (variante) transmise par le front ; tolérante aux
      // anciennes commandes sans ce champ.
      if (item.color) orderItem.color = String(item.color).slice(0, 50);
      orderItems.push(orderItem);
    }

    const total = orderItems.reduce(
      (sum, it) => sum + it.price * it.quantity,
      0
    );

    const client = await getClient(req);
    const orderNumber = await generateOrderNumber();
    const createdAt = new Date();
    // Date de livraison estimée affichée dans le suivi client (checkout).
    const estimatedDelivery = new Date(
      createdAt.getTime() + ESTIMATED_DELIVERY_DAYS * 24 * 60 * 60 * 1000
    );

    // Transaction PostgreSQL : insertion de la commande, de ses articles,
    // puis décrément du stock (conditionnel : jamais de stock négatif,
    // même en cas de requêtes simultanées).
    const dbClient = await pool.connect();
    let insertedOrder;
    try {
      await dbClient.query('BEGIN');

      const orderResult = await dbClient.query(
        `INSERT INTO orders
           (order_number, user_id, email, shipping_address, payment_method,
            total_amount, status, estimated_delivery)
         VALUES ($1, $2, $3, $4::jsonb, $5, $6, 'En cours de traitement', $7)
         RETURNING *`,
        [
          orderNumber,
          client ? client.id : null,
          safeCustomer ? String(safeCustomer.email || '') : '',
          safeCustomer ? JSON.stringify(safeCustomer) : null,
          safePaymentMethod,
          Math.round(total * 100) / 100,
          estimatedDelivery,
        ]
      );
      insertedOrder = orderResult.rows[0];

      for (const it of orderItems) {
        await dbClient.query(
          `INSERT INTO order_items
             (order_id, product_id, product_name, quantity, unit_price, color)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [
            insertedOrder.id,
            it.id,
            it.name,
            it.quantity,
            it.price,
            it.color || null,
          ]
        );
        const stockResult = await dbClient.query(
          `UPDATE products SET stock = stock - $1, updated_at = NOW()
           WHERE id = $2 AND stock >= $1`,
          [it.quantity, it.id]
        );
        if (stockResult.rowCount === 0) {
          const stockErr = new Error(
            `Stock insuffisant pour « ${it.name} ».`
          );
          stockErr.statusCode = 400;
          throw stockErr;
        }
      }

      await dbClient.query('COMMIT');
    } catch (txErr) {
      await dbClient.query('ROLLBACK').catch(() => {});
      if (txErr && txErr.statusCode === 400) {
        return res.status(400).json({ error: txErr.message });
      }
      throw txErr;
    } finally {
      dbClient.release();
    }

    // Objet commande au format attendu par le front (et le mailer).
    const order = orderFromRow(
      insertedOrder,
      orderItems.map((it) => ({
        product_id: it.id,
        product_name: it.name,
        unit_price: it.price,
        quantity: it.quantity,
        color: it.color || null,
      }))
    );

    res.status(201).json(order);

    // E-mail de confirmation : strictement non-bloquant. L'e-mail est envoyé
    // après la réponse HTTP ; en cas d'échec Resend (clé non configurée,
    // API injoignable…), la commande reste validée et l'écran de
    // confirmation s'affiche quand même — seule la console en est informée.
    // Le mailer journalise lui-même « [MAIL] Envoi Resend vers … » et
    // « [MAIL ERROR] ».
    Promise.resolve()
      .then(() => sendOrderConfirmationEmail(order))
      .catch((mailErr) => {
        console.error(
          '[orders] E-mail de confirmation non envoyé :',
          mailErr && mailErr.message ? mailErr.message : mailErr
        );
      });
  } catch (err) {
    res.status(500).json({ error: 'Erreur lors de la création de la commande.' });
  }
});

// GET /checkout — alias sans extension de la page de commande.
// checkout.html reste aussi accessible via /checkout.html (service statique),
// ce qui évite toute erreur 404 quel que soit le lien utilisé par le front.
app.get('/checkout', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'checkout.html'));
});

// Alias sans extension des pages statiques publiques.
// Les versions .html restent servies par express.static (aucun 404 quel que
// soit le lien utilisé par le front).
const STATIC_PAGE_ALIASES = {
  '/reviews': 'reviews.html',
  '/livraison': 'livraison.html',
  '/paiement-securise': 'paiement-securise.html',
  '/retours': 'retours.html',
  '/confirmation': 'confirmation.html',
  '/account': 'account.html',
};
Object.entries(STATIC_PAGE_ALIASES).forEach(([route, file]) => {
  app.get(route, (req, res) => {
    res.sendFile(path.join(__dirname, 'public', file));
  });
});

// Démarrage : initialise le schéma PostgreSQL (création des tables si
// besoin + seed du catalogue et du compte admin), puis écoute le port.
initDb()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`Serveur TechShop démarré sur http://localhost:${PORT}`);
    });
  })
  .catch((err) => {
    console.error(
      '[db] Initialisation PostgreSQL impossible :',
      err && err.stack ? err.stack : err
    );
    process.exit(1);
  });
