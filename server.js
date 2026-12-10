const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

// Charge les variables d'environnement depuis le fichier .env à la racine
// (ADMIN_KEY, PORT, SMTP_…). Ce fichier est ignoré par git (voir .gitignore).
require('dotenv').config();

// Service d'envoi d'e-mails transactionnels (confirmation de commande).
const { sendOrderConfirmationEmail } = require('./services/mailer');

const app = express();
const PORT = process.env.PORT || 3000;

// Mode démo : actif tant que NODE_ENV n'est pas « production ».
// En production : les codes d'authentification ne sont jamais renvoyés au
// client ni loggés (envoi par e-mail à brancher), et l'OAuth simulé est
// désactivé tant que de vraies clés client ne sont pas configurées.
const DEMO_MODE = process.env.NODE_ENV !== 'production';

const DATA_DIR = path.join(__dirname, 'data');
const PRODUCTS_FILE = path.join(DATA_DIR, 'products.json');
const ORDERS_FILE = path.join(DATA_DIR, 'orders.json');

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

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function writeJson(file, data) {
  fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf8');
}

// Garantit la présence du dossier data/ et de ses fichiers de données.
// En Docker/production, data/ peut être absent (volume non monté, système
// de fichiers éphémère type Render) : sans ce garde, la lecture du
// catalogue échouerait avec une erreur ENOENT (500 → « Impossible de
// charger le catalogue »). Le catalogue « peuplé » est fourni par l'image
// (.dockerignore réinclut data/products.json) ; ce garde ne crée que le
// fichier vide en dernier recours. Même convention que ensureAdminsFile().
function ensureDataFiles() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(PRODUCTS_FILE)) {
    writeJson(PRODUCTS_FILE, []);
  }
  if (!fs.existsSync(ORDERS_FILE)) {
    writeJson(ORDERS_FILE, []);
  }
}
// Ne jamais faire planter le démarrage si data/ ne peut pas être écrit
// (ex. système de fichiers en lecture seule) : la route /api/products
// renverra alors une erreur propre et la stack sera journalisée.
try {
  ensureDataFiles();
} catch (err) {
  console.error('[data] Impossible de préparer data/ au démarrage :', err);
}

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

// Horodatage des produits (utilisé par le tri « Date » / « Dernière mise à jour ») :
// - createdAt : date de création ISO (figée à la première occurrence)
// - updatedAt : date de dernière mise à jour ISO
// Les produits existants sans ces champs reçoivent une valeur par défaut
// (epoch Unix) de façon paresseuse à la première lecture, puis le fichier
// est réécrit une seule fois pour persister la migration.
const LEGACY_TIMESTAMP = new Date(0).toISOString();

function ensureTimestamps(products) {
  let migrated = false;
  for (const p of products) {
    if (!p.createdAt) {
      p.createdAt = LEGACY_TIMESTAMP;
      migrated = true;
    }
    if (!p.updatedAt) {
      p.updatedAt = p.createdAt;
      migrated = true;
    }
  }
  return migrated;
}

// Lecture des produits avec garantie d'horodatage + persistance de la migration.
// Tolérant aux fichiers absents ou corrompus : au lieu de propager une
// exception (500 sur /api/products), on journalise l'erreur détaillée et on
// retombe sur un catalogue vide pour que la boutique reste consultable.
function readProductsWithTimestamps() {
  let products;
  try {
    products = readJson(PRODUCTS_FILE);
  } catch (err) {
    console.error(
      '[products] Fichier illisible ou JSON invalide (%s) : %s',
      PRODUCTS_FILE,
      err && err.stack ? err.stack : err
    );
    return [];
  }
  if (!Array.isArray(products)) {
    console.error('[products] Contenu inattendu (pas un tableau) :', PRODUCTS_FILE);
    return [];
  }
  if (ensureTimestamps(products)) {
    writeJson(PRODUCTS_FILE, products);
  }
  return products;
}

// Comparaison en temps constant (évite les attaques temporelles sur la clé).
function safeCompare(a, b) {
  const bufA = Buffer.from(String(a), 'utf8');
  const bufB = Buffer.from(String(b), 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

// Middleware : protège les routes d'écriture des produits (POST/PUT/DELETE).
// 1) Session Bearer : Super Admin (tous droits) ou compte avec la permission
//    « products » (attribuée par le Super Admin depuis l'onglet Équipe & Accès).
// 2) Repli (compat) : clé admin envoyée par le front dans le header
//    "x-admin-key", comparée à process.env.ADMIN_KEY (fichier .env).
function requireAdmin(req, res, next) {
  const session = getSession(req);
  if (
    session &&
    (session.role === 'superadmin' ||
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
// Comptes stockés dans data/admins.json :
// { id, username, passwordHash: "salt:hash" (scrypt), role, permissions, active }
// Le Super Admin principal reste défini via ADMIN_KEY dans le fichier .env
// et possède toutes les permissions par défaut.
const ADMINS_FILE = path.join(DATA_DIR, 'admins.json');
const VALID_ROLES = ['superadmin', 'admin', 'support'];
const VALID_PERMISSIONS = ['products', 'sales', 'support'];
const SESSION_TTL_MS = 8 * 60 * 60 * 1000; // durée de vie d'une session : 8 h

// Sessions en mémoire : token -> { accountId, role, permissions, expiresAt }
const sessions = new Map();

function ensureAdminsFile() {
  if (!fs.existsSync(ADMINS_FILE)) {
    writeJson(ADMINS_FILE, []);
  }
}

function readAdmins() {
  try {
    return readJson(ADMINS_FILE);
  } catch (err) {
    return [];
  }
}

// Hachage scrypt avec sel aléatoire → « selHex:hashHex »
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  const parts = String(stored || '').split(':');
  if (parts.length !== 2) return false;
  const candidate = crypto.scryptSync(String(password), parts[0], 64);
  const expected = Buffer.from(parts[1], 'hex');
  if (candidate.length !== expected.length) return false;
  return crypto.timingSafeEqual(candidate, expected);
}

// Retire le hash de mot de passe avant de renvoyer un compte au front.
function sanitizeAdmin(admin) {
  const { passwordHash, ...safe } = admin;
  return safe;
}

function createSession(account) {
  const token = crypto.randomBytes(32).toString('hex');
  sessions.set(token, {
    accountId: account.id ?? 'superadmin',
    role: account.role,
    permissions: account.permissions || [],
    expiresAt: Date.now() + SESSION_TTL_MS,
  });
  return token;
}

// Récupère la session valide à partir du header « Authorization: Bearer <token> ».
function getSession(req) {
  const header = req.headers['authorization'] || '';
  if (!header.startsWith('Bearer ')) return null;
  const token = header.slice(7);
  const session = sessions.get(token);
  if (!session) return null;
  if (Date.now() > session.expiresAt) {
    sessions.delete(token);
    return null;
  }
  return session;
}
// POST /api/admin/login — connexion par identifiants (petits comptes)
// ou par clé Super Admin (ADMIN_KEY du fichier .env).
// Réponse : { token, role, permissions, username }
app.post('/api/admin/login', (req, res) => {
  try {
    const { username, password, adminKey } = req.body || {};

    // 1) Super Admin : la clé ADMIN_KEY confère tous les droits.
    const expectedKey = process.env.ADMIN_KEY;
    if (adminKey && expectedKey && safeCompare(adminKey, expectedKey)) {
      const permissions = [...VALID_PERMISSIONS];
      const token = createSession({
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
    ensureAdminsFile();
    const account = readAdmins().find((a) => a.username === username);
    if (
      !account ||
      !account.active ||
      !verifyPassword(password, account.passwordHash)
    ) {
      return res
        .status(401)
        .json({ error: 'Identifiants invalides ou compte désactivé.' });
    }

    const token = createSession(account);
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
function requireAuth(req, res, next) {
  const session = getSession(req);
  if (!session) {
    return res.status(401).json({ error: 'Session invalide ou expirée.' });
  }
  req.session = session;
  next();
}

// Middleware : réservé au Super Admin (session superadmin ou clé x-admin-key).
function requireSuperAdmin(req, res, next) {
  const session = getSession(req);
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
  return (req, res, next) => {
    const session = getSession(req);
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
app.get('/api/admin/users', requireSuperAdmin, (req, res) => {
  try {
    ensureAdminsFile();
    res.json(readAdmins().map(sanitizeAdmin));
  } catch (err) {
    res.status(500).json({ error: 'Impossible de lire les comptes.' });
  }
});

// POST /api/admin/users — crée un petit compte avec ses permissions — Super Admin.
app.post('/api/admin/users', requireSuperAdmin, (req, res) => {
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

    ensureAdminsFile();
    const admins = readAdmins();
    if (admins.some((a) => a.username === username)) {
      return res
        .status(409)
        .json({ error: "Ce nom d'utilisateur existe déjà." });
    }

    const account = {
      id: admins.length > 0 ? Math.max(...admins.map((a) => a.id)) + 1 : 1,
      username,
      passwordHash: hashPassword(password),
      role: accountRole,
      permissions: perms,
      active: true,
      createdAt: new Date().toISOString(),
    };
    admins.push(account);
    writeJson(ADMINS_FILE, admins);
    res.status(201).json(sanitizeAdmin(account));
  } catch (err) {
    res.status(500).json({ error: "Erreur lors de la création du compte." });
  }
});

// PUT /api/admin/users/:id — modifie permissions / statut actif / mot de passe — Super Admin.
app.put('/api/admin/users/:id', requireSuperAdmin, (req, res) => {
  try {
    const admins = readAdmins();
    const account = admins.find((a) => a.id === Number(req.params.id));
    if (!account) return res.status(404).json({ error: 'Compte introuvable.' });

    const { permissions, active, password, role } = req.body || {};

    if (permissions !== undefined) {
      const perms = sanitizePermissions(permissions);
      if (perms === null) {
        return res
          .status(400)
          .json({ error: 'permissions doit être un tableau de chaînes.' });
      }
      account.permissions = perms;
    }
    if (active !== undefined) {
      if (typeof active !== 'boolean') {
        return res
          .status(400)
          .json({ error: 'Le champ active doit être un booléen.' });
      }
      account.active = active;
    }
    if (role !== undefined && ['admin', 'support'].includes(role)) {
      account.role = role;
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
      account.passwordHash = hashPassword(password);
    }

    writeJson(ADMINS_FILE, admins);
    res.json(sanitizeAdmin(account));
  } catch (err) {
    res
      .status(500)
      .json({ error: 'Erreur lors de la modification du compte.' });
  }
});

// DELETE /api/admin/users/:id — supprime un compte — Super Admin.
app.delete('/api/admin/users/:id', requireSuperAdmin, (req, res) => {
  try {
    const admins = readAdmins();
    const index = admins.findIndex((a) => a.id === Number(req.params.id));
    if (index === -1) return res.status(404).json({ error: 'Compte introuvable.' });

    admins.splice(index, 1);
    writeJson(ADMINS_FILE, admins);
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
// Tickets stockés dans data/tickets.json :
// { id, name, email, subject, message, status, reply, internalNote, createdAt, updatedAt }
const TICKETS_FILE = path.join(DATA_DIR, 'tickets.json');
const TICKET_STATUSES = ['nouveau', 'en_cours', 'résolu'];

function ensureTicketsFile() {
  if (!fs.existsSync(TICKETS_FILE)) {
    writeJson(TICKETS_FILE, []);
  }
}

function readTickets() {
  try {
    return readJson(TICKETS_FILE);
  } catch (err) {
    return [];
  }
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
app.post('/api/support/tickets', (req, res) => {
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

    ensureTicketsFile();
    const tickets = readTickets();
    const ticket = {
      id: Date.now(),
      name: safeName,
      email: String(email).trim().toLowerCase(),
      subject: safeSubject,
      message: safeMessage,
      status: 'nouveau',
      reply: '',
      internalNote: '',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    tickets.push(ticket);
    writeJson(TICKETS_FILE, tickets);
    res.status(201).json(ticket);
  } catch (err) {
    res
      .status(500)
      .json({ error: "Erreur lors de l'ouverture du ticket." });
  }
});

// GET /api/support/tickets — liste des tickets — permission 'support'.
app.get('/api/support/tickets', requirePermission('support'), (req, res) => {
  try {
    ensureTicketsFile();
    res.json(readTickets());
  } catch (err) {
    res.status(500).json({ error: 'Impossible de lire les tickets.' });
  }
});

// PUT /api/support/tickets/:id — met à jour un ticket — permission 'support'.
// Champs modifiables : status ('nouveau'|'en_cours'|'résolu'),
// reply (réponse envoyée au client) et internalNote (note interne).
app.put('/api/support/tickets/:id', requirePermission('support'), (req, res) => {
  try {
    const tickets = readTickets();
    const ticket = tickets.find((t) => t.id === Number(req.params.id));
    if (!ticket) return res.status(404).json({ error: 'Ticket introuvable.' });

    const { status, reply, internalNote } = req.body || {};

    if (status !== undefined) {
      if (!TICKET_STATUSES.includes(status)) {
        return res.status(400).json({
          error: `Statut invalide. Valeurs possibles : ${TICKET_STATUSES.join(', ')}.`,
        });
      }
      ticket.status = status;
    }
    if (reply !== undefined) {
      if (typeof reply !== 'string') {
        return res
          .status(400)
          .json({ error: 'Le champ reply doit être une chaîne.' });
      }
      ticket.reply = reply;
    }
    if (internalNote !== undefined) {
      if (typeof internalNote !== 'string') {
        return res
          .status(400)
          .json({ error: 'Le champ internalNote doit être une chaîne.' });
      }
      ticket.internalNote = internalNote;
    }

    ticket.updatedAt = new Date().toISOString();
    writeJson(TICKETS_FILE, tickets);
    res.json(ticket);
  } catch (err) {
    res
      .status(500)
      .json({ error: 'Erreur lors de la mise à jour du ticket.' });
  }
});

// ---------- Authentification client ----------
// Clients stockés dans data/users.json :
// { id, email, name, provider ('email'|'google'|'apple'), passwordHash?, pendingCode?, codeExpiresAt?, createdAt }
// Sessions client en mémoire (indépendantes des sessions admin) :
// token -> { userId, expiresAt }
const USERS_FILE = path.join(DATA_DIR, 'users.json');
const CLIENT_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // durée de vie : 7 jours
const QUICK_CODE_TTL_MS = 10 * 60 * 1000; // validité d'un code rapide : 10 min
const clientSessions = new Map();

function ensureUsersFile() {
  if (!fs.existsSync(USERS_FILE)) {
    writeJson(USERS_FILE, []);
  }
}

function readUsers() {
  try {
    return readJson(USERS_FILE);
  } catch (err) {
    return [];
  }
}

function nextUserId(users) {
  return users.length > 0 ? Math.max(...users.map((u) => u.id)) + 1 : 1;
}

// Retire les champs sensibles avant d'envoyer un client au front.
function sanitizeUser(user) {
  const { passwordHash, pendingCode, codeExpiresAt, ...safe } = user;
  return safe;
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
function getClient(req) {
  const header = req.headers['authorization'] || '';
  if (!header.startsWith('Bearer ')) return null;
  const token = header.slice(7);
  const session = clientSessions.get(token);
  if (!session) return null;
  if (Date.now() > session.expiresAt) {
    clientSessions.delete(token);
    return null;
  }
  return readUsers().find((u) => u.id === session.userId) || null;
}

// POST /api/auth/request-code — « lien rapide » par e-mail : génère un code à
// 6 chiffres et le renvoie (mode démo — en production, il serait envoyé par
// e-mail via un service de messagerie ; le champ codeWouldBeEmailed vaut false
// tant qu'on est en démo).
app.post('/api/auth/request-code', (req, res) => {
  try {
    const { email } = req.body || {};
    if (!isValidEmail(email)) {
      return res.status(400).json({ error: 'Adresse e-mail invalide.' });
    }
    ensureUsersFile();
    const users = readUsers();
    const normalizedEmail = String(email).trim().toLowerCase();
    const user = users.find((u) => u.email === normalizedEmail);
    if (!user) {
      return res
        .status(404)
        .json({ error: 'Aucun compte pour cet e-mail. Connectez-vous d’abord.' });
    }
    const code = String(Math.floor(100000 + Math.random() * 900000));
    user.pendingCode = code;
    user.codeExpiresAt = Date.now() + QUICK_CODE_TTL_MS;
    writeJson(USERS_FILE, users);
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
app.post('/api/auth/login', (req, res) => {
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

    ensureUsersFile();
    const users = readUsers();
    let user = users.find((u) => u.email === normalizedEmail);

    // 1) Code rapide : doit correspondre au code en attente et non expiré.
    if (code) {
      if (
        !user ||
        !user.pendingCode ||
        Date.now() > (user.codeExpiresAt || 0) ||
        !safeCompare(String(code), user.pendingCode)
      ) {
        return res.status(401).json({ error: 'Code invalide ou expiré.' });
      }
      delete user.pendingCode;
      delete user.codeExpiresAt;
    } else if (user && user.passwordHash) {
      // 2) Compte avec mot de passe : vérification obligatoire.
      if (!password || !verifyPassword(password, user.passwordHash)) {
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
      user = {
        id: nextUserId(users),
        email: normalizedEmail,
        name: String(name || '').trim() || normalizedEmail.split('@')[0],
        provider: 'email',
        createdAt: new Date().toISOString(),
      };
      if (password) {
        if (String(password).length < 6) {
          return res.status(400).json({
            error: 'Le mot de passe doit contenir au moins 6 caractères.',
          });
        }
        user.passwordHash = hashPassword(password);
      }
      users.push(user);
    } else if (name && name !== user.name) {
      user.name = String(name).trim();
    }

    writeJson(USERS_FILE, users);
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

app.post('/api/auth/oauth', (req, res) => {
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

    ensureUsersFile();
    const users = readUsers();
    let user = users.find((u) => u.email === normalizedEmail);
    if (!user) {
      user = {
        id: nextUserId(users),
        email: normalizedEmail,
        name: String(name || '').trim() || normalizedEmail.split('@')[0],
        provider,
        createdAt: new Date().toISOString(),
      };
      users.push(user);
      writeJson(USERS_FILE, users);
    }

    const token = createClientSession(user);
    res.json({ token, user: sanitizeUser(user) });
  } catch (err) {
    res.status(500).json({ error: 'Erreur lors de la connexion OAuth.' });
  }
});

// GET /api/auth/me — renvoie le client connecté à partir du token Bearer.
app.get('/api/auth/me', (req, res) => {
  const user = getClient(req);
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
app.get('/api/products', (req, res) => {
  try {
    const products = readProductsWithTimestamps();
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
app.get('/api/products/:id', (req, res) => {
  try {
    const products = readProductsWithTimestamps();
    const product = products.find((p) => p.id === Number(req.params.id));
    if (!product) return res.status(404).json({ error: 'Produit introuvable.' });
    res.json(normalizeSaleFields(product));
  } catch (err) {
    res.status(500).json({ error: "Impossible de lire le produit." });
  }
});

// POST /api/products (ajoute un nouveau produit — réservé à l'admin)
app.post('/api/products', requireAdmin, (req, res) => {
  try {
    const { name, category, price, image, description, stock } = req.body || {};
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

    const products = readProductsWithTimestamps();
    const newId =
      products.length > 0 ? Math.max(...products.map((p) => p.id)) + 1 : 1;

    const now = new Date().toISOString();
    const product = {
      id: newId,
      name,
      category,
      price: Math.round(price * 100) / 100,
      image:
        image ||
        'https://images.unsplash.com/photo-1526304640581-d334cdbbf45e?auto=format&fit=crop&w=600&q=80',
      description: description || '',
      stock: Math.max(0, Math.floor(Number(stock) || 0)),
      onSale: false,
      discountPercent: 0,
      createdAt: now,
      updatedAt: now,
    };

    products.push(product);
    writeJson(PRODUCTS_FILE, products);
    res.status(201).json(product);
  } catch (err) {
    res.status(500).json({ error: "Erreur lors de l'ajout du produit." });
  }
});

// PUT /api/products/:id (modifie un produit — réservé à l'admin)
app.put('/api/products/:id', requireAdmin, (req, res) => {
  try {
    const products = readProductsWithTimestamps();
    const product = products.find((p) => p.id === Number(req.params.id));
    if (!product) return res.status(404).json({ error: 'Produit introuvable.' });

    const { name, category, price, image, description, stock, onSale, discountPercent } =
      req.body || {};

    // Champs optionnels : on ne met à jour que ceux fournis,
    // mais si un price est envoyé il doit rester valide.
    if (price !== undefined) {
      const parsedPrice = Number(price);
      if (!Number.isFinite(parsedPrice) || parsedPrice <= 0) {
        return res.status(400).json({ error: 'Le prix doit être un nombre valide (> 0).' });
      }
      product.price = Math.round(parsedPrice * 100) / 100;
    }
    if (name !== undefined) product.name = name;
    if (category !== undefined) product.category = category;
    if (image !== undefined) product.image = image;
    if (description !== undefined) product.description = description;
    if (stock !== undefined) {
      product.stock = Math.max(0, Math.floor(Number(stock) || 0));
    }

    // Champs « solde » : onSale (booléen) et discountPercent (entier 0-99).
    if (onSale !== undefined) {
      if (typeof onSale !== 'boolean') {
        return res
          .status(400)
          .json({ error: 'Le champ onSale doit être un booléen.' });
      }
      product.onSale = onSale;
    }
    if (discountPercent !== undefined) {
      const pct = Number(discountPercent);
      if (!Number.isInteger(pct) || pct < 0 || pct > 99) {
        return res
          .status(400)
          .json({ error: 'discountPercent doit être un entier entre 0 et 99.' });
      }
      product.discountPercent = pct;
    }
    // Cohérence : pas de % de réduction si la solde est désactivée.
    if (!product.onSale) {
      product.discountPercent = 0;
    }

    // Horodatage : toute modification du produit rafraîchit updatedAt.
    product.updatedAt = new Date().toISOString();

    writeJson(PRODUCTS_FILE, products);
    res.json(product);
  } catch (err) {
    res.status(500).json({ error: "Erreur lors de la modification du produit." });
  }
});

// DELETE /api/products/:id (supprime un produit — réservé à l'admin)
app.delete('/api/products/:id', requireAdmin, (req, res) => {
  try {
    const products = readJson(PRODUCTS_FILE);
    const index = products.findIndex((p) => p.id === Number(req.params.id));
    if (index === -1) return res.status(404).json({ error: 'Produit introuvable.' });

    products.splice(index, 1);
    writeJson(PRODUCTS_FILE, products);
    res.json({ message: 'Produit supprimé.' });
  } catch (err) {
    res.status(500).json({ error: 'Erreur lors de la suppression du produit.' });
  }
});

// GET /api/orders — route protégée :
// - staff (superadmin ou permission « sales ») : toutes les commandes ;
// - client authentifié (Bearer) : uniquement ses propres commandes ;
// - sans session valide : 401.
app.get('/api/orders', (req, res) => {
  try {
    const session = getSession(req);
    const isStaff =
      !!session &&
      (session.role === 'superadmin' ||
        (Array.isArray(session.permissions) &&
          session.permissions.includes('sales')));
    if (isStaff) {
      return res.json(readJson(ORDERS_FILE).map(normalizeOrderStatus));
    }
    const client = getClient(req);
    if (!client) {
      return res
        .status(401)
        .json({ error: 'Authentification requise pour consulter les commandes.' });
    }
    const orders = readJson(ORDERS_FILE);
    res.json(
      orders
        .filter((o) => orderBelongsToClient(o, client))
        .map(normalizeOrderStatus)
    );
  } catch (err) {
    res.status(500).json({ error: "Impossible de lire les commandes." });
  }
});

// GET /api/orders/my-orders — espace client : commandes du client connecté,
// triées de la plus récente à la plus ancienne. Réservé aux clients
// authentifiés (Bearer) : sans token valide → 401.
app.get('/api/orders/my-orders', (req, res) => {
  try {
    const client = getClient(req);
    if (!client) {
      return res
        .status(401)
        .json({ error: 'Authentification requise pour consulter vos commandes.' });
    }
    const orders = readJson(ORDERS_FILE)
      .filter((o) => orderBelongsToClient(o, client))
      .map(normalizeOrderStatus)
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    res.json(orders);
  } catch (err) {
    res.status(500).json({ error: 'Impossible de lire vos commandes.' });
  }
});

// GET /api/orders/:id — détail d'une commande.
// Accessible uniquement : au client propriétaire de la commande (userId ou
// e-mail du checkout) ou au staff (superadmin / permission « sales »).
app.get('/api/orders/:id', (req, res) => {
  try {
    const session = getSession(req);
    const isStaff =
      !!session &&
      (session.role === 'superadmin' ||
        (Array.isArray(session.permissions) &&
          session.permissions.includes('sales')));
    const client = getClient(req);
    if (!isStaff && !client) {
      return res
        .status(401)
        .json({ error: 'Authentification requise pour consulter cette commande.' });
    }

    const order = readJson(ORDERS_FILE)
      .map(normalizeOrderStatus)
      .find((o) => o.id === Number(req.params.id));
    if (!order) return res.status(404).json({ error: 'Commande introuvable.' });

    if (!isStaff && !orderBelongsToClient(order, client)) {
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
app.put('/api/orders/:id/status', requirePermission('sales'), (req, res) => {
  try {
    const orders = readJson(ORDERS_FILE);
    const order = orders.map(normalizeOrderStatus).find((o) => o.id === Number(req.params.id));
    if (!order) return res.status(404).json({ error: 'Commande introuvable.' });

    const { status, trackingNumber, estimatedDelivery } = req.body || {};
    if (!ORDER_STATUSES.includes(status)) {
      return res.status(400).json({
        error: `Statut invalide. Valeurs possibles : ${ORDER_STATUSES.join(', ')}.`,
      });
    }

    order.status = status;

    // Numéro de suivi : saisie libre bornée, ou génération automatique à
    // l'expédition si aucun numéro n'est fourni.
    if (trackingNumber !== undefined) {
      const safeTracking = boundedText(trackingNumber, 60);
      if (safeTracking) order.trackingNumber = safeTracking;
      else delete order.trackingNumber;
    }
    if (status === 'Expédiée' && !order.trackingNumber) {
      order.trackingNumber = generateTrackingNumber();
    }

    // Date de livraison estimée : date ISO valide facultative.
    if (estimatedDelivery !== undefined) {
      const parsed = new Date(estimatedDelivery);
      if (Number.isNaN(parsed.getTime())) {
        return res.status(400).json({ error: 'estimatedDelivery invalide (ISO attendu).' });
      }
      order.estimatedDelivery = parsed.toISOString();
    }

    order.statusUpdatedAt = new Date().toISOString();
    writeJson(ORDERS_FILE, orders);
    res.json(order);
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

// Une commande appartient-elle au client fourni (userId direct ou e-mail
// du client transmis au checkout) ?
function orderBelongsToClient(order, client) {
  if (!order || !client) return false;
  if (order.userId === client.id) return true;
  return !!(
    order.customer &&
    String(order.customer.email || '').toLowerCase() === client.email
  );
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
function generateOrderNumber(existingOrders) {
  const year = new Date().getFullYear();
  const used = new Set(
    existingOrders.map((o) => o.orderNumber).filter(Boolean)
  );
  let candidate;
  do {
    const suffix = String(Math.floor(1000 + Math.random() * 9000)); // 1000-9999
    candidate = `TS-${year}-${suffix}`;
  } while (used.has(candidate));
  return candidate;
}

// POST /api/orders
app.post('/api/orders', (req, res) => {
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

    const products = readJson(PRODUCTS_FILE);
    const orderItems = [];

    for (const item of items) {
      const product = products.find((p) => p.id === Number(item.id));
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
        price: effectivePrice(product), // prix soldé si solde active
        quantity,
      };
      // Couleur choisie (variante) transmise par le front ; tolérante aux
      // anciennes commandes sans ce champ.
      if (item.color) orderItem.color = String(item.color).slice(0, 50);
      orderItems.push(orderItem);
    }

    // Décrément du stock
    for (const item of orderItems) {
      const product = products.find((p) => p.id === item.id);
      product.stock -= item.quantity;
      // Toute modification du stock rafraîchit updatedAt (tri « Dernière mise à jour »).
      product.updatedAt = new Date().toISOString();
    }
    writeJson(PRODUCTS_FILE, products);

    const total = orderItems.reduce(
      (sum, it) => sum + it.price * it.quantity,
      0
    );

    const client = getClient(req);
    const orders = readJson(ORDERS_FILE);
    const createdAt = new Date();
    // Date de livraison estimée affichée dans le suivi client (checkout).
    const estimatedDelivery = new Date(
      createdAt.getTime() + ESTIMATED_DELIVERY_DAYS * 24 * 60 * 60 * 1000
    ).toISOString();
    const order = {
      id: Date.now(),
      // Numéro de commande unique affiché au client et dans l'e-mail :
      // « TS-2026-XXXX » (généré ci-dessus, garanti sans doublon).
      orderNumber: generateOrderNumber(orders),
      customer: safeCustomer,
      // Lien vers le client authentifié (facilite « mes commandes » côté GET).
      ...(client ? { userId: client.id } : {}),
      items: orderItems,
      ...(safePaymentMethod ? { paymentMethod: safePaymentMethod } : {}),
      total: Math.round(total * 100) / 100,
      // Statut initial officiel du cycle de vie (suivi côté espace client).
      status: 'En cours de traitement',
      estimatedDelivery,
      createdAt: createdAt.toISOString(),
    };

    orders.push(order);
    writeJson(ORDERS_FILE, orders);

    res.status(201).json(order);

    // E-mail de confirmation : strictement non-bloquant. L'e-mail est envoyé
    // après la réponse HTTP ; en cas d'échec SMTP (variables non configurées,
    // serveur injoignable…), la commande reste validée et l'écran de
    // confirmation s'affiche quand même — seule la console en est informée.
    try {
      sendOrderConfirmationEmail(order).catch((mailErr) => {
        console.error(
          '[orders] E-mail de confirmation non envoyé :',
          mailErr && mailErr.message ? mailErr.message : mailErr
        );
      });
    } catch (mailErr) {
      console.error(
        '[orders] Erreur inattendue à la préparation de l\'e-mail :',
        mailErr && mailErr.stack ? mailErr.stack : mailErr
      );
    }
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

app.listen(PORT, () => {
  console.log(`Serveur TechShop démarré sur http://localhost:${PORT}`);
});
