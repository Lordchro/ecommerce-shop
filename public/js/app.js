/* ============================================================
   TechShop — public/js/app.js
   Étape 4 : gestion du catalogue
   - Chargement des produits via GET /api/products
   - Rendu des cartes dans #products-grid (image, nom, catégorie,
     prix en €, stock, bouton "Ajouter au panier")
   - Recherche en temps réel (#search-input)
   - Filtrage par catégorie (#category-filter)
   - Tri par prix / nom (#sort-select)
   Le panier (étapes suivantes) ne sera branché sur les boutons
   qu'après cette étape.
   ============================================================ */

(function () {
  'use strict';

  /* ---------- Constantes ---------- */

  const API_PRODUCTS_URL = '/api/products';
  const DEFAULT_CATEGORY = 'all';
  const DEFAULT_SORT = 'price-asc';

  /* ---------- État ---------- */

  let allProducts = []; // Cache des produits retournés par l'API
  let searchTerm = '';
  let activeCategory = DEFAULT_CATEGORY;
  let sortMode = DEFAULT_SORT;

  /* ---------- Références DOM ---------- */

  const gridEl = document.getElementById('products-grid');
  const filtersEl = document.getElementById('filters');
  const searchForm = document.getElementById('search-form');
  const searchInput = document.getElementById('search-input');
  const sortSelect = document.getElementById('sort-select');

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

  /** Normalise une chaîne : minuscules, sans accents (pour la recherche). */
  function normalize(text) {
    return String(text || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
  }

  /** Met la première lettre en majuscule pour l'affichage des libellés. */
  function capitalize(text) {
    const value = String(text || '').trim();
    if (!value) return '';
    return value.charAt(0).toUpperCase() + value.slice(1);
  }

  /* ---------- Chargement des produits ---------- */

  function loadProducts() {
    return fetch(API_PRODUCTS_URL, { headers: { Accept: 'application/json' } })
      .then(function (response) {
        if (!response.ok) {
          throw new Error('HTTP ' + response.status);
        }
        return response.json();
      })
      .then(function (products) {
        if (!Array.isArray(products)) {
          throw new Error("Réponse inattendue de l'API (attendu : tableau).");
        }
        allProducts = products;
        renderCategoryFilters();
        renderProducts();
      })
      .catch(function (error) {
        console.error('[catalogue] Impossible de charger les produits :', error);
        renderState(
          '⚠️',
          'Impossible de charger le catalogue.',
          'Vérifiez que le serveur est démarré, puis rechargez la page.'
        );
        updateCount(0);
      });
  }

  /* ---------- Filtres par catégorie (chips dynamiques) ---------- */

  /**
   * (Re)construit les chips de catégories depuis les produits chargés.
   * Les catégories sont dédupliquées en ignorant la casse et les accents
   * (« Audio » et « audio » ne donnent qu'une seule chip).
   */
  function renderCategoryFilters() {
    const categories = [];
    const seen = {};

    allProducts.forEach(function (product) {
      const raw = String(product.category || '').trim();
      const key = normalize(raw);
      if (!raw || seen[key]) return;
      seen[key] = true;
      categories.push({ key: key, label: capitalize(raw) });
    });

    categories.sort(function (a, b) {
      return a.label.localeCompare(b.label, 'fr');
    });

    // Si la catégorie active n'existe plus, on revient à « Tous ».
    if (activeCategory !== DEFAULT_CATEGORY && !seen[activeCategory]) {
      activeCategory = DEFAULT_CATEGORY;
    }

    filtersEl.innerHTML = '';
    const chips = [{ key: DEFAULT_CATEGORY, label: 'Tous' }].concat(categories);
    chips.forEach(function (chip) {
      const button = document.createElement('button');
      button.className = 'chip';
      if (chip.key === activeCategory) {
        button.classList.add('is-active');
      }
      button.dataset.category = chip.key;
      button.textContent = chip.label;
      filtersEl.appendChild(button);
    });
  }

  /* ---------- Recherche + filtre + tri ---------- */

  /** Applique la recherche, la catégorie et le tri sur le cache. */
  function getVisibleProducts() {
    const term = normalize(searchTerm.trim());

    const filtered = allProducts.filter(function (product) {
      // Comparaison insensible à la casse et aux accents :
      // activeCategory est stocké déjà normalisé (voir renderCategoryFilters).
      const matchesCategory =
        activeCategory === DEFAULT_CATEGORY ||
        normalize(product.category) === activeCategory;
      if (!matchesCategory) return false;
      if (!term) return true;
      return [product.name, product.category, product.description].some(
        function (field) { return normalize(field).includes(term); }
      );
    });

    const sorters = {
      'price-asc': function (a, b) { return a.price - b.price; },
      'price-desc': function (a, b) { return b.price - a.price; },
      'name-asc': function (a, b) { return a.name.localeCompare(b.name, 'fr'); },
      'name-desc': function (a, b) { return b.name.localeCompare(a.name, 'fr'); },
    };
    const sorter = sorters[sortMode] || sorters['price-asc'];

    return filtered.slice().sort(sorter);
  }

  /* ---------- Rendu ---------- */

  function renderProducts() {
    const list = getVisibleProducts();
    updateCount(list.length);

    if (list.length === 0) {
      renderState(
        '🔍',
        'Aucun produit trouvé.',
        'Essayez de modifier votre recherche ou de changer de catégorie.'
      );
      return;
    }

    gridEl.innerHTML = '';
    const fragment = document.createDocumentFragment();
    list.forEach(function (product) {
      fragment.appendChild(createProductCard(product));
    });
    gridEl.appendChild(fragment);
  }

  /** Affiche un état vide / erreur centré dans la grille. */
  function renderState(icon, title, detail) {
    gridEl.innerHTML = '';
    const box = document.createElement('div');
    box.style.cssText =
      'grid-column:1 / -1; text-align:center; padding:3rem 1rem; color:var(--text-secondary);';

    const iconEl = document.createElement('div');
    iconEl.textContent = icon;
    iconEl.style.fontSize = '3rem';

    const titleEl = document.createElement('p');
    titleEl.textContent = title;
    titleEl.style.cssText =
      'font-weight:600; color:var(--text); margin:0.5rem 0 0.25rem;';

    const detailEl = document.createElement('p');
    detailEl.textContent = detail;
    detailEl.style.margin = '0';

    box.append(iconEl, titleEl, detailEl);
    gridEl.appendChild(box);
  }

  /** Met à jour le compteur « X produits ». */
  function updateCount(count) {
    const productCountEl = document.getElementById('product-count');
      if (productCountEl) {
        productCountEl.textContent = count === 1 ? '1 produit' : count + ' produits';
      }
  }

  /* ---------- Carte produit ---------- */

  /** Fabrique une carte produit complète (sans l'ajouter au DOM). */
  function createProductCard(product) {
    const card = document.createElement('article');
    card.className = 'product-card';
    card.dataset.id = product.id;
    card.dataset.price = product.price;
    card.dataset.stock = product.stock;

    // Append image and body
    card.append(
      createCardImage(product),
      createCardBody(product)
    );
    // Make the whole card clickable
    card.style.cursor = 'pointer';
    card.addEventListener('click', function (e) {
      // Ignore clicks on the "Add to cart" button inside the card
      if (e.target.closest('.add-to-cart-btn')) return;
      console.log('Card clicked, redirecting', product.id);
      // Redirect to product detail page with query param id
      window.location.href = `product.html?id=${encodeURIComponent(product.id)}`;
    });
    return card;
  }

  /** Image du produit avec repli emoji par catégorie. */
  function createCardImage(product) {
    const figure = document.createElement('figure');
    figure.className = 'product-image';

    const img = document.createElement('img');
    img.src = product.image;
    img.alt = product.name;
    img.loading = 'lazy';
    img.onerror = function () {
      img.onerror = null;
      img.src = '';
      figure.classList.add('has-fallback');
    };

    figure.appendChild(img);
    return figure;
  }

  /** Corps de la carte : catégorie, nom, prix, stock, bouton. */
  function createCardBody(product) {
    const body = document.createElement('div');
    body.className = 'product-body';

    body.appendChild(createBadge(product));

    const title = document.createElement('h3');
    title.className = 'product-name';
    title.textContent = product.name;
    body.appendChild(title);

    const priceRow = document.createElement('div');
    priceRow.className = 'product-price-row';

    const price = document.createElement('span');
    price.className = 'product-price';
    price.textContent = formatPrice(product.price);
    priceRow.appendChild(price);

    priceRow.appendChild(createStockBadge(product));
    body.appendChild(priceRow);

    body.appendChild(createAddButton(product));
    return body;
  }

  /** Badge : catégorie (ou « Nouveau » si isNew). */
  function createBadge(product) {
    const badge = document.createElement('span');
    badge.className = 'badge';
    if (product.isNew) {
      badge.classList.add('badge--new');
      badge.textContent = 'Nouveau';
    } else {
      badge.classList.add('badge--category');
      badge.textContent = product.category;
    }
    return badge;
  }

  /** Badge de stock (vert si dispo, orange sinon, rouge si épuisé). */
  function createStockBadge(product) {
    const stock = Number(product.stock) || 0;
    const badge = document.createElement('span');
    badge.className = 'stock';

    if (stock === 0) {
      badge.classList.add('stock--out');
      badge.textContent = 'Épuisé';
    } else if (stock <= 5) {
      badge.classList.add('stock--low');
      badge.textContent = 'Plus que ' + stock + ' en stock';
    } else {
      badge.classList.add('stock--ok');
      badge.textContent = 'En stock (' + stock + ')';
    }
    return badge;
  }

  /** Bouton « Ajouter au panier ». */
  function createAddButton(product) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'add-btn';
    button.classList.add('add-to-cart-btn');

    button.textContent = '🛒 Ajouter au panier';
    button.dataset.productId = product.id;
    button.disabled = (Number(product.stock) || 0) === 0;
    if (button.disabled) {
      button.textContent = 'Indisponible';
    }
    // Branchement du clic : ajoute le produit au panier
    button.addEventListener('click', function (e) {
      e.stopPropagation(); // évite la redirection vers product.html
      addToCart(product);
    });
    return button;
  }

  /* ---------- Panier : état ---------- */

  const CART_STORAGE_KEY = 'cart';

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
        price: product.price,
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
        loadProducts(); // rafraîchit l'affichage du stock
        setTimeout(closeCheckout, 2500);
      })
      .catch(function (error) {
        console.error('[commande] Erreur :', error);
        alert('❌ ' + error.message);
      });
  });

  /* ---------- Événements ---------- */

  searchInput.addEventListener('input', function () {
    searchTerm = searchInput.value;
    renderProducts();
  });

  // Gestion des filtres par catégorie (boutons chips générés par JS)
  filtersEl.addEventListener('click', function (event) {
    if (event.target.classList.contains('chip')) {
      activeCategory = normalize(event.target.dataset.category) || DEFAULT_CATEGORY;
      Array.prototype.forEach.call(
        filtersEl.querySelectorAll('.chip'),
        function (chip) {
          chip.classList.toggle('is-active', chip === event.target);
        }
      );
      renderProducts();
    }
  });

  sortSelect.addEventListener('change', function () {
    sortMode = sortSelect.value;
    renderProducts();
  });

  /* ---------- Paramètres (devise, thème…) ---------- */

  // Recalcule les prix affichés quand la devise change depuis le menu Paramètres
  document.addEventListener('settings-updated', function () {
    renderProducts();
    renderCart();
  });

  /* ---------- Initialisation ---------- */

  loadProducts();
  renderCart();
})();


