/* ============================================================
   TechShop — public/js/confirmation.js
   Écran de confirmation de commande (confirmation.html) :
   - Badge du panier lu depuis localStorage (clé 'cart')
   - Menu hamburger (ouverture / fermeture)
   - Récupération de la commande : sessionStorage ('lastOrder', écrit par
     js/checkout.js après POST /api/orders réussie). L'ID passé dans l'URL
     (?order=<id>) est utilisé pour vérifier la cohérence.
   - Affichage du récapitulatif : numéro, date, e-mail, moyen de paiement,
     articles, total payé, adresse de livraison.
   - Sans commande en session : état dégradé « Aucune commande récente ».
   ============================================================ */

(function () {
  'use strict';

  var CART_STORAGE_KEY = 'cart';
  var LAST_ORDER_KEY = 'lastOrder';

  // Libellés lisibles des moyens de paiement acceptés par le backend.
  var PAYMENT_LABELS = {
    apple_pay: 'Apple Pay',
    google_pay: 'Google Pay',
    klarna: 'Klarna',
    card: 'Carte bancaire (Mastercard / Visa)'
  };

  /* ---------- Panier : lecture de l'état partagé (localStorage) ---------- */

  function loadCart() {
    try {
      var raw = localStorage.getItem(CART_STORAGE_KEY);
      var parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch (err) {
      console.error('[confirmation] Impossible de charger le panier :', err);
      return [];
    }
  }

  /* ---------- Références DOM ---------- */

  var menuToggle = document.getElementById('menu-toggle');
  var mobileMenu = document.getElementById('mobile-menu');
  var cartCountEl = document.getElementById('cart-count');
  var successSection = document.getElementById('cf-success');
  var emptySection = document.getElementById('cf-empty');

  /* ---------- Menu hamburger ---------- */

  function closeMenu() {
    mobileMenu.hidden = true;
    menuToggle.setAttribute('aria-expanded', 'false');
  }

  menuToggle.addEventListener('click', function () {
    var isOpen = !mobileMenu.hidden;
    if (isOpen) {
      closeMenu();
    } else {
      mobileMenu.hidden = false;
      menuToggle.setAttribute('aria-expanded', 'true');
    }
  });

  mobileMenu.addEventListener('click', function (e) {
    if (e.target.closest('a')) closeMenu();
  });

  /* ---------- Badge du panier ---------- */

  function renderCartBadge() {
    var count = loadCart().reduce(function (sum, item) {
      return sum + (Number(item.quantity) || 0);
    }, 0);
    cartCountEl.textContent = count;
  }
  renderCartBadge();

  /* ---------- Formatage ---------- */

  function formatPrice(value) {
    var n = Math.round((Number(value) || 0) * 100) / 100;
    return (
      n.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) +
      ' €'
    );
  }

  function formatDate(isoDate) {
    var date = new Date(isoDate);
    if (isNaN(date.getTime())) return String(isoDate || '');
    return date.toLocaleString('fr-FR', {
      day: '2-digit',
      month: 'long',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  }

  function formatPayment(method) {
    return PAYMENT_LABELS[method] || 'Non précisé';
  }

  function formatAddress(customer) {
    if (!customer) return 'Adresse non renseignée.';
    var lines = [];
    var fullName =
      [customer.firstName, customer.lastName].filter(Boolean).join(' ') ||
      customer.name;
    if (fullName) lines.push(fullName);
    if (customer.apartment) lines.push(customer.apartment);
    if (customer.address) lines.push(customer.address);
    var zipCity = [customer.postalCode, customer.city].filter(Boolean).join(' ');
    if (zipCity) lines.push(zipCity);
    if (customer.country) lines.push(customer.country);
    if (customer.phone) lines.push(customer.phone);
    return lines.length > 0 ? lines.join('\n') : 'Adresse non renseignée.';
  }

  /* ---------- Récupération de la commande en session ---------- */

  /**
   * Charge la commande écrite par js/checkout.js dans sessionStorage.
   * Si l'URL contient ?order=<id>, on ne conserve la commande que si son
   * identifiant correspond (évite d'afficher une autre commande récente).
   * @returns {object|null}
   */
  function loadLastOrder() {
    try {
      var raw = sessionStorage.getItem(LAST_ORDER_KEY);
      if (!raw) return null;
      var order = JSON.parse(raw);
      if (!order || typeof order !== 'object') return null;

      var urlOrderId = new URLSearchParams(window.location.search).get('order');
      if (urlOrderId && String(order.id) !== urlOrderId) return null;

      return order;
    } catch (err) {
      console.error('[confirmation] Impossible de charger la commande :', err);
      return null;
    }
  }

  /* ---------- Rendu du récapitulatif ---------- */

  function setText(id, value) {
    var el = document.getElementById(id);
    if (el) el.textContent = value;
  }

  function renderItems(items) {
    var list = document.getElementById('cf-items');
    list.textContent = ''; // vide proprement (pas de innerHTML → pas de XSS)

    (items || []).forEach(function (item) {
      var li = document.createElement('li');
      li.className = 'cf-item';

      var info = document.createElement('div');
      info.className = 'cf-item-info';

      var name = document.createElement('div');
      name.className = 'cf-item-name';
      name.textContent = item.name || 'Article';
      info.appendChild(name);

      var qty = document.createElement('div');
      qty.className = 'cf-item-qty';
      qty.textContent = 'Quantité : ' + (Number(item.quantity) || 1);
      info.appendChild(qty);

      if (item.color) {
        var variant = document.createElement('div');
        variant.className = 'cf-item-variant';
        variant.textContent = 'Couleur : ' + item.color;
        info.appendChild(variant);
      }

      li.appendChild(info);

      var price = document.createElement('div');
      price.className = 'cf-item-price';
      price.textContent = formatPrice(
        (Number(item.price) || 0) * (Number(item.quantity) || 1)
      );
      li.appendChild(price);

      list.appendChild(li);
    });
  }

  function renderOrder(order) {
    setText('cf-order-number', '#' + (order.orderNumber || order.id));
    setText('cf-date', formatDate(order.createdAt));
    setText(
      'cf-email',
      (order.customer && order.customer.email) || 'Non renseigné'
    );
    setText('cf-payment', formatPayment(order.paymentMethod));
    renderItems(order.items);
    setText('cf-total', formatPrice(order.total));
    setText('cf-address', formatAddress(order.customer));
    successSection.hidden = false;
  }

  /* ---------- Initialisation ---------- */

  var order = loadLastOrder();
  if (order) {
    renderOrder(order);
  } else {
    emptySection.hidden = false;
  }
})();