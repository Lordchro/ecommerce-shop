/* ============================================================
   TechShop — public/js/catalog.js
   Catalogue produits (index.html) :
   - Chargement des produits via GET /api/products
   - Rendu des cartes dans #products-grid (image, nom, catégorie,
     prix en €, stock, bouton « Ajouter au panier »)
   - Recherche en temps réel (#search-input)
   - Filtrage par catégorie (chips dynamiques dans #filters)
   - Tri (#sort-select dans le header) : default / price-asc / price-desc /
     date-desc (createdAt) / updated-desc (updatedAt)
   - Vues : accueil Bento par défaut (grille classique + compteur masqués) ;
     recherche / catégorie / tri → vue catalogue filtré avec bouton
     « ← Retour à l'accueil » (applyViewMode / resetToBentoView)
   Le panier est géré par js/cart.js (window.Cart) ; la commande
   POST /api/orders et le rafraîchissement du stock passent par
   window.Catalog.reload().
   Ordre de chargement : settings.js → cart.js → catalog.js
   ============================================================ */

(function () {
  'use strict';

  /* ---------- Constantes ---------- */

  const API_PRODUCTS_URL = '/api/products';
  const DEFAULT_CATEGORY = 'all';
  const DEFAULT_SORT = 'default';

  /* ---------- État ---------- */

  let allProducts = []; // Cache des produits retournés par l'API
  let searchTerm = '';
  let activeCategory = DEFAULT_CATEGORY;
  let sortMode = DEFAULT_SORT;

  /* ---------- Références DOM ---------- */

  const gridEl = document.getElementById('products-grid');
  // Barre de catégories du header (étage 2) : remplace l'ancienne zone #filters
  const headerCategoryBar = document.querySelector('.header-categories');
  const searchInput = document.getElementById('search-input');
  const sortSelect = document.getElementById('sort-select');
  // Accueil Bento : bandeau promos + cartes collections (absents hors index.html)
  const dealsStripEl = document.getElementById('deals-strip');
  const bentoGridEl = document.getElementById('bento-grid');
  const homeBentoEl = document.querySelector('.home-bento');
  const catalogueEl = document.querySelector('.catalogue');
  const filtersBarEl = document.querySelector('.filters-bar');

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
   */
  function getSalePrice(product) {
    const pct = Number(product.discountPercent) || 0;
    if (product.onSale && pct > 0) {
      return Math.round(product.price * (1 - pct / 100) * 100) / 100;
    }
    return Number(product.price) || 0;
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
        renderDealsStrip();
        renderBentoGrid();
        if (bentoGridEl) bentoGridEl.removeAttribute('aria-busy');
      })
      .catch(function (error) {
        console.error('[catalogue] Impossible de charger les produits :', error);
        // En cas d'erreur, on bascule sur la vue classique pour que le
        // message d'erreur soit visible (la grille Bento est masquée).
        if (homeBentoEl) homeBentoEl.hidden = true;
        if (gridEl) gridEl.hidden = false;
        renderState(
          '⚠️',
          'Impossible de charger le catalogue.',
          'Vérifiez que le serveur est démarré, puis rechargez la page.'
        );
        updateCount(0);
        if (bentoGridEl) bentoGridEl.removeAttribute('aria-busy');
      });
  }

  /* ---------- Filtres par catégorie (barre du header) ---------- */

  /**
   * Synchronise la barre de catégories du header avec l'état courant :
   * - déduplique les catégories réelles des produits (casse/accents ignorés) ;
   * - masque les boutons dont la catégorie n'existe plus dans le catalogue ;
   * - pose la classe .is-active sur la catégorie courante (ou « Toutes »).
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

    if (!headerCategoryBar) return;
    Array.prototype.forEach.call(
      headerCategoryBar.querySelectorAll('.category-link'),
      function (link) {
        const key = normalize(link.dataset.category || '');
        link.hidden = seen[key] !== true;
        link.classList.toggle('is-active', key === activeCategory);
      }
    );
    const allBtn = headerCategoryBar.querySelector('.category-all-btn');
    if (allBtn) {
      allBtn.classList.toggle('is-active', activeCategory === DEFAULT_CATEGORY);
    }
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
      // 'default' : ordre naturel renvoyé par l'API (aucun tri).
      'default': function () { return 0; },
      'price-asc': function (a, b) { return a.price - b.price; },
      'price-desc': function (a, b) { return b.price - a.price; },
      // Tri chronologique sur les horodatages ISO (comparaison lexicographique
      // valide ; valeur '' si le champ manque → les produits sans date finissent
      // après ceux datés).
      'date-desc': function (a, b) {
        return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
      },
      'updated-desc': function (a, b) {
        return String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''));
      },
    };
    const sorter = sorters[sortMode] || sorters['default'];

    return filtered.slice().sort(sorter);
  }

  /* ---------- Rendu ---------- */

  function renderProducts() {
    const list = getVisibleProducts();
    updateCount(list.length);
    applyViewMode();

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
      'grid-column:1 / -1; text-align:center; padding:3rem 1rem; color:var(--color-muted);';

    const iconEl = document.createElement('div');
    iconEl.textContent = icon;
    iconEl.style.fontSize = '3rem';

    const titleEl = document.createElement('p');
    titleEl.textContent = title;
    titleEl.style.cssText =
      'font-weight:600; color:var(--color-text); margin:0.5rem 0 0.25rem;';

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

  /* ---------- Vues : Bento (accueil) vs catalogue filtré ---------- */

  /** Vue « accueil » par défaut : catégorie « Tous », recherche vide, tri par défaut. */
  function isDefaultView() {
    return (
      activeCategory === DEFAULT_CATEGORY &&
      !searchTerm.trim() &&
      sortMode === DEFAULT_SORT
    );
  }

  /**
   * Bascule entre la vue Bento (accueil) et la vue catalogue filtré :
   * par défaut, seule la grille Bento est visible (grille classique +
   * compteur masqués) ; dès qu'on filtre/recherche/trie, la section Bento
   * est masquée et le catalogue classique prend le relais, avec un bouton
   * « ← Retour à l'accueil » pour revenir à la vue Bento.
   */
  function applyViewMode() {
    // Logique réservée à index.html (présence de la section Bento).
    if (!homeBentoEl) return;
    const showBento = isDefaultView();

    // Vue accueil : Bento visible, grille classique + barre de filtres + compteur masqués.
    homeBentoEl.hidden = !showBento;
    if (gridEl) gridEl.hidden = showBento;
    // Masque toute la barre de filtres en vue Bento (sinon un rectangle blanc
    // vide rester affiché sous la grille, vestige de l'ancien bloc filtres/tri).
    if (filtersBarEl) filtersBarEl.hidden = showBento;
    const productCountEl = document.getElementById('product-count');
    if (productCountEl) productCountEl.hidden = showBento;

    ensureBackButton(!showBento);
  }

  /** Injecte / retire le bouton « Retour à l'accueil » dans la barre de filtres. */
  function ensureBackButton(needed) {
    if (!filtersBarEl) return;
    let button = filtersBarEl.querySelector('.catalog-back-btn');
    if (needed && !button) {
      button = document.createElement('button');
      button.type = 'button';
      button.className = 'chip catalog-back-btn';
      button.textContent = '← Retour à l\u2019accueil';
      button.addEventListener('click', resetToBentoView);
      filtersBarEl.prepend(button);
    } else if (!needed && button) {
      button.remove();
    }
  }

  /** Repart de la vue Bento : réinitialise filtre, recherche et tri. */
  function resetToBentoView() {
    activeCategory = DEFAULT_CATEGORY;
    searchTerm = '';
    sortMode = DEFAULT_SORT;
    if (searchInput) searchInput.value = '';
    if (sortSelect) sortSelect.value = DEFAULT_SORT;
    renderCategoryFilters();
    renderProducts();
    applyViewMode();
    if (homeBentoEl) {
      homeBentoEl.scrollIntoView({ behavior: 'smooth' });
    } else if (catalogueEl) {
      catalogueEl.scrollIntoView({ behavior: 'smooth' });
    }
  }

  /* ---------- Carte produit ---------- */

  /** Fabrique une carte produit complète (sans l'ajouter au DOM). */
  function createProductCard(product) {
    const card = document.createElement('article');
    card.className = 'product-card';
    card.dataset.id = product.id;
    card.dataset.price = getSalePrice(product);
    card.dataset.stock = product.stock;

    // Image + corps de la carte
    card.append(
      createCardImage(product),
      createCardBody(product)
    );
    // Toute la carte est cliquable (redirection vers la page détail)
    card.style.cursor = 'pointer';
    card.addEventListener('click', function (e) {
      // Ignore les clics sur le bouton « Ajouter au panier » dans la carte
      if (e.target.closest('.add-to-cart-btn')) return;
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
    price.textContent = formatPrice(getSalePrice(product));
    priceRow.appendChild(price);

    // Solde : badge « -X% » + ancien prix barré (si solde active)
    const pct = Number(product.discountPercent) || 0;
    if (product.onSale && pct > 0) {
      const saleBadge = document.createElement('span');
      saleBadge.className = 'sale-badge';
      saleBadge.textContent = '-' + pct + '%';
      priceRow.appendChild(saleBadge);

      const oldPrice = document.createElement('span');
      oldPrice.className = 'price-old';
      oldPrice.textContent = formatPrice(product.price);
      priceRow.appendChild(oldPrice);
    }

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

  /** Bouton « Ajouter au panier » (délégué à js/cart.js via window.Cart). */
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
    // Branchement du clic : ajoute le produit au panier (cart.js)
    button.addEventListener('click', function (e) {
      e.stopPropagation(); // évite la redirection vers product.html
      if (window.Cart) window.Cart.addToCart(product);
    });
    return button;
  }

  /* ---------- Accueil Bento (bandeau promos + cartes collections) ---------- */

  // Fonds pastel attribués aux vignettes (rotation par carte), voir shop.css
  const TILE_PASTELS = [
    'bento-tile--sky', 'bento-tile--mint', 'bento-tile--peach',
    'bento-tile--lavender', 'bento-tile--rose', 'bento-tile--slate',
  ];
  const TILE_PROMOS = ['bento-tile--promo', 'bento-tile--promo-alt'];

  /** Une solde est-elle active sur ce produit ? */
  function isOnSale(product) {
    return Boolean(product.onSale) && (Number(product.discountPercent) || 0) > 0;
  }

  /** Remplit #deals-strip avec les produits en solde (sinon les premiers produits). */
  function renderDealsStrip() {
    if (!dealsStripEl) return;
    dealsStripEl.innerHTML = '';

    const onSale = allProducts.filter(isOnSale);
    const deals = (onSale.length > 0 ? onSale : allProducts).slice(0, 10);
    if (deals.length === 0) {
      dealsStripEl.hidden = true;
      return;
    }
    dealsStripEl.hidden = false;

    const fragment = document.createDocumentFragment();
    deals.forEach(function (product) {
      fragment.appendChild(createDealCard(product));
    });
    dealsStripEl.appendChild(fragment);
  }

  /** Petite carte promo compacte (image, titre tronqué, prix soldé + ancien prix). */
  function createDealCard(product) {
    const card = document.createElement('article');
    card.className = 'deal-card';
    card.title = product.name; // le titre tronqué reste lisible au survol

    // Image (même repli emoji que createCardImage)
    const figure = document.createElement('figure');
    figure.className = 'deal-image';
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
    card.appendChild(figure);

    const title = document.createElement('span');
    title.className = 'deal-title';
    title.textContent = product.name;
    card.appendChild(title);

    const priceRow = document.createElement('div');
    priceRow.className = 'deal-price-row';

    const price = document.createElement('span');
    price.className = 'deal-price';
    price.textContent = formatPrice(getSalePrice(product));
    priceRow.appendChild(price);

    if (isOnSale(product)) {
      const oldPrice = document.createElement('span');
      oldPrice.className = 'deal-old-price';
      oldPrice.textContent = formatPrice(product.price);
      priceRow.appendChild(oldPrice);
    }
    card.appendChild(priceRow);

    // Toute la carte est cliquable (redirection vers la page détail)
    card.style.cursor = 'pointer';
    card.addEventListener('click', function () {
      window.location.href = `product.html?id=${encodeURIComponent(product.id)}`;
    });
    return card;
  }

  /** Construit #bento-grid : une carte par catégorie, sous-grille 2x2 de vignettes. */
  function renderBentoGrid() {
    if (!bentoGridEl) return;
    bentoGridEl.innerHTML = '';

    // Regrouper les produits par catégorie (dédoublonnage comme les chips)
    const groups = [];
    const seen = {};
    allProducts.forEach(function (product) {
      const raw = String(product.category || '').trim();
      if (!raw) return;
      const key = normalize(raw);
      if (!seen[key]) {
        seen[key] = { key: key, label: capitalize(raw), products: [] };
        groups.push(seen[key]);
      }
      seen[key].products.push(product);
    });
    groups.sort(function (a, b) {
      return a.label.localeCompare(b.label, 'fr');
    });
    if (groups.length === 0) {
      bentoGridEl.hidden = true;
      return;
    }
    bentoGridEl.hidden = false;

    const fragment = document.createDocumentFragment();
    groups.forEach(function (group, groupIndex) {
      fragment.appendChild(createBentoCard(group, groupIndex));
    });
    bentoGridEl.appendChild(fragment);
  }

  /** Grande carte blanche : titre + flèche « > » + sous-grille 2x2 de vignettes. */
  function createBentoCard(group, groupIndex) {
    const card = document.createElement('article');
    card.className = 'bento-card';

    // En-tête : titre en gras + flèche cliquable à droite
    const head = document.createElement('div');
    head.className = 'bento-card-head';

    const title = document.createElement('h2');
    title.textContent = group.label;
    head.appendChild(title);

    const arrow = document.createElement('button');
    arrow.type = 'button';
    arrow.className = 'bento-card-arrow';
    arrow.textContent = '›';   // « > » stylisé
    arrow.setAttribute('aria-label', 'Voir tous les produits ' + group.label);
    arrow.addEventListener('click', function () {
      applyCategoryFilter(group.key, true);
    });
    head.appendChild(arrow);
    card.appendChild(head);

    // Sous-grille 2x2 : les 4 premiers produits de la catégorie
    const subgrid = document.createElement('div');
    subgrid.className = 'bento-subgrid';
    group.products.slice(0, 4).forEach(function (product, tileIndex) {
      subgrid.appendChild(createBentoTile(product, group, groupIndex, tileIndex));
    });
    card.appendChild(subgrid);
    return card;
  }

  /** Vignette cliquable : image sur fond pastel + label court, filtre la catégorie. */
  function createBentoTile(product, group, groupIndex, tileIndex) {
    const tile = document.createElement('button');
    tile.type = 'button';
    tile.className = 'bento-tile';

    // Cartes contenant une solde : accents promo ; sinon pastels doux en rotation
    const hasSale = group.products.some(isOnSale);
    if (hasSale && tileIndex < 2) {
      tile.classList.add(TILE_PROMOS[tileIndex % TILE_PROMOS.length]);
    } else {
      tile.classList.add(TILE_PASTELS[(groupIndex + tileIndex) % TILE_PASTELS.length]);
    }

    const media = document.createElement('span');
    media.className = 'bento-tile-media';
    const img = document.createElement('img');
    img.src = product.image;
    img.alt = '';
    img.loading = 'lazy';
    img.onerror = function () {
      img.onerror = null;
      img.src = '';
      media.classList.add('has-fallback');
    };
    media.appendChild(img);
    tile.appendChild(media);

    const label = document.createElement('span');
    label.className = 'bento-tile-label';
    label.textContent = product.name;
    tile.appendChild(label);

    // Clic : filtre le catalogue sur la catégorie + recentre sur le catalogue
    tile.addEventListener('click', function () {
      applyCategoryFilter(group.key, true);
    });
    return tile;
  }

  /** Filtre le catalogue sur une catégorie (barre du header + vignettes/flèches Bento). */
  function applyCategoryFilter(categoryKey, scrollToCatalogue) {
    activeCategory = normalize(categoryKey) || DEFAULT_CATEGORY;
    // Synchronise l'état actif des boutons de la barre du header
    renderCategoryFilters();
    renderProducts();
    if (scrollToCatalogue) {
      const catalogueEl = document.querySelector('.catalogue');
      if (catalogueEl) catalogueEl.scrollIntoView({ behavior: 'smooth' });
    }
  }

  /* ---------- Événements ---------- */

  searchInput.addEventListener('input', function () {
    searchTerm = searchInput.value;
    renderProducts();
  });

  // Gestion des filtres par catégorie : boutons de la barre du header
  // (étage 2) — « Toutes les catégories » et liens de catégories.
  if (headerCategoryBar) {
    headerCategoryBar.addEventListener('click', function (event) {
      const button = event.target.closest('.category-link, .category-all-btn');
      if (button && button.dataset.category) {
        // scrollToCatalogue = true : la vue Bento est masquée et l'on
        // fait défiler jusqu'aux produits correspondants.
        applyCategoryFilter(button.dataset.category, true);
      }
    });
  }

  sortSelect.addEventListener('change', function () {
    sortMode = sortSelect.value;
    renderProducts();
    // Tri actif (≠ default) → la vue Bento est masquée par applyViewMode() :
    // on fait défiler jusqu'au catalogue pour montrer les produits triés.
    if (!isDefaultView() && catalogueEl) {
      catalogueEl.scrollIntoView({ behavior: 'smooth' });
    }
  });

  /* ---------- Paramètres (devise, thème…) ---------- */

  // Recalcule les prix affichés quand la devise change depuis le menu Paramètres
  // (le tiroir panier se recalcule de son côté dans cart.js)
  document.addEventListener('settings-updated', function () {
    renderProducts();
    renderDealsStrip();   // les prix du bandeau promos suivent la devise
  });

  /* ---------- API publique + initialisation ---------- */

  // Appelé par cart.js après une commande pour rafraîchir l'affichage du stock
  window.Catalog = {
    reload: loadProducts,
  };

  loadProducts();
})();