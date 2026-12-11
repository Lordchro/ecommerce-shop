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
const TAB_PERMISSIONS = { products: 'products', sales: 'sales', orders: 'sales', support: 'support' };
const ALL_TABS = ['products', 'sales', 'orders', 'support', 'team'];
// Commande ouverte dans le panneau de détail (null = aucune)
let openOrderId = null;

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

/* ---------- Écrans (connexion / contenu) ---------- */

// Affiche l'écran de connexion (et masque le contenu)
function showLogin(message) {
    document.getElementById('admin-content').hidden = true;
    document.getElementById('admin-logout-button').hidden = true;
    document.getElementById('admin-login').hidden = false;
    const error = document.getElementById('admin-login-error');
    error.textContent = message || '';
    error.hidden = !message;
    const input = document.getElementById('admin-username');
    input.value = '';
    input.focus();
}

// Affiche le contenu admin après connexion réussie et configure les onglets
function showAdminContent(session) {
    saveSession(session);
    document.getElementById('admin-login').hidden = true;
    document.getElementById('admin-content').hidden = false;
    document.getElementById('admin-logout-button').hidden = false;

    // Badge du compte connecté
    const roleLabel = isSuperAdmin()
        ? 'Super Admin'
        : (currentSession.role === 'support' ? 'Support' : 'Admin');
    document.getElementById('admin-user-badge').innerHTML =
        `Connecté : <strong>${escapeHtml(currentSession.username)}</strong> ` +
        `<span class="admin-role-badge">${escapeHtml(roleLabel)}</span>`;

    setupTabs();
}

// Affiche uniquement les onglets autorisés puis active le premier.
function setupTabs() {
    document.querySelectorAll('.admin-tab').forEach(tab => {
        const name = tab.dataset.tab;
        const allowed = name === 'team'
            ? isSuperAdmin()
            : hasPermission(TAB_PERMISSIONS[name]);
        tab.hidden = !allowed;
    });
    const firstVisible = Array.from(document.querySelectorAll('.admin-tab'))
        .find(tab => !tab.hidden);
    if (firstVisible) activateTab(firstVisible.dataset.tab);
}

// Active un onglet : met à jour l'état des boutons, des panneaux
// et déclenche le chargement différé des données.
function activateTab(name) {
    document.querySelectorAll('.admin-tab').forEach(tab => {
        const selected = tab.dataset.tab === name;
        tab.classList.toggle('is-active', selected);
        tab.setAttribute('aria-selected', selected ? 'true' : 'false');
    });
    ALL_TABS.forEach(tabName => {
        document.getElementById('tab-' + tabName).hidden = tabName !== name;
    });

    // Chargement différé des données de l'onglet actif
    if (name === 'products') loadProducts();
    if (name === 'sales') loadSales();
    if (name === 'orders') loadOrders();
    if (name === 'support') loadTickets();
    if (name === 'team') loadUsers();
}

/* ---------- Démarrage ---------- */

document.addEventListener('DOMContentLoaded', function () {
    const loginForm = document.getElementById('admin-auth-form');
    const loginButton = document.getElementById('admin-login-button');

    // --- Bascule du mode de connexion (compte ↔ clé Super Admin) ---------
    loginForm.querySelectorAll('input[name="login-mode"]').forEach(radio => {
        radio.addEventListener('change', function () {
            const isKey = loginForm.querySelector('input[name="login-mode"]:checked').value === 'key';
            document.getElementById('login-account-fields').hidden = isKey;
            document.getElementById('login-key-fields').hidden = !isKey;
        });
    });

    // --- Soumission : POST /api/admin/login (compte ou clé) --------------
    loginForm.addEventListener('submit', async function (e) {
        e.preventDefault();
        const mode = loginForm.querySelector('input[name="login-mode"]:checked').value;
        const payload = mode === 'key'
            ? { adminKey: document.getElementById('admin-key').value.trim() }
            : {
                username: document.getElementById('admin-username').value.trim(),
                password: document.getElementById('admin-password').value
            };

        if (mode === 'key' && !payload.adminKey) return;
        if (mode === 'account' && (!payload.username || !payload.password)) return;

        loginButton.disabled = true;
        try {
            const response = await fetch('/api/admin/login', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });
            const data = await response.json().catch(() => ({}));
            if (response.ok && data.token) {
                showAdminContent({
                    token: data.token,
                    role: data.role,
                    permissions: data.permissions || [],
                    username: data.username
                });
            } else {
                showLogin(data.error || 'Identifiants incorrects.');
            }
        } catch (error) {
            console.error('Erreur lors de la connexion:', error);
            showLogin('Erreur réseau : le serveur est-il démarré ?');
        } finally {
            loginButton.disabled = false;
        }
    });

    // --- Déconnexion : vide la session ------------------------------------
    document.getElementById('admin-logout-button').addEventListener('click', function () {
        clearSession();
        editingProductId = null;
        openTicketId = null;
        showLogin();
    });

    // --- Navigation par onglets (délégation) -------------------------------
    document.getElementById('admin-tabs').addEventListener('click', function (e) {
        const tab = e.target.closest('.admin-tab');
        if (tab && !tab.hidden) activateTab(tab.dataset.tab);
    });

    // --- Détail d'un ticket : enregistrer / fermer -------------------------
    document.getElementById('ticket-save').addEventListener('click', saveTicket);
    document.getElementById('ticket-detail-close').addEventListener('click', function () {
        openTicketId = null;
        document.getElementById('ticket-detail').hidden = true;
    });

    // --- Détail d'une commande : enregistrer / fermer -----------------------
    document.getElementById('order-save').addEventListener('click', saveOrderStatus);
    document.getElementById('order-detail-close').addEventListener('click', function () {
        openOrderId = null;
        document.getElementById('order-detail').hidden = true;
    });

    // --- Formulaire « Équipe & Accès » : création d'un compte --------------
    document.getElementById('team-form').addEventListener('submit', createAccount);

    // --- Gate de connexion au démarrage -------------------------------------
    const saved = loadSession();
    if (saved && saved.token) {
        showAdminContent(saved);
    } else {
        showLogin();
    }

    // --- Formulaire d'ajout / modification de produit -----------------------
    const productForm = document.getElementById('product-form');
    const cancelButton = document.getElementById('product-cancel-edit');

    productForm.addEventListener('submit', async function (e) {
        e.preventDefault();

        const formData = new FormData(this);
        const productData = {
            name: formData.get('name'),
            category: formData.get('category'),
            price: parseFloat(formData.get('price')),
            image: formData.get('image') || undefined,
            description: formData.get('description') || '',
            stock: parseInt(formData.get('stock')) || 0,
            // Galerie d'angles de vue et variantes (couleurs) : toujours
            // envoyées (tableau vide = prix / stock / image de base par défaut).
            images: collectImageUrls(),
            variants: collectVariants()
        };

        const isEdit = editingProductId !== null;
        const url = isEdit ? `/api/products/${editingProductId}` : '/api/products';

        try {
            // Le 401 éventuel est géré par apiFetch (retour à l'écran login).
            const response = await apiFetch(url, {
                method: isEdit ? 'PUT' : 'POST',
                body: JSON.stringify(productData)
            });

            if (response.ok) {
                alert(isEdit ? 'Produit modifié avec succès !' : 'Produit ajouté avec succès !');
                exitEditMode();
                loadProducts();
            } else {
                const result = await response.json().catch(() => ({}));
                alert('Erreur : ' + (result.error || 'HTTP ' + response.status));
            }
        } catch (error) {
            console.error("Erreur lors de l'envoi du produit:", error);
            alert("Erreur réseau lors de l'envoi du produit.");
        }
    });

    cancelButton.addEventListener('click', exitEditMode);

    // --- Sections dynamiques du formulaire produit -------------------------
    document.getElementById('add-image-button').addEventListener('click', () => addImageRow(''));
    document.getElementById('add-variant-button').addEventListener('click', () => addVariantRow({}));
});

/* ---------- Produits : lignes dynamiques (images & variantes) ---------- */

// Ajoute une ligne « URL d'image » dans la section « Angles de vue ».
// Chaque ligne affiche un aperçu miniature mis à jour à la saisie.
function addImageRow(url) {
    const list = document.getElementById('product-images-list');
    const row = document.createElement('div');
    row.className = 'admin-image-row';
    row.innerHTML = `
        <input type="url" class="admin-image-url" placeholder="https://example.com/photo.jpg" aria-label="URL de l'image">
        <img class="admin-image-preview" alt="Aperçu" hidden>
        <button type="button" class="btn btn-danger btn-small" data-action="remove-image" aria-label="Supprimer cette image">✕</button>
    `;
    const input = row.querySelector('.admin-image-url');
    const preview = row.querySelector('.admin-image-preview');
    input.value = url || '';
    // Aperçu miniature : affiché dès que l'URL est valide, l'image charge.
    const refreshPreview = () => {
        const value = input.value.trim();
        if (value) {
            preview.src = value;
            preview.hidden = false;
        } else {
            preview.hidden = true;
            preview.removeAttribute('src');
        }
    };
    input.addEventListener('input', refreshPreview);
    row.querySelector('[data-action="remove-image"]').addEventListener('click', () => row.remove());
    list.appendChild(row);
    refreshPreview();
    return row;
}

// Récupère les URLs d'images saisies (lignes vides ignorées).
function collectImageUrls() {
    return Array.from(document.querySelectorAll('#product-images-list .admin-image-row .admin-image-url'))
        .map(input => input.value.trim())
        .filter(url => url !== '');
}

// Ajoute une ligne de variante produit : nom de couleur, sélecteur de
// couleur, prix, stock et image optionnelle pour cette couleur.
function addVariantRow(variant) {
    const v = variant || {};
    const list = document.getElementById('product-variants-list');
    const row = document.createElement('div');
    row.className = 'admin-variant-row';
    row.innerHTML = `
        <input type="text" class="admin-variant-name" placeholder="Nom (ex. Noir, Bleu)" aria-label="Nom de la couleur" maxlength="60">
        <input type="color" class="admin-variant-color" aria-label="Code couleur" value="#333333">
        <input type="number" class="admin-variant-price" placeholder="Prix (€)" aria-label="Prix de la variante" step="0.01" min="0.01">
        <input type="number" class="admin-variant-stock" placeholder="Stock" aria-label="Stock de la variante" step="1" min="0">
        <input type="url" class="admin-variant-image" placeholder="URL image (facultatif)" aria-label="Image de la variante">
        <button type="button" class="btn btn-danger btn-small" data-action="remove-variant" aria-label="Supprimer cette variante">✕</button>
    `;
    row.querySelector('.admin-variant-name').value = v.name || v.colorName || '';
    row.querySelector('.admin-variant-color').value = /^#[0-9a-fA-F]{6}$/.test(v.colorHex || '') ? v.colorHex : '#333333';
    row.querySelector('.admin-variant-price').value = v.price !== undefined && v.price !== null && v.price !== '' ? v.price : '';
    row.querySelector('.admin-variant-stock').value = v.stock !== undefined && v.stock !== null && v.stock !== '' ? v.stock : '';
    row.querySelector('.admin-variant-image').value = v.image || '';
    row.querySelector('[data-action="remove-variant"]').addEventListener('click', () => row.remove());
    list.appendChild(row);
    return row;
}

// Récupère les variantes saisies. Une ligne sans nom ni prix est ignorée ;
// un prix absent retombe sur le prix de base, un stock absent sur 0.
function collectVariants() {
    return Array.from(document.querySelectorAll('#product-variants-list .admin-variant-row')).map(row => ({
        name: row.querySelector('.admin-variant-name').value.trim(),
        colorHex: row.querySelector('.admin-variant-color').value,
        price: parseFloat(row.querySelector('.admin-variant-price').value) || 0,
        stock: parseInt(row.querySelector('.admin-variant-stock').value) || 0,
        image: row.querySelector('.admin-variant-image').value.trim()
    })).filter(v => v.name !== '' && v.price > 0);
}

// Vide les deux sections dynamiques du formulaire produit.
function clearProductDynamicSections() {
    document.getElementById('product-images-list').innerHTML = '';
    document.getElementById('product-variants-list').innerHTML = '';
}

/* ---------- Produits ---------- */

// Bascule le formulaire du mode "modification" au mode "ajout"
function exitEditMode() {
    editingProductId = null;
    document.getElementById('product-form').reset();
    clearProductDynamicSections();
    document.getElementById('product-form-title').textContent = 'Ajouter un nouveau produit';
    document.getElementById('product-submit').textContent = 'Ajouter le produit';
    document.getElementById('product-cancel-edit').hidden = true;
}

// Passe le formulaire en mode édition pré-rempli avec le produit choisi
function editProduct(product) {
    editingProductId = product.id;
    document.getElementById('name').value = product.name;

    // Le <select> ne liste que les catégories standard du site client. Si un
    // produit existant possède une catégorie absente de la liste (donnée
    // legacy par ex.), on ajoute l'option à la volée pour que la valeur
    // soit correctement pré-sélectionnée (sans quoi le select repart vide
    // et l'envoi échoue sur le champ requis).
    const categorySelect = document.getElementById('category');
    if (product.category && !categorySelect.querySelector(`option[value="${CSS.escape(product.category)}"]`)) {
        const option = document.createElement('option');
        option.value = product.category;
        option.textContent = product.category;
        categorySelect.appendChild(option);
    }
    categorySelect.value = product.category;

    document.getElementById('price').value = product.price;
    document.getElementById('image').value = product.image || '';
    document.getElementById('description').value = product.description || '';
    document.getElementById('stock').value = product.stock;

    // Angles de vue : galerie du produit ; si absente mais qu'une image de
    // base existe, elle est pré-chargée comme première vue.
    clearProductDynamicSections();
    const galleryImages = Array.isArray(product.images) && product.images.length > 0
        ? product.images
        : (product.image ? [product.image] : []);
    galleryImages.forEach(url => addImageRow(url));

    // Variantes (couleurs) : une ligne par variante existante.
    if (Array.isArray(product.variants)) {
        product.variants.forEach(variant => addVariantRow(variant));
    }

    document.getElementById('product-form-title').textContent = `Modifier le produit « ${product.name} »`;
    document.getElementById('product-submit').textContent = 'Enregistrer les modifications';
    document.getElementById('product-cancel-edit').hidden = false;
    document.getElementById('product-form').scrollIntoView({ behavior: 'smooth' });
}

// Supprime un produit (avec confirmation)
async function deleteProduct(id, name) {
    if (!confirm(`Supprimer le produit « ${name} » ?`)) return;

    try {
        const response = await apiFetch(`/api/products/${id}`, { method: 'DELETE' });

        if (response.ok) {
            alert('Produit supprimé.');
            if (editingProductId === id) exitEditMode();
            loadProducts();
        } else {
            const result = await response.json().catch(() => ({}));
            alert('Erreur : ' + (result.error || 'HTTP ' + response.status));
        }
    } catch (error) {
        console.error('Erreur lors de la suppression du produit:', error);
        alert('Erreur réseau lors de la suppression du produit.');
    }
}

// Charge et affiche la liste des produits (onglet Produits)
async function loadProducts() {
    const tbody = document.getElementById('products-tbody');
    try {
        const response = await apiFetch('/api/products');
        const products = await response.json();

        tbody.innerHTML = '';

        if (products.length === 0) {
            const row = document.createElement('tr');
            row.innerHTML = '<td colspan="7" style="text-align: center;">Aucun produit enregistré</td>';
            tbody.appendChild(row);
            return;
        }

        products.forEach(product => {
            const row = document.createElement('tr');
            const saleBadge = (product.onSale && product.discountPercent > 0)
                ? `<span class="sale-badge">-${product.discountPercent}%</span>`
                : '<span class="sale-none">Non</span>';
            row.innerHTML = `
                <td>${product.id}</td>
                <td>${escapeHtml(product.name)}</td>
                <td>${escapeHtml(product.category)}</td>
                <td>${Number(product.price).toFixed(2)}</td>
                <td>${product.stock}</td>
                <td class="admin-sale-cell">${saleBadge}</td>
                <td class="admin-actions">
                    <button type="button" class="btn btn-ghost btn-small" data-action="edit">Modifier</button>
                    <button type="button" class="btn btn-danger btn-small" data-action="delete">Supprimer</button>
                </td>
            `;
            row.querySelector('[data-action="edit"]').addEventListener('click', () => editProduct(product));
            row.querySelector('[data-action="delete"]').addEventListener('click', () => deleteProduct(product.id, product.name));
            tbody.appendChild(row);
        });
    } catch (error) {
        console.error('Erreur lors du chargement des produits:', error);
        tbody.innerHTML = '<tr><td colspan="7" style="text-align: center;">Erreur de chargement</td></tr>';
    }
}

/* ---------- Soldes ---------- */

// Charge la liste des produits dans l'onglet Soldes.
async function loadSales() {
    const tbody = document.getElementById('sales-tbody');
    try {
        const response = await apiFetch('/api/products');
        const products = await response.json();

        tbody.innerHTML = '';

        if (products.length === 0) {
            const row = document.createElement('tr');
            row.innerHTML = '<td colspan="5" style="text-align: center;">Aucun produit enregistré</td>';
            tbody.appendChild(row);
            return;
        }

        products.forEach(product => {
            const row = document.createElement('tr');
            const saleBadge = (product.onSale && product.discountPercent > 0)
                ? `<span class="sale-badge">-${product.discountPercent}%</span>`
                : '<span class="sale-none">Non</span>';
            row.innerHTML = `
                <td>${product.id}</td>
                <td>${escapeHtml(product.name)}</td>
                <td>${Number(product.price).toFixed(2)}</td>
                <td class="admin-sale-cell">${saleBadge}</td>
                <td class="admin-actions">
                    <button type="button" class="btn btn-ghost btn-small" data-action="sale">Gérer</button>
                </td>
            `;
            row.querySelector('[data-action="sale"]').addEventListener('click', () => toggleSaleEditor(row, product));
            tbody.appendChild(row);
        });
    } catch (error) {
        console.error('Erreur lors du chargement des soldes:', error);
        tbody.innerHTML = '<tr><td colspan="5" style="text-align: center;">Erreur de chargement</td></tr>';
    }
}

// Ouvre (ou ferme) le contrôle rapide de solde sous la ligne du produit.
// Le contrôle permet d'activer/désactiver la solde, de saisir le % de
// réduction (0-99) puis de valider via PUT /api/products/:id.
function toggleSaleEditor(row, product) {
    // Un seul contrôle ouvert à la fois : on referme celui éventuellement visible.
    const existing = document.querySelector('.sale-editor-row');
    if (existing) {
        const wasForSameProduct = existing.dataset.productId === String(product.id);
        existing.remove();
        if (wasForSameProduct) return; // clic sur « Gérer » = toggle
    }

    const editorRow = document.createElement('tr');
    editorRow.className = 'sale-editor-row';
    editorRow.dataset.productId = product.id;
    editorRow.innerHTML = `
        <td colspan="5">
            <div class="sale-editor">
                <strong>Solde — ${escapeHtml(product.name)}</strong>
                <label class="sale-editor-toggle">
                    <input type="checkbox" class="sale-editor-enabled"
                        ${product.onSale ? 'checked' : ''}>
                    Activer la solde
                </label>
                <label class="sale-editor-percent">
                    Réduction (%)
                    <input type="number" class="sale-editor-input" min="0" max="99" step="1"
                        value="${product.discountPercent || 0}">
                </label>
                <span class="sale-editor-error" role="alert" hidden></span>
                <button type="button" class="btn btn-primary btn-small" data-action="save-sale">Valider</button>
                <button type="button" class="btn btn-ghost btn-small" data-action="cancel-sale">Annuler</button>
            </div>
        </td>
    `;
    row.after(editorRow);

    const enabledInput = editorRow.querySelector('.sale-editor-enabled');
    const percentInput = editorRow.querySelector('.sale-editor-input');
    const errorEl = editorRow.querySelector('.sale-editor-error');

    // Le % n'a de sens que si la solde est activée.
    percentInput.disabled = !enabledInput.checked;
    enabledInput.addEventListener('change', () => {
        percentInput.disabled = !enabledInput.checked;
    });

    editorRow.querySelector('[data-action="cancel-sale"]').addEventListener('click', () => editorRow.remove());

    editorRow.querySelector('[data-action="save-sale"]').addEventListener('click', async () => {
        const onSale = enabledInput.checked;
        let discountPercent = parseInt(percentInput.value, 10);

        // Validation locale (cohérente avec le serveur) avant l'envoi.
        if (!Number.isInteger(discountPercent) || discountPercent < 0 || discountPercent > 99) {
            errorEl.textContent = 'Le pourcentage doit être un entier entre 0 et 99.';
            errorEl.hidden = false;
            return;
        }
        if (!onSale) discountPercent = 0;

        errorEl.hidden = true;
        try {
            const response = await apiFetch(`/api/products/${product.id}`, {
                method: 'PUT',
                body: JSON.stringify({ onSale, discountPercent })
            });
            if (response.ok) {
                editorRow.remove();
                loadSales();
            } else {
                const result = await response.json().catch(() => ({}));
                errorEl.textContent = result.error || 'Erreur lors de la mise à jour.';
                errorEl.hidden = false;
            }
        } catch (error) {
            console.error('Erreur lors de la mise à jour de la solde:', error);
            errorEl.textContent = 'Erreur réseau lors de la mise à jour.';
            errorEl.hidden = false;
        }
    });

    percentInput.focus();
}

/* ---------- Commandes (suivi client) ---------- */

// Classe CSS du badge de statut d'une commande (styles dans admin.css).
function orderStatusClass(status) {
    if (status === 'Livrée') return 'order-status-delivered';
    if (status === 'Expédiée') return 'order-status-shipped';
    if (status === 'Annulée') return 'order-status-cancelled';
    if (status === 'En attente') return 'order-status-pending';
    return 'order-status-processing';
}

// Charge et affiche la liste des commandes (permission 'sales').
// GET /api/orders renvoie toutes les commandes au staff, déjà triées
// par le backend dans l'ordre d'insertion : on les affiche de la plus
// récente à la plus ancienne.
async function loadOrders() {
    const tbody = document.getElementById('orders-tbody');
    try {
        const response = await apiFetch('/api/orders');
        const orders = await response.json();

        tbody.innerHTML = '';

        if (!Array.isArray(orders) || orders.length === 0) {
            const row = document.createElement('tr');
            row.innerHTML = '<td colspan="6" style="text-align: center;">Aucune commande pour le moment</td>';
            tbody.appendChild(row);
            return;
        }

        // Les commandes les plus récentes d'abord.
        orders.slice()
            .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
            .forEach(order => {
                const row = document.createElement('tr');
                const date = new Date(order.createdAt);
                const formattedDate = date.toLocaleDateString('fr-FR', {
                    day: '2-digit', month: '2-digit', year: 'numeric',
                    hour: '2-digit', minute: '2-digit'
                });
                const customer = order.customer || {};
                const customerLabel = customer.name
                    ? `${escapeHtml(customer.name)}<br><small>${escapeHtml(customer.email || '')}</small>`
                    : `<small>${escapeHtml(customer.email || 'Anonyme')}</small>`;
                const statusLabel = escapeHtml(order.status || '—');
                row.innerHTML = `
                    <td>${escapeHtml(order.orderNumber || '#' + order.id)}</td>
                    <td>${formattedDate}</td>
                    <td>${customerLabel}</td>
                    <td>${Number(order.total).toFixed(2)}</td>
                    <td><span class="order-status-badge ${orderStatusClass(order.status)}">${statusLabel}</span></td>
                    <td class="admin-actions">
                        <button type="button" class="btn btn-ghost btn-small" data-action="open-order">Gérer</button>
                    </td>
                `;
                row.querySelector('[data-action="open-order"]').addEventListener('click', () => openOrderEditor(order));
                tbody.appendChild(row);
            });
    } catch (error) {
        console.error('Erreur lors du chargement des commandes:', error);
        tbody.innerHTML = '<tr><td colspan="6" style="text-align: center;">Erreur de chargement</td></tr>';
    }
}

// Ouvre le panneau d'édition et le pré-remplit avec la commande choisie.
function openOrderEditor(order) {
    openOrderId = order.id;
    document.getElementById('order-detail').hidden = false;
    document.getElementById('order-detail-title').textContent =
        `Commande ${order.orderNumber || '#' + order.id}`;
    const customer = order.customer || {};
    document.getElementById('order-detail-meta').textContent =
        `${customer.name || 'Client'}${customer.email ? ' <' + customer.email + '>' : ''} — ` +
        `passée le ${new Date(order.createdAt).toLocaleString('fr-FR')}` +
        (order.trackingNumber ? ` — suivi : ${order.trackingNumber}` : '');
    document.getElementById('order-status').value = order.status || 'En cours de traitement';
    document.getElementById('order-tracking').value = order.trackingNumber || '';
    // Le champ date attend le format YYYY-MM-DD.
    document.getElementById('order-estimated').value = order.estimatedDelivery
        ? String(order.estimatedDelivery).slice(0, 10)
        : '';
    const error = document.getElementById('order-detail-error');
    error.hidden = true;
    error.textContent = '';
    document.getElementById('order-detail').scrollIntoView({ behavior: 'smooth' });
}

// Enregistre statut / n° de suivi / livraison estimée
// (PUT /api/orders/:id/status). Le client voit la mise à jour immédiatement
// dans le suivi de son espace client.
async function saveOrderStatus() {
    if (openOrderId === null) return;
    const error = document.getElementById('order-detail-error');
    error.hidden = true;

    const estimated = document.getElementById('order-estimated').value;
    const payload = {
        status: document.getElementById('order-status').value,
        trackingNumber: document.getElementById('order-tracking').value.trim(),
    };
    if (estimated) payload.estimatedDelivery = estimated;

    try {
        const response = await apiFetch(`/api/orders/${openOrderId}/status`, {
            method: 'PUT',
            body: JSON.stringify(payload)
        });

        if (response.ok) {
            alert('Commande mise à jour — le suivi client est à jour.');
            openOrderId = null;
            document.getElementById('order-detail').hidden = true;
            loadOrders();
        } else {
            const result = await response.json().catch(() => ({}));
            error.textContent = result.error || 'Erreur lors de la mise à jour.';
            error.hidden = false;
        }
    } catch (e) {
        console.error('Erreur lors de la mise à jour de la commande:', e);
        error.textContent = 'Erreur réseau lors de la mise à jour.';
        error.hidden = false;
    }
}

/* ---------- Tickets support ---------- */

// Libellés lisibles des statuts de ticket.
const TICKET_STATUS_LABELS = {
    'nouveau': 'Nouveau',
    'en_cours': 'En cours',
    'résolu': 'Résolu'
};

// Charge et affiche la liste des tickets (permission 'support').
async function loadTickets() {
    const tbody = document.getElementById('tickets-tbody');
    try {
        const response = await apiFetch('/api/support/tickets');
        const tickets = await response.json();

        tbody.innerHTML = '';

        if (!Array.isArray(tickets) || tickets.length === 0) {
            const row = document.createElement('tr');
            row.innerHTML = '<td colspan="6" style="text-align: center;">Aucun ticket pour le moment</td>';
            tbody.appendChild(row);
            return;
        }

        // Les tickets les plus récents d'abord.
        tickets.slice().sort((a, b) => b.id - a.id).forEach(ticket => {
            const row = document.createElement('tr');
            const date = new Date(ticket.createdAt);
            const formattedDate = date.toLocaleDateString('fr-FR', {
                day: '2-digit', month: '2-digit', year: 'numeric',
                hour: '2-digit', minute: '2-digit'
            });
            const statusLabel = TICKET_STATUS_LABELS[ticket.status] || ticket.status;
            row.innerHTML = `
                <td>#${ticket.id}</td>
                <td>${formattedDate}</td>
                <td>${escapeHtml(ticket.name)}<br><small>${escapeHtml(ticket.email)}</small></td>
                <td>${escapeHtml(ticket.subject)}</td>
                <td><span class="ticket-status ticket-status-${escapeHtml(ticket.status)}">${escapeHtml(statusLabel)}</span></td>
                <td class="admin-actions">
                    <button type="button" class="btn btn-ghost btn-small" data-action="open">Ouvrir</button>
                </td>
            `;
            row.querySelector('[data-action="open"]').addEventListener('click', () => openTicket(ticket));
            tbody.appendChild(row);
        });
    } catch (error) {
        console.error('Erreur lors du chargement des tickets:', error);
        tbody.innerHTML = '<tr><td colspan="6" style="text-align: center;">Erreur de chargement</td></tr>';
    }
}

// Ouvre le panneau de détail et le pré-remplit avec le ticket choisi.
function openTicket(ticket) {
    openTicketId = ticket.id;
    document.getElementById('ticket-detail').hidden = false;
    document.getElementById('ticket-detail-title').textContent =
        `Ticket #${ticket.id} — ${ticket.subject}`;
    document.getElementById('ticket-detail-meta').textContent =
        `${ticket.name} <${ticket.email}> — créé le ${new Date(ticket.createdAt).toLocaleString('fr-FR')}`;
    document.getElementById('ticket-detail-message').textContent = ticket.message;
    document.getElementById('ticket-status').value = ticket.status;
    document.getElementById('ticket-reply').value = ticket.reply || '';
    document.getElementById('ticket-note').value = ticket.internalNote || '';
    const error = document.getElementById('ticket-detail-error');
    error.hidden = true;
    error.textContent = '';
    document.getElementById('ticket-detail').scrollIntoView({ behavior: 'smooth' });
}

// Enregistre le statut, la réponse et la note interne (PUT /api/support/tickets/:id).
async function saveTicket() {
    if (openTicketId === null) return;
    const error = document.getElementById('ticket-detail-error');
    error.hidden = true;

    try {
        const response = await apiFetch(`/api/support/tickets/${openTicketId}`, {
            method: 'PUT',
            body: JSON.stringify({
                status: document.getElementById('ticket-status').value,
                reply: document.getElementById('ticket-reply').value,
                internalNote: document.getElementById('ticket-note').value
            })
        });

        if (response.ok) {
            alert('Ticket mis à jour.');
            openTicketId = null;
            document.getElementById('ticket-detail').hidden = true;
            loadTickets();
        } else {
            const result = await response.json().catch(() => ({}));
            error.textContent = result.error || 'Erreur lors de la mise à jour.';
            error.hidden = false;
        }
    } catch (e) {
        console.error('Erreur lors de la mise à jour du ticket:', e);
        error.textContent = 'Erreur réseau lors de la mise à jour.';
        error.hidden = false;
    }
}

/* ---------- Équipe & Accès (Super Admin) ---------- */

// Libellés des permissions pour l'affichage.
const PERMISSION_LABELS = { products: 'Produits', sales: 'Soldes', support: 'Support' };

// Création d'un compte (POST /api/admin/users).
async function createAccount(e) {
    e.preventDefault();
    const error = document.getElementById('team-error');
    error.hidden = true;

    const permissions = Array.from(
        document.querySelectorAll('input[name="team-perm"]:checked')
    ).map(input => input.value);

    const payload = {
        username: document.getElementById('team-username').value.trim(),
        password: document.getElementById('team-password').value,
        role: document.getElementById('team-role').value,
        permissions
    };

    try {
        const response = await apiFetch('/api/admin/users', {
            method: 'POST',
            body: JSON.stringify(payload)
        });

        if (response.ok) {
            document.getElementById('team-form').reset();
            alert(`Compte « ${payload.username} » créé.`);
            loadUsers();
        } else {
            const result = await response.json().catch(() => ({}));
            error.textContent = result.error || 'Erreur lors de la création.';
            error.hidden = false;
        }
    } catch (err) {
        console.error('Erreur lors de la création du compte:', err);
        error.textContent = 'Erreur réseau lors de la création.';
        error.hidden = false;
    }
}

/* ---------- Équipe & Accès — liste des comptes (suite) ---------- */

// Libellés lisibles des rôles de compte.
const ACCOUNT_ROLE_LABELS = { admin: 'Admin', support: 'Support' };

// Charge et affiche la liste des comptes (Super Admin uniquement).
async function loadUsers() {
    const tbody = document.getElementById('users-tbody');
    try {
        const response = await apiFetch('/api/admin/users');
        const users = await response.json();

        tbody.innerHTML = '';

        if (!Array.isArray(users) || users.length === 0) {
            const row = document.createElement('tr');
            row.innerHTML = '<td colspan="5" style="text-align: center;">Aucun compte créé pour le moment</td>';
            tbody.appendChild(row);
            return;
        }

        // Les comptes les plus récents d'abord.
        users.slice().sort((a, b) => b.id - a.id).forEach(user => {
            const row = document.createElement('tr');
            const roleLabel = ACCOUNT_ROLE_LABELS[user.role] || user.role;
            const permissionsLabel = (Array.isArray(user.permissions) && user.permissions.length > 0)
                ? user.permissions.map(p => PERMISSION_LABELS[p] || p).join(', ')
                : '<span class="sale-none">Aucune</span>';
            const accessLabel = user.active
                ? '<span class="user-access user-access-active">Actif</span>'
                : '<span class="user-access user-access-inactive">Inactif</span>';
            const toggleLabel = user.active ? 'Désactiver' : 'Réactiver';
            row.innerHTML = `
                <td>${escapeHtml(user.username)}</td>
                <td>${escapeHtml(roleLabel)}</td>
                <td>${permissionsLabel}</td>
                <td>${accessLabel}</td>
                <td class="admin-actions">
                    <button type="button" class="btn btn-ghost btn-small" data-action="toggle">${toggleLabel}</button>
                    <button type="button" class="btn btn-danger btn-small" data-action="delete-user">Supprimer</button>
                </td>
            `;
            row.querySelector('[data-action="toggle"]').addEventListener('click', () => toggleAccountActive(user));
            row.querySelector('[data-action="delete-user"]').addEventListener('click', () => deleteAccount(user.id, user.username));
            tbody.appendChild(row);
        });
    } catch (error) {
        console.error('Erreur lors du chargement des comptes:', error);
        tbody.innerHTML = '<tr><td colspan="5" style="text-align: center;">Erreur de chargement</td></tr>';
    }
}

// Active ou désactive l'accès d'un compte (PUT /api/admin/users/:id).
async function toggleAccountActive(user) {
    const action = user.active ? 'désactiver' : 'réactiver';
    if (!confirm(`${user.active ? 'Désactiver' : 'Réactiver'} l'accès du compte « ${user.username} » ?`)) return;

    try {
        const response = await apiFetch(`/api/admin/users/${user.id}`, {
            method: 'PUT',
            body: JSON.stringify({ active: !user.active })
        });

        if (response.ok) {
            alert(`Compte « ${user.username} » ${user.active ? 'désactivé' : 'réactivé'}.`);
            loadUsers();
        } else {
            const result = await response.json().catch(() => ({}));
            alert('Erreur : ' + (result.error || 'HTTP ' + response.status));
        }
    } catch (error) {
        console.error(`Erreur lors de la ${action} du compte:`, error);
        alert('Erreur réseau lors de la mise à jour du compte.');
    }
}

// Supprime un compte (avec confirmation) — DELETE /api/admin/users/:id.
async function deleteAccount(id, username) {
    if (!confirm(`Supprimer définitivement le compte « ${username} » ?`)) return;

    try {
        const response = await apiFetch(`/api/admin/users/${id}`, { method: 'DELETE' });

        if (response.ok) {
            alert('Compte supprimé.');
            loadUsers();
        } else {
            const result = await response.json().catch(() => ({}));
            alert('Erreur : ' + (result.error || 'HTTP ' + response.status));
        }
    } catch (error) {
        console.error('Erreur lors de la suppression du compte:', error);
        alert('Erreur réseau lors de la suppression du compte.');
    }
}
