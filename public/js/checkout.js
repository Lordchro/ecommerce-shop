/* ============================================================
   TechShop — public/js/checkout.js
   Page de commande (checkout.html) :
   - Badge du panier lu depuis localStorage (clé 'cart', même format
     que js/cart.js / js/cart-store.js)
   - Menu hamburger (ouverture / fermeture)
   - Sélection du moyen de paiement (badges cliquables → champ caché
     #payment-method, transmis dans le payload de la commande)
   - Validation simple des champs obligatoires (*) avant soumission
   - État de chargement du bouton pendant l'envoi vers POST /api/orders
   - Succès : panier vidé + redirection vers l'accueil
   ============================================================ */

(function () {
  'use strict';

  /* ---------- Panier : lecture de l'état partagé (localStorage) ---------- */

  var CART_STORAGE_KEY = 'cart';

  /** Charge le panier depuis localStorage (tolérant aux données corrompues). */
  function loadCart() {
    try {
      var raw = localStorage.getItem(CART_STORAGE_KEY);
      var parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch (err) {
      console.error('[checkout] Impossible de charger le panier :', err);
      return [];
    }
  }

  /** Quantité totale dans le panier (badge du header). */
  function getCartCount() {
    return loadCart().reduce(function (sum, item) {
      return sum + (Number(item.quantity) || 0);
    }, 0);
  }

  /* ---------- Références DOM ---------- */

  var menuToggle = document.getElementById('menu-toggle');
  var mobileMenu = document.getElementById('mobile-menu');
  var cartCountEl = document.getElementById('cart-count');
  var form = document.getElementById('checkout-form');
  var submitBtn = document.getElementById('submit-btn');
  var submitInner = document.getElementById('submit-inner');
  var statusEl = document.getElementById('form-status');
  var paymentInput = document.getElementById('payment-method');

  /* ---------- Sélection du moyen de paiement ---------- */
  // Badges cliquables (Apple Pay, Google Pay, Klarna, Mastercard/carte).
  // Un seul badge actif à la fois (classe .is-selected + aria-pressed) ;
  // la valeur retenue est écrite dans le champ caché #payment-method
  // puis envoyée au backend dans le payload de POST /api/orders.
  var paymentButtons = Array.prototype.slice.call(
    document.querySelectorAll('.co-payments .co-badge')
  );

  function selectPaymentMethod(button) {
    paymentButtons.forEach(function (btn) {
      var isSelected = btn === button;
      btn.classList.toggle('is-selected', isSelected);
      btn.setAttribute('aria-pressed', isSelected ? 'true' : 'false');
    });
    paymentInput.value = button.getAttribute('data-payment-method') || 'card';
  }

  paymentButtons.forEach(function (btn) {
    btn.addEventListener('click', function () {
      selectPaymentMethod(btn);
    });
  });

  // Moyen sélectionné par défaut : Apple Pay (premier badge).
  if (paymentButtons.length > 0) selectPaymentMethod(paymentButtons[0]);

  /* ---------- Badge du panier ---------- */

  function renderCartBadge() {
    cartCountEl.textContent = getCartCount();
  }
  renderCartBadge();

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

  // Ferme le menu quand un lien est utilisé
  mobileMenu.addEventListener('click', function (e) {
    if (e.target.closest('a')) closeMenu();
  });

  /* ---------- Validation des champs obligatoires ---------- */
  // Champs marqués « * » dans le formulaire (validateur optionnel par champ).
  var REQUIRED_FIELDS = [
    { id: 'email', valid: function (v) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v); } },
    { id: 'firstName', valid: null },
    { id: 'lastName', valid: null },
    { id: 'address', valid: null },
    { id: 'postalCode', valid: null },
    { id: 'city', valid: null },
  ];

  /** Affiche (ou vide) l'erreur d'un champ et son contour rouge. */
  function setFieldError(id, message) {
    var input = document.getElementById(id);
    var errorEl = document.getElementById('error-' + id);
    if (message) {
      input.classList.add('is-invalid');
      if (errorEl) errorEl.textContent = message;
    } else {
      input.classList.remove('is-invalid');
      if (errorEl) errorEl.textContent = '';
    }
  }

  /**
   * Valide tous les champs obligatoires.
   * @returns {string|null} id du premier champ invalide, ou null si tout est OK.
   */
  function validateForm() {
    var firstInvalid = null;

    REQUIRED_FIELDS.forEach(function (field) {
      var input = document.getElementById(field.id);
      var value = input.value.trim();
      var message = '';

      if (value === '') {
        message = 'Bitte dieses Feld ausfüllen.';
      } else if (field.valid && !field.valid(value)) {
        message = 'Bitte gib eine gültige E-Mail-Adresse ein.';
      }

      setFieldError(field.id, message);
      if (message && !firstInvalid) firstInvalid = field.id;
    });

    return firstInvalid;
  }

  // Efface l'erreur d'un champ dès que l'utilisateur saisit
  form.addEventListener('input', function (e) {
    if (e.target.matches('input')) setFieldError(e.target.id, '');
  });

  /* ---------- Messages de statut ---------- */

  function setStatus(message, kind) {
    statusEl.textContent = message || '';
    statusEl.classList.remove('is-error', 'is-success');
    if (kind) statusEl.classList.add(kind);
  }

  /* ---------- État de chargement du bouton ---------- */

  var idleInnerHtml = submitInner.innerHTML;

  function setLoading(loading) {
    submitBtn.disabled = loading;
    if (loading) {
      submitInner.innerHTML =
        '<span class="co-spinner" aria-hidden="true"></span>' +
        '<span class="co-cta-label">Wird gesendet…</span>';
    } else {
      submitInner.innerHTML = idleInnerHtml;
    }
  }

  /* ---------- Soumission : POST /api/orders ---------- */
  form.addEventListener('submit', function (e) {
    e.preventDefault();
    setStatus('', null);

    // 1) Validation client des champs obligatoires
    var firstInvalid = validateForm();
    if (firstInvalid) {
      setStatus('Bitte korrigiere die markierten Felder.', 'is-error');
      document.getElementById(firstInvalid).focus();
      return;
    }

    // 2) Le panier doit contenir au moins un article (exigence du backend)
    var cart = loadCart();
    if (cart.length === 0) {
      setStatus('Dein Warenkorb ist leer.', 'is-error');
      return;
    }

    // 3) Envoi vers le backend Express
    var firstName = document.getElementById('firstName').value.trim();
    var lastName = document.getElementById('lastName').value.trim();

    var payload = {
      // Moyen de paiement choisi via les badges (apple_pay, google_pay,
      // klarna ou card) — validé côté backend.
      paymentMethod: paymentInput.value,
      items: cart.map(function (item) {
        // La couleur choisie (variante) est transmise au backend avec
        // l'article de commande si elle est présente dans le panier.
        var entry = { id: item.id, quantity: item.quantity };
        if (item.color) entry.color = item.color;
        return entry;
      }),
      customer: {
        name: firstName + ' ' + lastName,
        firstName: firstName,
        lastName: lastName,
        email: document.getElementById('email').value.trim(),
        address: document.getElementById('address').value.trim(),
        apartment: document.getElementById('apartment').value.trim(),
        postalCode: document.getElementById('postalCode').value.trim(),
        city: document.getElementById('city').value.trim(),
        country: document.getElementById('country').value,
        phone: document.getElementById('phone').value.trim(),
      },
    };

    setLoading(true);

    // Si un client est connecté (window.AuthStore injecté par js/auth.js),
    // le token est transmis en Bearer : le backend rattache alors la commande
    // à son compte (userId) pour l'espace client « Mes commandes ».
    var requestHeaders = { 'Content-Type': 'application/json' };
    if (window.AuthStore && AuthStore.getToken()) {
      requestHeaders.Authorization = 'Bearer ' + AuthStore.getToken();
    }

    fetch('/api/orders', {
      method: 'POST',
      headers: requestHeaders,
      body: JSON.stringify(payload),
    })
      .then(function (response) {
        return response.json().then(function (data) {
          return { ok: response.ok, data: data };
        });
      })
      .then(function (result) {
        if (!result.ok) {
          throw new Error(result.data.error || 'Unbekannter Fehler.');
        }
        // Succès : sauvegarde de la commande pour l'écran de confirmation
        // (sessionStorage, même origine), panier vidé, badge mis à jour,
        // puis redirection vers confirmation.html avec l'ID en query string.
        sessionStorage.setItem('lastOrder', JSON.stringify(result.data));
        localStorage.setItem(CART_STORAGE_KEY, '[]');
        renderCartBadge();
        setStatus('✅ Bestellung erfolgreich! Weiterleitung…', 'is-success');
        setTimeout(function () {
          window.location.href =
            'confirmation.html?order=' + encodeURIComponent(result.data.id);
        }, 1500);
      })
      .catch(function (error) {
        console.error('[checkout] Erreur :', error);
        setLoading(false);
        setStatus('❌ ' + error.message, 'is-error');
      });
  });
})();