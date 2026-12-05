// Gestion de la page d'administration
// Les requêtes d'écriture (POST/PUT/DELETE /api/products) envoient le
// mot de passe admin dans le header "x-admin-key" (vérifié côté serveur).

const ADMIN_KEY_STORAGE = 'techshop-admin-key';

// Produit en cours de modification (null = mode ajout)
let editingProductId = null;

document.addEventListener('DOMContentLoaded', function() {
    // --- Mot de passe admin -------------------------------------------------
    const adminKeyInput = document.getElementById('admin-key');

    // Mémorise le mot de passe pour la session courante
    const savedKey = sessionStorage.getItem(ADMIN_KEY_STORAGE);
    if (savedKey) adminKeyInput.value = savedKey;

    adminKeyInput.addEventListener('input', function() {
        sessionStorage.setItem(ADMIN_KEY_STORAGE, adminKeyInput.value);
    });

    // --- Formulaire d'ajout / modification de produit -----------------------
    const productForm = document.getElementById('product-form');
    const cancelButton = document.getElementById('product-cancel-edit');

    productForm.addEventListener('submit', async function(e) {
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
            const response = await adminFetch(url, {
                method: isEdit ? 'PUT' : 'POST',
                body: JSON.stringify(productData)
            });

            const result = await response.json();

            if (response.ok) {
                alert(isEdit ? 'Produit modifié avec succès !' : 'Produit ajouté avec succès !');
                exitEditMode();
                loadProducts();
            } else if (response.status === 401) {
                alert('Accès refusé : mot de passe admin incorrect.');
            } else {
                alert('Erreur : ' + result.error);
            }
        } catch (error) {
            console.error('Erreur lors de l\'envoi du produit:', error);
            alert('Erreur réseau lors de l\'envoi du produit.');
        }
    });

    cancelButton.addEventListener('click', exitEditMode);

    // --- Chargement initial --------------------------------------------------
    loadProducts();
    loadOrders();
});

// Renvoie le mot de passe admin saisi (ou chaîne vide)
function getAdminKey() {
    const input = document.getElementById('admin-key');
    return input ? input.value.trim() : '';
}

// fetch générique qui ajoute le header x-admin-key
function adminFetch(url, options = {}) {
    const headers = Object.assign(
        { 'Content-Type': 'application/json' },
        options.headers || {}
    );
    headers['x-admin-key'] = getAdminKey();
    return fetch(url, Object.assign({}, options, { headers }));
}
// Bascule le formulaire du mode "modification" au mode "ajout"
function exitEditMode() {
    editingProductId = null;
    document.getElementById('product-form').reset();
    document.getElementById('product-form-title').textContent = 'Ajouter un nouveau produit';
    document.getElementById('product-submit').textContent = 'Ajouter le produit';
    document.getElementById('product-cancel-edit').hidden = true;
}

// Passe le formulaire en mode édition pré-rempli avec le produit choisi
function editProduct(product) {
    editingProductId = product.id;
    document.getElementById('name').value = product.name;
    document.getElementById('category').value = product.category;
    document.getElementById('price').value = product.price;
    document.getElementById('image').value = product.image || '';
    document.getElementById('description').value = product.description || '';
    document.getElementById('stock').value = product.stock;
    document.getElementById('product-form-title').textContent = `Modifier le produit « ${product.name} »`;
    document.getElementById('product-submit').textContent = 'Enregistrer les modifications';
    document.getElementById('product-cancel-edit').hidden = false;
    document.getElementById('product-form').scrollIntoView({ behavior: 'smooth' });
}

// Supprime un produit (avec confirmation)
async function deleteProduct(id, name) {
    if (!confirm(`Supprimer le produit « ${name} » ?`)) return;

    try {
        const response = await adminFetch(`/api/products/${id}`, { method: 'DELETE' });

        if (response.ok) {
            alert('Produit supprimé.');
            if (editingProductId === id) exitEditMode();
            loadProducts();
        } else if (response.status === 401) {
            alert('Accès refusé : mot de passe admin incorrect.');
        } else {
            const result = await response.json();
            alert('Erreur : ' + result.error);
        }
    } catch (error) {
        console.error('Erreur lors de la suppression du produit:', error);
        alert('Erreur réseau lors de la suppression du produit.');
    }
}

// Charge et affiche la liste des produits
async function loadProducts() {
    const tbody = document.getElementById('products-tbody');
    try {
        const response = await fetch('/api/products');
        const products = await response.json();

        tbody.innerHTML = '';

        if (products.length === 0) {
            const row = document.createElement('tr');
            row.innerHTML = '<td colspan="6" style="text-align: center;">Aucun produit enregistré</td>';
            tbody.appendChild(row);
            return;
        }

        products.forEach(product => {
            const row = document.createElement('tr');
            row.innerHTML = `
                <td>${product.id}</td>
                <td>${product.name}</td>
                <td>${product.category}</td>
                <td>${Number(product.price).toFixed(2)}</td>
                <td>${product.stock}</td>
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
        tbody.innerHTML = '<tr><td colspan="6" style="text-align: center;">Erreur de chargement</td></tr>';
    }
}

// Charge et affiche les commandes
async function loadOrders() {
    try {
        const response = await fetch('/api/orders');
        const orders = await response.json();

        const tbody = document.getElementById('orders-tbody');
        tbody.innerHTML = '';

        if (orders.length === 0) {
            const row = document.createElement('tr');
            row.innerHTML = '<td colspan="5" style="text-align: center;">Aucune commande enregistrée</td>';
            tbody.appendChild(row);
            return;
        }

        orders.forEach(order => {
            const date = new Date(order.createdAt);
            const formattedDate = date.toLocaleDateString('fr-FR', {
                day: '2-digit',
                month: '2-digit',
                year: 'numeric',
                hour: '2-digit',
                minute: '2-digit'
            });

            const customerName = order.customer?.name || 'Client inconnu';

            const row = document.createElement('tr');
            row.innerHTML = `
                <td>${order.id}</td>
                <td>${formattedDate}</td>
                <td>${customerName}</td>
                <td>${order.items.map(item => `${item.name} (x${item.quantity})`).join('<br>')}</td>
                <td>${Number(order.total).toFixed(2)}</td>
            `;

            tbody.appendChild(row);
        });
    } catch (error) {
        console.error('Erreur lors du chargement des commandes:', error);
        const tbody = document.getElementById('orders-tbody');
        tbody.innerHTML = '<tr><td colspan="5" style="text-align: center;">Erreur de chargement</td></tr>';
    }
}
