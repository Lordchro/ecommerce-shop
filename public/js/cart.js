/* ============================================================
   TechShop — public/js/cart.js
   Gestion du panier (index.html) :
   - État persisté dans localStorage (clé 'cart')
   - Ajout, suppression, changement de quantité (respect du stock)
   - Calcul des totaux, mise à jour du badge du header (+ animation)
   - Tiroir latéral du panier et modale de commande (POST /api/orders)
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
  const checkoutModal = document.getElementById('checkout-modal');
  const checkoutCloseButton = document.getElementById('checkout-close');
  const checkoutCancelButton = document.getElementById('checkout-cancel');
  const checkoutForm = document.getElementById('checkout-form');
  const checkoutCountEl = document.getElementById('checkout-count');
  const checkoutTotalEl = document.getElementById('checkout-total');
  const checkoutSuccessEl = document.getElementById('checkout-success');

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
      const price = document.createElement('div');
      price.className = 'cart-item-price';
      price.textContent = formatPrice(item.price) + ' × ' + item.quantity;
      info.append(name, price);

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

  /* ---------- Commande (checkout) ---------- */

  function openCheckout() {
    if (cart.length === 0) return;
    checkoutSuccessEl.hidden = true;
    checkoutForm.reset();
    ['error-customerName', 'error-customerEmail', 'error-customerAddress']
      .forEach(function (id) {
        document.getElementById(id).textContent = '';
      });
    checkoutCountEl.textContent = cartTotalQuantity();
    checkoutTotalEl.textContent = formatPrice(cartTotalPrice());

    checkoutModal.hidden = false;
    void checkoutModal.offsetWidth; // force le reflow pour la transition
    checkoutModal.classList.add('is-open');
    closeCart();
  }

  function closeCheckout() {
    checkoutModal.classList.remove('is-open');
    setTimeout(function () {
      checkoutModal.hidden = true;
    }, 250);
  }

  checkoutButton.addEventListener('click', openCheckout);
  checkoutCloseButton.addEventListener('click', closeCheckout);
  checkoutCancelButton.addEventListener('click', closeCheckout);

  /** Valide les champs du formulaire de commande. */
  function validateCheckoutForm() {
    const fields = [
      {
        inputId: 'customer-name',
        errorId: 'error-customerName',
        valid: function (v) { return v.length >= 2; },
      },
      {
        inputId: 'customer-email',
        errorId: 'error-customerEmail',
        valid: function (v) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v); },
      },
      {
        inputId: 'customer-address',
        errorId: 'error-customerAddress',
        valid: function (v) { return v.length >= 5; },
      },
    ];

    let ok = true;
    fields.forEach(function (field) {
      const input = document.getElementById(field.inputId);
      const errorEl = document.getElementById(field.errorId);
      if (!field.valid(input.value.trim())) {
        errorEl.textContent = 'Champ invalide.';
        ok = false;
      } else {
        errorEl.textContent = '';
      }
    });
    return ok;
  }

  // Soumission de la commande : POST /api/orders
  checkoutForm.addEventListener('submit', function (e) {
    e.preventDefault();
    if (cart.length === 0 || !validateCheckoutForm()) return;

    const payload = {
      items: cart.map(function (item) {
        return { id: item.id, quantity: item.quantity };
      }),
      customer: {
        name: document.getElementById('customer-name').value.trim(),
        email: document.getElementById('customer-email').value.trim(),
        address: document.getElementById('customer-address').value.trim(),
      },
    };

    fetch('/api/orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
      .then(function (response) {
        return response.json().then(function (data) {
          return { ok: response.ok, data: data };
        });
      })
      .then(function (result) {
        if (!result.ok) {
          throw new Error(result.data.error || 'Erreur inconnue.');
        }
        checkoutSuccessEl.hidden = false;
        cart = [];
        saveCart();
        renderCart();
        // Rafraîchit l'affichage du stock côté catalogue (catalog.js)
        if (window.Catalog) window.Catalog.reload();
        setTimeout(closeCheckout, 2500);
      })
      .catch(function (error) {
        console.error('[commande] Erreur :', error);
        alert('❌ ' + error.message);
      });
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