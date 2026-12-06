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