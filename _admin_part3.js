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
            stock: parseInt(formData.get('stock')) || 0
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
});