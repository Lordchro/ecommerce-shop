/* ============================================================
   TechShop — public/js/product.js
   Page détail produit (product.html?id=X).
   - Charge le produit via GET /api/products/:id (corrige le
     bug de comparaison id nombre/chaîne de l'ancienne version)
   - Affiche image, nom, catégorie, prix, description, stock
   - Sélection de quantité (plafonnée par le stock) et ajout au
     panier via js/cart-store.js (même format que index.html)
   - Tiroir panier : rendu, retrait d'article, total
   ============================================================ */

(function () {
  'use strict';

  /* ---------- Utilitaires ---------- */

  /** Formate un prix dans la devise choisie (menu Paramètres, ex. 1499.99 -> « 1 499,99 € »). */
  function formatPrice(price) {
    const currency =
      (window.SettingsStore && window.SettingsStore.get().currency) || 'EUR';
    return new Intl.NumberFormat('fr-FR', {
      style: 'currency',
      currency: currency === 'USD' ? 'USD' : 'EUR',
    }).format(Number(price) || 0);
  }

  /** Affiche une notification éphémère en bas à droite. */
  function showToast(message) {
    const toast = document.createElement('div');
    toast.textContent = message;
    Object.assign(toast.style, {
      position: 'fixed',
      bottom: '1rem',
      right: '1rem',
      padding: '0.75rem 1rem',
      background: '#111',
      color: '#fff',
      borderRadius: '6px',
      opacity: '0.95',
      zIndex: '200',
    });
    document.body.appendChild(toast);
    setTimeout(function () { toast.remove(); }, 2000);
  }

  /** Remplace la zone produit par un message d'erreur. */
  function renderError(message) {
    const info = document.getElementById('product-info');
    if (!info) return;
    info.innerHTML = '';

    const title = document.createElement('h1');
    title.textContent = '⚠️ ' + message;

    const back = document.createElement('a');
    back.href = 'index.html';
    back.className = 'btn btn-primary';
    back.textContent = 'Retour à la boutique';

    info.append(title, back);
  }

  /* ---------- Panier : compteur du header ---------- */

  function refreshCartCount() {
    const countEl = document.getElementById('cart-count');
    if (countEl) countEl.textContent = window.CartStore.getCartCount();
  }

  /* ---------- Panier : tiroir latéral ---------- */

  const cartDrawer = document.getElementById('cart-drawer');
  const cartOverlay = document.getElementById('cart-overlay');
  const cartButton = document.getElementById('cart-button');
  const cartCloseButton = document.getElementById('cart-close');
  const cartItemsEl = document.getElementById('cart-items');
  const cartTotalEl = document.getElementById('cart-total');

  function openCart() {
    if (!cartDrawer || !cartOverlay) return;
    renderCartDrawer();
    cartOverlay.hidden = false;
    cartOverlay.classList.add('is-visible');
    cartDrawer.classList.add('is-open');
    cartDrawer.setAttribute('aria-hidden', 'false');
  }

  function closeCart() {
    if (!cartDrawer || !cartOverlay) return;
    cartOverlay.classList.remove('is-visible');
    cartDrawer.classList.remove('is-open');
    cartDrawer.setAttribute('aria-hidden', 'true');
    setTimeout(function () {
      cartOverlay.hidden = true;
    }, 300); // après la transition CSS
  }

  /** Rend le contenu du panier dans le tiroir. */
  function renderCartDrawer() {
    if (!cartItemsEl || !cartTotalEl) return;

    const cart = window.CartStore.loadCart();
    const total = cart.reduce(function (sum, item) {
      return sum + Number(item.price) * item.quantity;
    }, 0);
    cartTotalEl.textContent = formatPrice(total);

    cartItemsEl.innerHTML = '';

    if (cart.length === 0) {
      const empty = document.createElement('li');
      empty.textContent = 'Votre panier est vide.';
      empty.style.cssText =
        'padding:1rem; color:var(--color-muted); list-style:none;';
      cartItemsEl.appendChild(empty);
      return;
    }

    cart.forEach(function (item) {
      const li = document.createElement('li');
      li.className = 'cart-item';
      li.dataset.id = item.id;

      const thumb = document.createElement('img');
      thumb.className = 'cart-item-thumb';
      thumb.src = item.image || '';
      thumb.alt = item.name;

      const info = document.createElement('div');
      const name = document.createElement('div');
      name.className = 'cart-item-name';
      name.textContent = item.name;
      const price = document.createElement('div');
      price.className = 'cart-item-price';
      price.textContent = formatPrice(item.price) + ' × ' + item.quantity;
      info.append(name, price);

      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'cart-item-remove';
      remove.textContent = '✕';
      remove.setAttribute('aria-label', 'Retirer l\u2019article');

      li.append(thumb, info, remove);
      cartItemsEl.appendChild(li);
    });
  }

  // Retrait d'un article (délégation d'événements)
  if (cartItemsEl) {
    cartItemsEl.addEventListener('click', function (e) {
      const btn = e.target.closest('.cart-item-remove');
      if (!btn) return;
      const li = btn.closest('.cart-item');
      if (!li) return;
      window.CartStore.removeItem(Number(li.dataset.id));
      refreshCartCount();
      renderCartDrawer();
    });
  }

  if (cartButton) cartButton.addEventListener('click', openCart);
  if (cartCloseButton) cartCloseButton.addEventListener('click', closeCart);
  if (cartOverlay) cartOverlay.addEventListener('click', closeCart);

  /* ---------- Page produit ---------- */

  /** Dernier produit affiché (pour recalculer le prix au changement de devise). */
  let lastProduct = null;

  /** Remplit la page avec le produit reçu de l'API. */
  function renderProduct(product) {
    lastProduct = product;
    const stock = Number(product.stock) || 0;

    document.title = product.name + ' – TechShop';

    // Fil d'Ariane
    const crumbCategory = document.getElementById('breadcrumb-category');
    const crumbTitle = document.getElementById('breadcrumb-title');
    if (crumbCategory) crumbCategory.textContent = product.category;
    if (crumbTitle) crumbTitle.textContent = product.name;

    // Galerie : image du produit
    const gallery = document.getElementById('product-gallery');
    if (gallery) {
      gallery.innerHTML = '';
      const img = document.createElement('img');
      img.src = product.image || '';
      img.alt = product.name;
      img.onerror = function () {
        img.onerror = null;
        img.src = '';
        img.alt = 'Image indisponible';
      };
      gallery.appendChild(img);
    }

    // Informations de base
    const titleEl = document.getElementById('product-title');
    const badgeEl = document.getElementById('product-badge');
    const priceEl = document.getElementById('product-price');
    const descEl = document.getElementById('product-description');
    if (titleEl) titleEl.textContent = product.name;
    if (badgeEl) {
      badgeEl.className =
        stock > 0 ? 'badge badge--category' : 'badge badge--out';
      badgeEl.textContent =
        stock > 0 ? 'En stock (' + stock + ')' : 'Indisponible';
    }
    if (priceEl) priceEl.textContent = formatPrice(product.price);
    if (descEl) descEl.textContent = product.description || '';

    // Option de quantité d'achat : compteur − / + plafonné par le stock (max 10)
    const qtyInput = document.getElementById('product-qty');
    const qtyMinus = document.getElementById('qty-minus');
    const qtyPlus = document.getElementById('qty-plus');
    const maxQty = Math.min(10, Math.max(1, stock));
    let currentQty = 1;

    /** Applique une quantité au champ et met à jour l'état des boutons. */
    function setQty(value) {
      currentQty = Math.min(maxQty, Math.max(1, Math.floor(Number(value) || 1)));
      if (qtyInput) qtyInput.value = String(currentQty);
      if (qtyMinus) qtyMinus.disabled = stock === 0 || currentQty <= 1;
      if (qtyPlus) qtyPlus.disabled = stock === 0 || currentQty >= maxQty;
    }

    if (stock === 0) {
      setQty(1);
    } else {
      setQty(1);
      if (qtyMinus) qtyMinus.addEventListener('click', function () { setQty(currentQty - 1); });
      if (qtyPlus) qtyPlus.addEventListener('click', function () { setQty(currentQty + 1); });
      if (qtyInput) {
        // Saisie directe : bornée au stock, minimum 1
        qtyInput.addEventListener('change', function () { setQty(qtyInput.value); });
        qtyInput.addEventListener('input', function () {
          if (Number(qtyInput.value) > maxQty) qtyInput.value = String(maxQty);
        });
      }
    }

    // Bouton « Ajouter au panier »
    const addBtn = document.getElementById('add-to-cart-btn');
    if (addBtn) {
      if (stock === 0) {
        addBtn.disabled = true;
        addBtn.textContent = 'Indisponible';
      } else {
        addBtn.addEventListener('click', function () {
          const quantity = qtyInput ? parseInt(qtyInput.value, 10) || 1 : 1;
          const result = window.CartStore.addToCart(product, quantity);
          if (!result.ok) {
            alert(result.message);
            return;
          }
          refreshCartCount();
          showToast('✅ ' + quantity + ' × « ' + product.name + ' » ajouté au panier');
          openCart();
        });
      }
    }
  }

  /** Charge le produit via l'API à partir du paramètre ?id=. */
  function init() {
    refreshCartCount();

    const params = new URLSearchParams(window.location.search);
    const rawId = params.get('id');
    const id = Number(rawId);

    if (rawId === null || !Number.isInteger(id) || id <= 0) {
      renderError('Identifiant de produit invalide.');
      return;
    }

    fetch('/api/products/' + encodeURIComponent(id), {
      headers: { Accept: 'application/json' },
    })
      .then(function (response) {
        if (!response.ok) throw new Error('HTTP ' + response.status);
        return response.json();
      })
      .then(renderProduct)
      .catch(function (error) {
        console.error('[produit] Impossible de charger le produit :', error);
        renderError('Produit introuvable.');
      });
  }

  // Devise changée depuis le menu Paramètres : on recalcule les prix affichés
  document.addEventListener('settings-updated', function () {
    const priceEl = document.getElementById('product-price');
    if (lastProduct && priceEl) priceEl.textContent = formatPrice(lastProduct.price);
    if (cartTotalEl && cartDrawer && cartDrawer.classList.contains('is-open')) {
      renderCartDrawer();
    }
  });

  // Initialisation au chargement du DOM
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();