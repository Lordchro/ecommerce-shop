/* ---------- Produits ---------- */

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