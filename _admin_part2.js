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
    if (name === 'support') loadTickets();
    if (name === 'team') loadUsers();
}