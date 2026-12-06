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