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