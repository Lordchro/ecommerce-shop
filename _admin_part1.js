// Gestion de la page d'administration — multi-comptes hiérarchisés.
// Connexion : compte (identifiant/mot de passe) OU clé Super Admin (ADMIN_KEY).
// Le token de session reçu de POST /api/admin/login est stocké dans
// sessionStorage puis envoyé dans le header « Authorization: Bearer <token> »
// sur toutes les routes protégées (produits, soldes, tickets, équipe).
// Les onglets visibles dépendent des permissions du compte connecté :
// 'products', 'sales', 'support' + « Équipe & Accès » réservé au Super Admin.

const SESSION_STORAGE = 'techshop-admin-session';

// Compte connecté : { token, role, permissions, username } ou null
let currentSession = null;
// Produit en cours de modification (null = mode ajout)
let editingProductId = null;
// Ticket ouvert dans le panneau de détail (null = aucun)
let openTicketId = null;

// Correspondance onglet → permission requise
const TAB_PERMISSIONS = { products: 'products', sales: 'sales', support: 'support' };
const ALL_TABS = ['products', 'sales', 'support', 'team'];

/* ---------- Session ---------- */

function loadSession() {
    try {
        return JSON.parse(sessionStorage.getItem(SESSION_STORAGE));
    } catch (e) {
        return null;
    }
}

function saveSession(session) {
    currentSession = session;
    sessionStorage.setItem(SESSION_STORAGE, JSON.stringify(session));
}

function clearSession() {
    currentSession = null;
    sessionStorage.removeItem(SESSION_STORAGE);
}

function isSuperAdmin() {
    return !!currentSession && currentSession.role === 'superadmin';
}

// Le Super Admin a tous les droits ; sinon il faut la permission exacte.
function hasPermission(permission) {
    if (!currentSession) return false;
    if (currentSession.role === 'superadmin') return true;
    return Array.isArray(currentSession.permissions)
        && currentSession.permissions.includes(permission);
}

/* ---------- Utilitaires ---------- */

// Échappe les chaînes insérées dans le HTML (noms, sujets, messages…).
function escapeHtml(value) {
    return String(value === null || value === undefined ? '' : value)
        .replace(/[&<>"']/g, ch => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
        }[ch]));
}

// fetch ajouté du header « Authorization: Bearer » du compte connecté.
// En cas de 401 (session expirée / révoquée), purge la session et
// renvoie l'écran de connexion avant de transmettre la réponse.
async function apiFetch(url, options = {}) {
    const headers = Object.assign(
        { 'Content-Type': 'application/json' },
        options.headers || {}
    );
    if (currentSession) headers['Authorization'] = 'Bearer ' + currentSession.token;
    const response = await fetch(url, Object.assign({}, options, { headers }));
    if (response.status === 401) {
        clearSession();
        showLogin('Session expirée ou révoquée. Veuillez vous reconnecter.');
    }
    return response;
}