/* ============================================================
   TechShop — public/js/cart-store.js
   Panier partagé (utilisé par product.html).
   Même clé localStorage ('cart') et même format d'article que
   la page d'accueil (js/cart.js) :
   { id: number, name, price, image, stock, quantity }
   ============================================================ */

(function () {
  'use strict';

  const CART_STORAGE_KEY = 'cart';

  /** Charge le panier depuis localStorage (tolérant aux données corrompues). */
  function loadCart() {
    try {
      const raw = localStorage.getItem(CART_STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(parsed)) return [];
      return parsed.filter(function (item) {
        return (
          item &&
          Number.isFinite(Number(item.id)) &&
          Number(item.quantity) > 0
        );
      });
    } catch (err) {
      console.error('[panier] Impossible de charger le panier :', err);
      return [];
    }
  }

  /** Persiste le panier. */
  function saveCart(cart) {
    localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(cart));
  }

  /** Quantité totale dans le panier (pour le compteur du header). */
  function getCartCount() {
    return loadCart().reduce(function (sum, item) {
      return sum + (Number(item.quantity) || 0);
    }, 0);
  }

  /**
   * Ajoute un produit au panier en respectant le stock.
   * @returns {{ ok: boolean, message: string }}
   */
  function addToCart(product, quantity) {
    const stock = Number(product.stock) || 0;
    const qty = Math.max(1, Math.floor(Number(quantity) || 1));

    if (stock === 0) {
      return { ok: false, message: '« ' + product.name + ' » est en rupture de stock.' };
    }

    const cart = loadCart();
    const existing = cart.find(function (item) {
      return Number(item.id) === Number(product.id);
    });

    if (existing) {
      const next = (Number(existing.quantity) || 0) + qty;
      if (next > stock) {
        return {
          ok: false,
          message:
            'Stock maximum atteint pour « ' + product.name +
            ' » (disponible : ' + stock + ').',
        };
      }
      existing.quantity = next;
      // Dernière couleur choisie sur la fiche produit : on la synchronise
      if (product.color) existing.color = product.color;
    } else {
      if (qty > stock) {
        return {
          ok: false,
          message:
            'Stock insuffisant pour « ' + product.name +
            ' » (disponible : ' + stock + ').',
        };
      }
      cart.push({
        id: Number(product.id),
        name: product.name,
        price: product.price,
        image: product.image || '',
        stock: stock,
        quantity: qty,
        // Couleur sélectionnée (sélecteur de variantes de product.html) ;
        // chaîne vide si le produit n'a pas de variante de couleur.
        color: product.color || '',
      });
    }

    saveCart(cart);
    return { ok: true, message: '' };
  }

  /** Retire un produit du panier (par id numérique). */
  function removeItem(id) {
    const cart = loadCart().filter(function (item) {
      return Number(item.id) !== Number(id);
    });
    saveCart(cart);
  }

  /** Expose l'API aux autres scripts. */
  window.CartStore = {
    loadCart: loadCart,
    saveCart: saveCart,
    getCartCount: getCartCount,
    addToCart: addToCart,
    removeItem: removeItem,
  };
})();