/* ============================================================
   TechShop — public/js/settings.js
   Menu « Paramètres » partagé par toutes les pages.
   - Tiroir latéral injecté dynamiquement (DRY) + voile de fond
   - Réglages persistés dans localStorage (clé 'techshop-settings') :
       · Apparence : mode clair/sombre, notifications
       · Langue et région : langue (fr/en/de), devise (EUR/USD)
       · Paiement : cartes enregistrées (simulées) + moyen par défaut
       · Compte : profil, adresse de livraison, historique de commandes
       · Informations légales (liens de démonstration)
   - Fermeture : bouton ✕, clic sur le voile, touche Échap
   - Expose window.SettingsStore pour les autres scripts
     (formatPrice lit la devise, le thème est appliqué aussitôt)
   ============================================================ */

(function () {
  'use strict';

  /* ---------- Persistance ---------- */

  const STORAGE_KEY = 'techshop-settings';

  const DEFAULTS = {
    theme: 'light',            // 'light' | 'dark'
    notifications: true,       // booléen
    language: 'fr',            // 'fr' | 'en' | 'de'
    currency: 'EUR',           // 'EUR' | 'USD'
    paymentMethod: 'carte',    // 'carte' | 'paypal' | 'virement'
    cards: [],                 // [{ id, holder, last4, brand, expiry }]
    account: { name: '', email: '', address: '' },
  };

  /** Charge les réglages (fusionnés avec les valeurs par défaut). */
  function load() {
    let stored = {};
    try {
      stored = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}') || {};
    } catch (err) {
      console.error('[paramètres] Réglages illisibles, valeurs par défaut :', err);
    }
    return Object.assign({}, DEFAULTS, stored, {
      account: Object.assign({}, DEFAULTS.account, stored.account || {}),
      cards: Array.isArray(stored.cards) ? stored.cards : [],
    });
  }

  /** Persiste un objet de réglages complet. */
  function save(settings) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
    } catch (err) {
      console.error('[paramètres] Impossible de sauvegarder :', err);
    }
    // Notifie les autres scripts (devise, thème, langue…) pour qu'ils se recalcule
    document.dispatchEvent(new CustomEvent('settings-updated', { detail: settings }));
  }

  /** Met à jour une propriété puis persiste. */
  function update(patch) {
    const settings = load();
    Object.assign(settings, patch);
    save(settings);
    return settings;
  }

  // API publique utilisée notamment par catalog.js / product.js (devise)
  window.SettingsStore = { load: load, save: save, get: load, update: update };

  /* ---------- Thème ---------- */

  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme === 'dark' ? 'dark' : 'light');
    document.documentElement.lang = load().language;
  }
  // Appliqué immédiatement (le script <head> des pages évite déjà le flash)
  applyTheme(load().theme);

  /* ---------- Toast de confirmation ---------- */

  function showToast(message) {
    const toast = document.createElement('div');
    toast.className = 'settings-toast';
    toast.textContent = message;
    document.body.appendChild(toast);
    requestAnimationFrame(function () { toast.classList.add('is-visible'); });
    setTimeout(function () {
      toast.classList.remove('is-visible');
      setTimeout(function () { toast.remove(); }, 300);
    }, 2200);
  }

  /* ---------- Formateurs ---------- */

  function formatMoney(amount) {
    const currency = load().currency;
    return new Intl.NumberFormat('fr-FR', {
      style: 'currency',
      currency: currency === 'USD' ? 'USD' : 'EUR',
    }).format(Number(amount) || 0);
  }

  /** Détecte la marque d'une carte simulée à partir de son premier chiffre. */
  function detectBrand(number) {
    if (/^4/.test(number)) return 'Visa';
    if (/^5[1-5]/.test(number) || /^2[2-7]/.test(number)) return 'Mastercard';
    if (/^3[47]/.test(number)) return 'Amex';
    return 'Carte';
  }
  /* ---------- Construction du tiroir (injecté une seule fois) ---------- */

  function buildDrawer() {
    const wrapper = document.createElement('div');
    wrapper.innerHTML = `
      <div class="settings-overlay" id="settings-overlay" hidden></div>

      <aside class="settings-drawer" id="settings-drawer" aria-hidden="true" aria-label="Paramètres">
        <div class="drawer-header">
          <h3>⚙️ Paramètres</h3>
          <button type="button" class="cart-close" id="settings-close" aria-label="Fermer les paramètres">✕</button>
        </div>

        <div class="drawer-body">
          <!-- ===== Accès rapide : espace client ===== -->
          <section class="settings-section settings-account-section">
            <a href="account.html" class="settings-account-link" id="settings-account-link">
              <span class="settings-account-icon" aria-hidden="true">👤</span>
              <span class="settings-account-labels">
                <span class="settings-account-title" id="settings-account-title">Mon compte / Mes commandes</span>
                <span class="settings-account-sub" id="settings-account-sub">Suivi, historique et informations personnelles</span>
              </span>
              <span class="settings-account-arrow" aria-hidden="true">›</span>
            </a>
          </section>

          <!-- ===== Apparence ===== -->
          <section class="settings-section">
            <h4>🎨 Apparence</h4>
            <div class="settings-row">
              <span class="settings-label">Mode sombre</span>
              <label class="switch">
                <input type="checkbox" id="setting-theme">
                <span class="switch-slider" aria-hidden="true"></span>
              </label>
            </div>
            <div class="settings-row">
              <span class="settings-label">Notifications</span>
              <label class="switch">
                <input type="checkbox" id="setting-notifications">
                <span class="switch-slider" aria-hidden="true"></span>
              </label>
            </div>
          </section>

          <!-- ===== Langue et région ===== -->
          <section class="settings-section">
            <h4>🌍 Langue et région</h4>
            <div class="settings-row">
              <label class="settings-label" for="setting-language">Langue</label>
              <select id="setting-language">
                <option value="fr">Français</option>
                <option value="en">English</option>
                <option value="de">Deutsch</option>
              </select>
            </div>
            <div class="settings-row">
              <label class="settings-label" for="setting-currency">Devise</label>
              <select id="setting-currency">
                <option value="EUR">Euro (€)</option>
                <option value="USD">Dollar ($)</option>
              </select>
            </div>
          </section>

          <!-- ===== Méthodes de paiement ===== -->
          <section class="settings-section">
            <h4>💳 Méthodes de paiement</h4>

            <div class="pay-methods" role="radiogroup" aria-label="Moyen de paiement par défaut">
              <label class="pay-option">
                <input type="radio" name="pay-method" value="carte">
                <span>💳 Carte</span>
              </label>
              <label class="pay-option">
                <input type="radio" name="pay-method" value="paypal">
                <span>🅿️ PayPal</span>
              </label>
              <label class="pay-option">
                <input type="radio" name="pay-method" value="virement">
                <span>🏦 Virement</span>
              </label>
            </div>

            <ul class="pay-cards" id="pay-cards"></ul>

            <form class="add-card-form" id="add-card-form" novalidate>
              <input type="text" id="card-holder" placeholder="Titulaire de la carte" required>
              <input type="text" id="card-number" placeholder="Numéro de carte (ex. 4242 4242 4242 4242)" inputmode="numeric" required>
              <input type="text" id="card-expiry" placeholder="MM/AA" maxlength="5" required>
              <button type="submit" class="btn btn-primary">➕ Ajouter la carte</button>
            </form>
          </section>

          <!-- ===== Compte & Commandes ===== -->
          <section class="settings-section">
            <h4>👤 Compte &amp; Commandes</h4>
            <div class="settings-field">
              <label for="setting-account-name">Nom complet</label>
              <input type="text" id="setting-account-name" placeholder="Marie Dupont">
            </div>
            <div class="settings-field">
              <label for="setting-account-email">Email</label>
              <input type="email" id="setting-account-email" placeholder="marie@exemple.fr">
            </div>
            <div class="settings-field">
              <label for="setting-account-address">Adresse de livraison</label>
              <textarea id="setting-account-address" rows="2" placeholder="12 rue de la République, 69002 Lyon"></textarea>
            </div>
            <div class="settings-actions">
              <button type="button" class="btn btn-primary" id="save-account">💾 Enregistrer</button>
              <button type="button" class="btn btn-ghost" id="show-orders">📦 Historique des commandes</button>
            </div>
            <ul class="orders-list" id="orders-list"></ul>
          </section>

          <!-- ===== Informations légales ===== -->
          <section class="settings-section">
            <h4>📄 Informations légales</h4>
            <div class="settings-links">
              <a href="support.html">🎧 Support client</a>
              <a href="#" data-legal="Politique de confidentialité">Confidentialité</a>
              <a href="#" data-legal="Conditions d'utilisation">Conditions d'utilisation</a>
            </div>
          </section>
        </div>
      </aside>
    `;
    // Injection des deux éléments (overlay + tiroir) directement dans le body
    document.body.appendChild(wrapper.firstElementChild);
    document.body.appendChild(wrapper);
    return document.getElementById('settings-drawer');
  }

  /* ---------- Accès espace client (account.html) ---------- */

  // Clé de session marquant une connexion en attente de redirection
  // vers l'espace client (déclenchée par l'entrée du tiroir Paramètres).
  const PENDING_ACCOUNT_KEY = 'techshop-pending-account';

  /** Utilisateur client connecté ? (AuthStore si présent, sinon localStorage) */
  function isClientLoggedIn() {
    if (window.AuthStore && window.AuthStore.getUser) {
      return !!window.AuthStore.getUser();
    }
    try {
      const stored = JSON.parse(localStorage.getItem('techshop-auth') || 'null');
      return !!(stored && stored.token && stored.user);
    } catch (err) {
      return false;
    }
  }

  /** Adapte l'entrée « espace client » du tiroir à l'état de connexion. */
  function updateAccountEntry() {
    const link = document.getElementById('settings-account-link');
    const title = document.getElementById('settings-account-title');
    const sub = document.getElementById('settings-account-sub');
    if (!link) return;

    if (isClientLoggedIn()) {
      link.dataset.mode = 'account';
      link.setAttribute('href', 'account.html');
      title.textContent = 'Mon compte / Mes commandes';
      sub.textContent = 'Suivi, historique et informations personnelles';
    } else {
      link.dataset.mode = 'login';
      link.setAttribute('href', 'account.html');
      title.textContent = 'Se connecter / Créer un compte';
      sub.textContent = 'Accédez à votre espace client';
    }
  }

  /* ---------- Ouverture / fermeture ---------- */

  let drawer, overlay;

  function openSettings() {
    syncFormFromSettings();
    updateAccountEntry();
    overlay.hidden = false;
    requestAnimationFrame(function () {
      overlay.classList.add('is-visible');
      drawer.classList.add('is-open');
    });
    drawer.setAttribute('aria-hidden', 'false');
  }

  function closeSettings() {
    overlay.classList.remove('is-visible');
    drawer.classList.remove('is-open');
    drawer.setAttribute('aria-hidden', 'true');
    setTimeout(function () { overlay.hidden = true; }, 300);
  }

  /* ---------- Synchronisation formulaire ↔ réglages ---------- */

  function syncFormFromSettings() {
    const s = load();

    document.getElementById('setting-theme').checked = s.theme === 'dark';
    document.getElementById('setting-notifications').checked = !!s.notifications;
    document.getElementById('setting-language').value = s.language;
    document.getElementById('setting-currency').value = s.currency;

    document.querySelectorAll('input[name="pay-method"]').forEach(function (radio) {
      radio.checked = radio.value === s.paymentMethod;
    });

    document.getElementById('setting-account-name').value = s.account.name;
    document.getElementById('setting-account-email').value = s.account.email;
    document.getElementById('setting-account-address').value = s.account.address;

    renderCards();
  }

  /** Rend la liste des cartes enregistrées (éléments DOM, pas de HTML brut). */
  function renderCards() {
    const list = document.getElementById('pay-cards');
    list.innerHTML = '';
    const cards = load().cards;

    if (cards.length === 0) {
      const empty = document.createElement('li');
      empty.className = 'pay-cards-empty';
      empty.textContent = 'Aucune carte enregistrée.';
      list.appendChild(empty);
      return;
    }

    cards.forEach(function (card) {
      const li = document.createElement('li');
      li.className = 'pay-card';

      const brand = document.createElement('span');
      brand.className = 'pay-card-brand';
      brand.textContent = card.brand;

      const digits = document.createElement('span');
      digits.className = 'pay-card-number';
      digits.textContent = '•••• ' + card.last4 + '  ·  expire ' + card.expiry;

      const holder = document.createElement('span');
      holder.className = 'pay-card-holder';
      holder.textContent = card.holder;

      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'cart-item-remove';
      remove.textContent = '✕';
      remove.setAttribute('aria-label', 'Supprimer la carte ' + card.brand);
      remove.addEventListener('click', function () {
        const s = load();
        s.cards = s.cards.filter(function (c) { return c.id !== card.id; });
        save(s);
        renderCards();
        showToast('🗑️ Carte supprimée');
      });

      li.append(brand, digits, holder, remove);
      list.appendChild(li);
    });
  }

  /** Rend l'historique des commandes reçu de l'API. */
  function renderOrders(orders) {
    const list = document.getElementById('orders-list');
    list.innerHTML = '';

    if (!Array.isArray(orders) || orders.length === 0) {
      const empty = document.createElement('li');
      empty.className = 'pay-cards-empty';
      empty.textContent = 'Aucune commande pour le moment.';
      list.appendChild(empty);
      return;
    }

    // 5 commandes les plus récentes (l'id est un timestamp côté serveur)
    orders
      .slice()
      .sort(function (a, b) { return (b.id || 0) - (a.id || 0); })
      .slice(0, 5)
      .forEach(function (order) {
        const li = document.createElement('li');
        li.className = 'order-item';

        const when = document.createElement('span');
        const date = order.date ? new Date(order.date) : new Date(order.id);
        when.textContent = isNaN(date.getTime()) ? '—' : date.toLocaleDateString('fr-FR');

        const count = document.createElement('span');
        const itemCount = Array.isArray(order.items) ? order.items.length : 0;
        count.textContent = itemCount + ' article' + (itemCount > 1 ? 's' : '');

        const total = document.createElement('strong');
        total.textContent = formatMoney(order.total);

        li.append(when, count, total);
        list.appendChild(li);
      });
  }

  /* ---------- Branchement des événements ---------- */

  function bindEvents() {
    const settingsButton = document.getElementById('settings-button');
    const closeButton = document.getElementById('settings-close');
    if (settingsButton) settingsButton.addEventListener('click', openSettings);
    if (closeButton) closeButton.addEventListener('click', closeSettings);
    overlay.addEventListener('click', closeSettings);
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && drawer.classList.contains('is-open')) closeSettings();
    });

    // Accès espace client : si non connecté et que AuthStore est disponible,
    // on ferme le tiroir et on ouvre la modale de connexion ; la redirection
    // vers account.html se fait via l'événement 'auth-login' (voir plus bas).
    // Sans AuthStore (pages sans auth.js), le lien mène directement à
    // account.html qui gère sa propre garde de connexion.
    document.getElementById('settings-account-link').addEventListener('click', function (e) {
      const link = e.currentTarget;
      if (link.dataset.mode === 'login' && window.AuthStore && window.AuthStore.open) {
        e.preventDefault();
        try { sessionStorage.setItem(PENDING_ACCOUNT_KEY, '1'); } catch (err) { /* ignore */ }
        closeSettings();
        window.AuthStore.open();
      }
    });

    // Connexion réussie (auth.js) : redirection vers l'espace client si elle
    // a été initiée depuis cette entrée du tiroir Paramètres.
    document.addEventListener('auth-login', function () {
      let pending = false;
      try {
        pending = sessionStorage.getItem(PENDING_ACCOUNT_KEY) === '1';
        if (pending) sessionStorage.removeItem(PENDING_ACCOUNT_KEY);
      } catch (err) { /* ignore */ }
      if (pending) window.location.href = 'account.html';
    });

    // Apparence
    document.getElementById('setting-theme').addEventListener('change', function (e) {
      const theme = e.target.checked ? 'dark' : 'light';
      update({ theme: theme });
      applyTheme(theme);
      showToast(theme === 'dark' ? '🌙 Mode sombre activé' : '☀️ Mode clair activé');
    });
    document.getElementById('setting-notifications').addEventListener('change', function (e) {
      update({ notifications: e.target.checked });
      showToast(e.target.checked ? '🔔 Notifications activées' : '🔕 Notifications désactivées');
    });

    // Langue et région
    document.getElementById('setting-language').addEventListener('change', function (e) {
      update({ language: e.target.value });
      applyTheme(load().theme);
      showToast('🌍 Langue : ' + e.target.options[e.target.selectedIndex].text);
    });
    document.getElementById('setting-currency').addEventListener('change', function (e) {
      update({ currency: e.target.value });
      showToast('💱 Devise : ' + (e.target.value === 'USD' ? 'Dollar ($)' : 'Euro (€)'));
    });

    // Moyen de paiement par défaut
    document.querySelectorAll('input[name="pay-method"]').forEach(function (radio) {
      radio.addEventListener('change', function () {
        if (radio.checked) {
          update({ paymentMethod: radio.value });
          showToast('💳 Moyen par défaut : ' + radio.value);
        }
      });
    });

    // Ajout d'une carte simulée
    const cardForm = document.getElementById('add-card-form');
    const numberInput = document.getElementById('card-number');
    const expiryInput = document.getElementById('card-expiry');

    // N'accepte que des chiffres sur le numéro
    numberInput.addEventListener('input', function () {
      numberInput.value = numberInput.value.replace(/[^\d]/g, '').slice(0, 19);
    });
    // Format MM/AA automatique
    expiryInput.addEventListener('input', function () {
      let v = expiryInput.value.replace(/[^\d]/g, '').slice(0, 4);
      if (v.length >= 3) v = v.slice(0, 2) + '/' + v.slice(2);
      expiryInput.value = v;
    });

    cardForm.addEventListener('submit', function (e) {
      e.preventDefault();
      const holder = document.getElementById('card-holder').value.trim();
      const number = numberInput.value.replace(/\s/g, '');
      const expiry = expiryInput.value.trim();

      if (!holder) { alert('Veuillez saisir le titulaire de la carte.'); return; }
      if (number.length < 12) { alert('Numéro de carte invalide (12 à 19 chiffres).'); return; }
      if (!/^(0[1-9]|1[0-2])\/\d{2}$/.test(expiry)) { alert('Date d\u2019expiration invalide (MM/AA).'); return; }

      const s = load();
      s.cards.push({
        id: Date.now(),
        holder: holder,
        last4: number.slice(-4),
        brand: detectBrand(number),
        expiry: expiry,
      });
      save(s);
      cardForm.reset();
      renderCards();
      showToast('💳 Carte ' + s.cards[s.cards.length - 1].brand + ' ajoutée');
    });

    // Compte : sauvegarde du profil
    document.getElementById('save-account').addEventListener('click', function () {
      const s = load();
      s.account = {
        name: document.getElementById('setting-account-name').value.trim(),
        email: document.getElementById('setting-account-email').value.trim(),
        address: document.getElementById('setting-account-address').value.trim(),
      };
      save(s);
      showToast('💾 Profil enregistré');
    });

    // Compte : historique des commandes (API)
    document.getElementById('show-orders').addEventListener('click', function () {
      const list = document.getElementById('orders-list');
      list.innerHTML = '<li class="pay-cards-empty">Chargement…</li>';
      // La route /api/orders est protégée : on transmet le token du client
      // (AuthStore) ou du compte admin (sessionStorage) selon le contexte.
      const orderHeaders = { Accept: 'application/json' };
      const clientToken =
        window.AuthStore && window.AuthStore.getToken
          ? window.AuthStore.getToken()
          : null;
      let adminToken = null;
      try {
        const adminSession = JSON.parse(
          sessionStorage.getItem('techshop-admin-session')
        );
        adminToken = adminSession && adminSession.token;
      } catch (err) {
        adminToken = null;
      }
      const activeToken = clientToken || adminToken;
      if (activeToken) orderHeaders.Authorization = 'Bearer ' + activeToken;
      fetch('/api/orders', { headers: orderHeaders })
        .then(function (response) {
          if (!response.ok) throw new Error('HTTP ' + response.status);
          return response.json();
        })
        .then(renderOrders)
        .catch(function (error) {
          console.error('[paramètres] Commandes illisibles :', error);
          list.innerHTML = '';
          const err = document.createElement('li');
          err.className = 'pay-cards-empty';
          err.textContent = '⚠️ Impossible de charger les commandes.';
          list.appendChild(err);
        });
    });

    // Liens légaux (démonstration)
    document.querySelectorAll('[data-legal]').forEach(function (link) {
      link.addEventListener('click', function (e) {
        e.preventDefault();
        showToast('📄 ' + link.dataset.legal + ' — page de démonstration');
      });
    });

    // Barres de recherche des pages sans catalogue (catalog.js) : redirection vers l'accueil
    document.querySelectorAll('form.search-bar[data-remote-search]').forEach(function (form) {
      form.addEventListener('submit', function (e) {
        e.preventDefault();
        const input = form.querySelector('input');
        const term = (input && input.value.trim()) || '';
        window.location.href = 'index.html' + (term ? '?q=' + encodeURIComponent(term) : '');
      });
    });
  }

  /* ---------- Initialisation ---------- */

  function init() {
    drawer = buildDrawer();
    overlay = document.getElementById('settings-overlay');
    bindEvents();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();