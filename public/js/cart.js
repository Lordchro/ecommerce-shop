/* ============================================================
   TechShop — public/js/cart.js
   Gestion du panier (index.html) :
   - État persisté dans localStorage (clé 'cart')
   - Ajout, suppression, changement de quantité (respect du stock)
   - Calcul des totaux, mise à jour du badge du header (+ animation)
   - Tiroir latéral du panier ; « Passer la commande » redirige vers la
     page checkout.html (checkout.js lit le même panier depuis localStorage)
   Expose window.Cart pour les autres scripts (catalog.js).
   Ordre de chargement : settings.js → cart.js → catalog.js
   Même clé localStorage ('cart') et même format d'article que
   js/cart-store.js (product.html) :
   { id: number, name, price, image, stock, quantity }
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

  /**
   * Prix effectif du produit : prix soldé si la solde est active
   * (onSale && discountPercent > 0), sinon prix normal.
   * Utilisé à l'ajout au panier ; le total suit ce prix (item.price).
   */
  function getSalePrice(product) {
    const pct = Number(product.discountPercent) || 0;
    if (product.onSale && pct > 0) {
      return Math.round(product.price * (1 - pct / 100) * 100) / 100;
    }
    return Number(product.price) || 0;
  }

  /* ---------- Panier : état ---------- */

  const CART_STORAGE_KEY = 'cart';

  /* ---------- Références DOM ---------- */

  const cartDrawer = document.getElementById('cart-drawer');
  const cartOverlay = document.getElementById('cart-overlay');
  const cartButton = document.getElementById('cart-button');
  const cartCloseButton = document.getElementById('cart-close');
  const cartItemsEl = document.getElementById('cart-items');
  const cartCountEl = document.getElementById('cart-count');
  const cartTotalEl = document.getElementById('cart-total');
  const checkoutButton = document.getElementById('checkout-button');

  let cart = loadCart();

  function loadCart() {
    try {
      const raw = localStorage.getItem(CART_STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch (err) {
      console.error('[panier] Impossible de charger le panier :', err);
      return [];
    }
  }

  function saveCart() {
    localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(cart));
  }

  function cartTotalQuantity() {
    return cart.reduce(function (sum, item) { return sum + item.quantity; }, 0);
  }

  function cartTotalPrice() {
    return cart.reduce(function (sum, item) {
      return sum + Number(item.price) * item.quantity;
    }, 0);
  }

  /** Ajoute un produit au panier (respect du stock). */
  function addToCart(product) {
    const stock = Number(product.stock) || 0;
    if (stock === 0) return;

    const existing = cart.find(function (item) {
      return item.id === product.id;
    });

    if (existing) {
      if (existing.quantity >= stock) {
        alert('Stock maximum atteint pour « ' + product.name + ' ».');
        return;
      }
      existing.quantity += 1;
    } else {
      cart.push({
        id: product.id,
        name: product.name,
        price: getSalePrice(product), // prix soldé si solde active
        image: product.image,
        stock: stock,
        quantity: 1,
        // Couleur éventuelle transmise par la fiche produit (sinon vide)
        color: product.color || '',
      });
    }

    saveCart();
    renderCart();
    openCart();

    // Petite animation du compteur
    cartCountEl.classList.remove('bump');
    void cartCountEl.offsetWidth; // force le reflow pour relancer l'animation
    cartCountEl.classList.add('bump');
  }

  /** Modifie la quantité d'un article (+1 / -1). */
  function changeQuantity(id, delta) {
    const item = cart.find(function (i) { return i.id === id; });
    if (!item) return;
    const next = item.quantity + delta;
    if (next <= 0) {
      removeItem(id);
      return;
    }
    if (next > (Number(item.stock) || 0)) return;
    item.quantity = next;
    saveCart();
    renderCart();
  }

  /** Retire un article du panier. */
  function removeItem(id) {
    cart = cart.filter(function (i) { return i.id !== id; });
    saveCart();
    renderCart();
  }

  /** Rend le tiroir : articles, total, bouton de commande, compteur. */
  function renderCart() {
    cartCountEl.textContent = cartTotalQuantity();
    cartTotalEl.textContent = formatPrice(cartTotalPrice());
    checkoutButton.disabled = cart.length === 0;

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
      info.append(name);
      // Couleur choisie sur la fiche produit (si présente)
      if (item.color) {
        const colorEl = document.createElement('div');
        colorEl.className = 'cart-item-variant';
        colorEl.textContent = 'Couleur : ' + item.color;
        info.append(colorEl);
      }
      const price = document.createElement('div');
      price.className = 'cart-item-price';
      price.textContent = formatPrice(item.price) + ' × ' + item.quantity;
      info.append(price);

      const qty = document.createElement('div');
      qty.className = 'cart-item-qty';

      const minus = document.createElement('button');
      minus.type = 'button';
      minus.className = 'qty-btn';
      minus.textContent = '−';
      minus.dataset.action = 'decrease';
      minus.setAttribute('aria-label', 'Diminuer la quantité');

      const qtyValue = document.createElement('span');
      qtyValue.textContent = item.quantity;

      const plus = document.createElement('button');
      plus.type = 'button';
      plus.className = 'qty-btn';
      plus.textContent = '+';
      plus.dataset.action = 'increase';
      plus.setAttribute('aria-label', 'Augmenter la quantité');
      plus.disabled = item.quantity >= (Number(item.stock) || 0);

      qty.append(minus, qtyValue, plus);

      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'cart-item-remove';
      remove.textContent = '✕';
      remove.dataset.action = 'remove';
      remove.setAttribute('aria-label', 'Retirer l\u2019article');

      li.append(thumb, info, qty, remove);
      cartItemsEl.appendChild(li);
    });
  }

  // Délégation d'événements sur les boutons des articles du panier
  cartItemsEl.addEventListener('click', function (e) {
    const btn = e.target.closest('button');
    if (!btn) return;
    const li = btn.closest('.cart-item');
    if (!li) return;
    const id = Number(li.dataset.id);
    const action = btn.dataset.action;
    if (action === 'increase') changeQuantity(id, 1);
    else if (action === 'decrease') changeQuantity(id, -1);
    else if (action === 'remove') removeItem(id);
  });

  /* ---------- Tiroir panier (ouverture / fermeture) ---------- */

  function openCart() {
    cartOverlay.hidden = false;
    cartOverlay.classList.add('is-visible');
    cartDrawer.classList.add('is-open');
    cartDrawer.setAttribute('aria-hidden', 'false');
  }

  function closeCart() {
    cartOverlay.classList.remove('is-visible');
    cartDrawer.classList.remove('is-open');
    cartDrawer.setAttribute('aria-hidden', 'true');
    setTimeout(function () {
      cartOverlay.hidden = true;
    }, 300); // après la transition CSS
  }

  cartButton.addEventListener('click', openCart);
  cartCloseButton.addEventListener('click', closeCart);
  cartOverlay.addEventListener('click', closeCart);

  /* ---------- Commande (redirection vers la page checkout) ---------- */

  // « Passer la commande » : le panier est déjà persisté dans localStorage
  // (clé 'cart', saveCart() à chaque modification), donc checkout.js le
  // retrouve tel quel. On redirige seulement si le panier n'est pas vide.
  checkoutButton.addEventListener('click', function () {
    if (cart.length === 0) return;
    window.location.href = 'checkout.html';
  });

  /* ---------- Paramètres (devise…) ---------- */

  // Recalcule le total affiché quand la devise change depuis le menu Paramètres
  document.addEventListener('settings-updated', function () {
    renderCart();
  });

  /* ---------- API publique + initialisation ---------- */

  window.Cart = {
    addToCart: addToCart,
    removeItem: removeItem,
    render: renderCart,
    count: cartTotalQuantity,
  };

  renderCart();
})();