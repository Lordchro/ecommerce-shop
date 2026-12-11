/* ============================================================
   TechShop — public/js/product.js
   Page détail produit (product.html?id=X).
   - Charge le produit via GET /api/products/:id (corrige le
     bug de comparaison id nombre/chaîne de l'ancienne version)
   - Affiche image, nom, catégorie, prix, description, stock
   - Galerie : vignettes cliquables (#product-thumbs) qui remplacent
     l'image principale (#product-gallery) au clic
   - Sélection de quantité (plafonnée par le stock) et ajout au
     panier via js/cart-store.js (même format que index.html)
   - Boutons d'action : « Ajouter au panier » + « Acheter maintenant »
     (ajoute au panier puis redirige vers l'accueil / le checkout)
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

  /**
   * Prix effectif : prix soldé si la solde est active
   * (onSale && discountPercent > 0), sinon prix normal. Si une variante
   * (couleur) est sélectionnée, c'est son prix qui sert de base.
   */
  function getSalePrice(product, variant) {
    const base = variant
      ? Number(variant.price) || 0
      : Number(product.price) || 0;
    const pct = Number(product.discountPercent) || 0;
    if (product.onSale && pct > 0) {
      return Math.round(base * (1 - pct / 100) * 100) / 100;
    }
    return base;
  }

  /** Stock effectif : stock de la variante sélectionnée, sinon stock de base. */
  function getVariantStock(product) {
    if (selectedVariant) return Number(selectedVariant.stock) || 0;
    return Number(product.stock) || 0;
  }

  /** Met à jour l'affichage du prix (soldé ou non) sur la page détail. */
  function renderSalePrice(product, variant) {
    const priceEl = document.getElementById('product-price');
    const oldEl = document.getElementById('product-price-old');
    const badgeEl = document.getElementById('product-sale-badge');
    const pct = Number(product.discountPercent) || 0;
    const onSale = product.onSale && pct > 0;
    const basePrice = variant
      ? Number(variant.price) || 0
      : Number(product.price) || 0;
    if (priceEl) priceEl.textContent = formatPrice(getSalePrice(product, variant));
    if (oldEl) {
      oldEl.hidden = !onSale;
      oldEl.textContent = onSale ? formatPrice(basePrice) : '';
    }
    if (badgeEl) {
      badgeEl.hidden = !onSale;
      badgeEl.textContent = onSale ? '-' + pct + '%' : '';
    }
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

  /* ---------- Flèche retour (header de la fiche produit) ---------- */
  // Remplace le logo dans le header de product.html : retour à la page
  // précédente si l'historique le permet, sinon redirection vers l'accueil.
  const backButton = document.getElementById('back-button');
  if (backButton) {
    backButton.addEventListener('click', function () {
      if (window.history.length > 1) {
        window.history.back();
      } else {
        window.location.href = 'index.html';
      }
    });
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

  /* ---------- État de la variante (couleur) sélectionnée ---------- */

  // Variante sélectionnée sur la fiche produit ({ name, colorHex, price,
  // stock, image }) ou null : le produit utilise alors son prix, son stock
  // et son image de base (rétrocompatibilité, produits sans variante).
  let selectedVariant = null;

  /* ---------- Galerie : image principale + vignettes cliquables ---------- */

  /**
   * Liste des images du produit pour la galerie.
   * - product.images (tableau) s'il est fourni par l'API ;
   * - sinon, plusieurs « vues » simulées dérivées de product.image via les
   *   paramètres d'image d'Unsplash (miroir, noir & blanc, recadrage zoom)
   *   pour une démo locale fonctionnelle ;
   * - sinon, la seule image disponible.
   */
  function getProductImages(product) {
    if (Array.isArray(product.images) && product.images.length > 0) {
      return product.images.slice();
    }
    const base = product.image || '';
    if (!base) return [];
    if (base.indexOf('images.unsplash.com') !== -1 && base.indexOf('?') !== -1) {
      return [
        base,
        base + '&flip=h',
        base + '&sat=-100',
        base + '&w=600&h=900&fit=crop',
      ];
    }
    return [base];
  }

  /** Construit la galerie : grande image + vignettes (#product-thumbs). */
  function buildGallery(product) {
    const gallery = document.getElementById('product-gallery');
    const thumbs = document.getElementById('product-thumbs');
    if (!gallery) return;

    const images = getProductImages(product);

    gallery.innerHTML = '';
    if (thumbs) thumbs.innerHTML = '';
    if (images.length === 0) return;

    // Grande image principale
    const mainImg = document.createElement('img');
    mainImg.src = images[0];
    mainImg.alt = product.name;
    mainImg.onerror = function () {
      mainImg.onerror = null;
      mainImg.src = '';
      mainImg.alt = 'Image indisponible';
    };
    gallery.appendChild(mainImg);

    // Vignettes cliquables (masquées automatiquement si une seule image :
    // .gallery-thumbs:empty reste vide → display:none côté CSS)
    if (!thumbs || images.length < 2) return;

    images.forEach(function (url, index) {
      const thumb = document.createElement('button');
      thumb.type = 'button';
      thumb.className = 'gallery-thumb' + (index === 0 ? ' is-active' : '');
      thumb.setAttribute('aria-label', 'Vue ' + (index + 1) + ' — ' + product.name);
      thumb.setAttribute('aria-pressed', index === 0 ? 'true' : 'false');

      const thumbImg = document.createElement('img');
      thumbImg.src = url;
      thumbImg.alt = '';
      thumbImg.loading = 'lazy';
      thumbImg.onerror = function () {
        thumbImg.onerror = null;
        thumbImg.src = '';
      };
      thumb.appendChild(thumbImg);

      // Clic : remplace l'image principale et met à jour l'état actif
      thumb.addEventListener('click', function () {
        mainImg.src = url;
        Array.prototype.forEach.call(
          thumbs.querySelectorAll('.gallery-thumb'),
          function (el) {
            const active = el === thumb;
            el.classList.toggle('is-active', active);
            el.setAttribute('aria-pressed', active ? 'true' : 'false');
          }
        );
      });

      thumbs.appendChild(thumb);
    });
  }

  /** Remplit la page avec le produit reçu de l'API. */
  function renderProduct(product) {
    lastProduct = product;

    document.title = product.name + ' – TechShop';

    // Fil d'Ariane
    const crumbCategory = document.getElementById('breadcrumb-category');
    const crumbTitle = document.getElementById('breadcrumb-title');
    if (crumbCategory) crumbCategory.textContent = product.category;
    if (crumbTitle) crumbTitle.textContent = product.name;

    // Galerie : grande image + vignettes cliquables
    buildGallery(product);

    // Lien « 4,5 · 128 avis » : redirige vers la page d'avis du produit
    const ratingLink = document.getElementById('rating-link');
    if (ratingLink) {
      ratingLink.href = 'reviews.html?id=' + encodeURIComponent(product.id);
      ratingLink.setAttribute(
        'aria-label',
        'Voir les avis clients de ' + product.name
      );
    }

    /* ---------- Sélecteur de variantes (boutons pilules) ---------- */
    // Construit à partir des variantes de l'API (product.variants :
    // [{ name, colorHex, price, stock, image }]). Sans variante valide,
    // le bloc est masqué : le produit utilise prix / stock / image de base.
    const variants = (Array.isArray(product.variants) ? product.variants : []).filter(
      function (v) {
        return v && v.name && Number(v.price) > 0;
      }
    );
    selectedVariant = variants.length > 0 ? variants[0] : null;

    const variantBlock = document.querySelector('.variant-block');
    const pillsContainer = document.getElementById('variant-pills');
    if (variants.length === 0) {
      if (variantBlock) variantBlock.hidden = true;
    } else {
      if (variantBlock) variantBlock.hidden = false;
      if (pillsContainer) {
        pillsContainer.innerHTML = '';
        variants.forEach(function (variant, index) {
          const pill = document.createElement('button');
          pill.type = 'button';
          pill.className = 'variant-pill' + (index === 0 ? ' is-active' : '');
          pill.setAttribute('aria-pressed', index === 0 ? 'true' : 'false');

          // Pastille de couleur si la variante a un code hex
          if (variant.colorHex) {
            const swatch = document.createElement('span');
            swatch.className = 'variant-swatch';
            swatch.style.background = variant.colorHex;
            swatch.setAttribute('aria-hidden', 'true');
            pill.appendChild(swatch);
          }
          pill.appendChild(document.createTextNode(variant.name));

          pill.addEventListener('click', function () {
            // La pilule cliquée devient active, les autres non
            variants.forEach(function (other) {
              const active = other === variant;
              const el = pillsContainer.children[variants.indexOf(other)];
              if (!el) return;
              el.classList.toggle('is-active', active);
              el.setAttribute('aria-pressed', active ? 'true' : 'false');
            });
            selectedVariant = variant;
            refreshVariantUI();
          });

          pillsContainer.appendChild(pill);
        });
      }
    }

    // Informations de base (le badge stock est géré par refreshVariantUI)
    const titleEl = document.getElementById('product-title');
    const badgeEl = document.getElementById('product-badge');
    const descEl = document.getElementById('product-description');
    if (titleEl) titleEl.textContent = product.name;
    if (descEl) descEl.textContent = product.description || '';

    /* ---------- UI sensible à la variante : prix, stock, quantité ---------- */

    // Option de quantité d'achat : compteur − / + plafonné par le stock de
    // la variante sélectionnée (ou le stock de base), maximum 10.
    const qtyInput = document.getElementById('product-qty');
    const qtyMinus = document.getElementById('qty-minus');
    const qtyPlus = document.getElementById('qty-plus');
    let currentQty = 1;

    /** Applique une quantité au champ et met à jour l'état des boutons. */
    function setQty(value) {
      const stock = getVariantStock(product);
      const maxQty = Math.min(10, Math.max(1, stock));
      currentQty = Math.min(maxQty, Math.max(1, Math.floor(Number(value) || 1)));
      if (qtyInput) qtyInput.value = String(currentQty);
      if (qtyMinus) qtyMinus.disabled = stock === 0 || currentQty <= 1;
      if (qtyPlus) qtyPlus.disabled = stock === 0 || currentQty >= maxQty;
      if (qtyInput && Number(qtyInput.value) > maxQty) {
        qtyInput.value = String(maxQty);
      }
    }

    // Recalcule tout ce qui dépend de la variante sélectionnée : prix,
    // badge de stock, plafond de quantité, bouton d'achat et image principale.
    // (addBtn / buyNowBtn sont déclarés plus bas dans la même portée ;
    // cette fonction n'est appelée qu'après leur initialisation.)
    function refreshVariantUI() {
      const stock = getVariantStock(product);

      if (badgeEl) {
        badgeEl.className =
          stock > 0 ? 'badge badge--category' : 'badge badge--out';
        badgeEl.textContent =
          stock > 0 ? 'En stock (' + stock + ')' : 'Indisponible';
      }
      renderSalePrice(product, selectedVariant);
      setQty(currentQty);
      if (addBtn) {
        addBtn.disabled = stock === 0;
        addBtn.textContent = stock === 0 ? 'Indisponible' : '🛒 Ajouter au panier';
      }
      if (buyNowBtn) buyNowBtn.disabled = stock === 0;

      // Image dédiée à la couleur sélectionnée (si fournie) : remplace la
      // vue principale de la galerie.
      if (selectedVariant && selectedVariant.image) {
        const mainImg = document.querySelector('#product-gallery img');
        if (mainImg) mainImg.src = selectedVariant.image;
      }
    }

    if (getVariantStock(product) === 0) {
      setQty(1);
    } else {
      setQty(1);
      if (qtyMinus) qtyMinus.addEventListener('click', function () { setQty(currentQty - 1); });
      if (qtyPlus) qtyPlus.addEventListener('click', function () { setQty(currentQty + 1); });
      if (qtyInput) {
        // Saisie directe : bornée au stock, minimum 1
        qtyInput.addEventListener('change', function () { setQty(qtyInput.value); });
      }
    }

    // Bouton « Ajouter au panier »
    const addBtn = document.getElementById('add-to-cart-btn');
    if (addBtn) {
      addBtn.addEventListener('click', function () {
        const quantity = qtyInput ? parseInt(qtyInput.value, 10) || 1 : 1;
        // Ajoute au panier avec le prix de la variante sélectionnée (solde
        // appliquée), son stock, son image dédiée et sa couleur.
        const cartProduct = Object.assign({}, product, {
          price: getSalePrice(product, selectedVariant),
          stock: getVariantStock(product),
          image: (selectedVariant && selectedVariant.image) || product.image,
          color: selectedVariant ? selectedVariant.name : '',
        });
        const result = window.CartStore.addToCart(cartProduct, quantity);
        if (!result.ok) {
          alert(result.message);
          return;
        }
        refreshCartCount();
        showToast('✅ ' + quantity + ' × « ' + product.name + ' » ajouté au panier');
        openCart();
      });
    }

    // Bouton « Acheter maintenant » : ajoute la quantité choisie au panier
    // (via cart-store.js, même clé localStorage que cart.js) puis redirige
    // vers l'accueil où se trouve le tunnel de commande (checkout).
    const buyNowBtn = document.getElementById('buy-now-btn');
    if (buyNowBtn) {
      buyNowBtn.addEventListener('click', function () {
        const quantity = qtyInput ? parseInt(qtyInput.value, 10) || 1 : 1;
        // La variante sélectionnée (prix, stock, image, couleur) est
        // transmise avec l'article au panier.
        const cartProduct = Object.assign({}, product, {
          price: getSalePrice(product, selectedVariant),
          stock: getVariantStock(product),
          image: (selectedVariant && selectedVariant.image) || product.image,
          color: selectedVariant ? selectedVariant.name : '',
        });
        const result = window.CartStore.addToCart(cartProduct, quantity);
        if (!result.ok) {
          alert(result.message);
          return;
        }
        refreshCartCount();
        showToast('✅ Redirection vers la caisse…');
        setTimeout(function () {
          window.location.href = 'index.html';
        }, 600);
      });
    }

    // Premier affichage : applique l'état de la variante sélectionnée
    // (badge de stock, prix, plafond de quantité, boutons d'achat).
    refreshVariantUI();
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
    if (lastProduct) renderSalePrice(lastProduct, selectedVariant);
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