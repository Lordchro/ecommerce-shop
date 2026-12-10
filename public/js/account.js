/* ============================================================
   TechShop — public/js/account.js
   Espace client « Mon compte » (account.html) :
   - Garde d'authentification : sans session valide (window.AuthStore),
     un écran invite à se connecter (modale injectée par auth.js) puis
     la page se recharge automatiquement après connexion réussie.
   - Onglet 1 « Commandes en cours & suivi » : commandes actives
     (En attente / En cours de traitement / Expédiée) avec timeline
     visuelle en 4 étapes (Confirmée → En préparation → Expédiée →
     Livrée), n° de suivi si expédiée et date de livraison estimée.
   - Onglet 2 « Historique des commandes » : commandes passées
     (Livrée / Annulée) + bouton « Voir le détail » (modale alimentée
     par GET /api/orders/:id : articles, quantités, prix, adresse,
     moyen de paiement).
   - Onglet 3 « Mes informations » : nom, e-mail du compte connecté
     et bouton de déconnexion (AuthStore.logout).
   Aucune insertion HTML de données utilisateur : tout passe par
   textContent / createElement (pas de XSS).
   ============================================================ */

(function () {
  'use strict';

  /* ---------- Statuts ---------- */

  // Commandes considérées « en cours » (suivi affiché dans l'onglet 1).
  var ACTIVE_STATUSES = ['En attente', 'En cours de traitement', 'Expédiée'];
  // Commandes terminées (historique, onglet 2).
  var HISTORY_STATUSES = ['Livrée', 'Annulée'];

  // Étapes de la timeline de suivi (dans l'ordre d'avancement).
  var TIMELINE_STEPS = ['Confirmée', 'En préparation', 'Expédiée', 'Livrée'];

  // Index de l'étape atteinte pour un statut donné (-1 si annulée).
  var STATUS_STEP = {
    'En attente': 0,
    'En cours de traitement': 1,
    'Expédiée': 2,
    'Livrée': 3,
    'Annulée': -1,
  };

  // Libellés des moyens de paiement (mêmes valeurs que le backend).
  var PAYMENT_LABELS = {
    apple_pay: 'Apple Pay',
    google_pay: 'Google Pay',
    klarna: 'Klarna',
    card: 'Carte bancaire (Mastercard / Visa)',
  };

  /* ---------- Utilitaires ---------- */

  function formatPrice(value) {
    return (Number(value) || 0).toLocaleString('fr-FR', {
      style: 'currency',
      currency: 'EUR',
    });
  }

  function formatDate(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleDateString('fr-FR', {
      day: '2-digit', month: 'long', year: 'numeric',
    });
  }

  function formatDateTime(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleDateString('fr-FR', {
      day: '2-digit', month: '2-digit', year: 'numeric',
      hour: '2-digit', minute: '2-digit',
    });
  }

  // Statut d'une commande après normalisation côté serveur (les anciens
  // statuts comme 'confirmed' sont déjà convertis ; repli défensif ici).
  function orderStatus(order) {
    if (order.status === 'confirmed') return 'En cours de traitement';
    if (order.status === 'pending') return 'En attente';
    return order.status || 'En cours de traitement';
  }

  // Appel API authentifié (Bearer) vers les routes commandes.
  function apiFetch(path) {
    var token = window.AuthStore ? AuthStore.getToken() : null;
    return fetch(path, {
      headers: token ? { Authorization: 'Bearer ' + token } : {},
    }).then(function (res) {
      return res.json().then(function (data) {
        return { ok: res.ok, status: res.status, data: data };
      });
    });
  }

  /* ---------- Garde d'authentification ---------- */

  var gateEl = document.getElementById('account-gate');
  var contentEl = document.getElementById('account-content');
  var loginBtn = document.getElementById('account-login-btn');

  function showGate() {
    gateEl.hidden = false;
    contentEl.hidden = true;
  }

  function showContent() {
    gateEl.hidden = true;
    contentEl.hidden = false;
  }

  // Bouton « Se connecter » de l'écran d'invitation : ouvre la modale
  // d'auth (auth.js), puis surveille l'apparition du token pour recharger
  // la page une fois la connexion réussie.
  loginBtn.addEventListener('click', function () {
    if (window.AuthStore) AuthStore.open();
    var attempts = 0;
    var timer = setInterval(function () {
      attempts += 1;
      if (window.AuthStore && AuthStore.getToken()) {
        clearInterval(timer);
        window.location.reload();
      } else if (attempts > 240) {
        // 2 minutes sans connexion : on abandonne la surveillance.
        clearInterval(timer);
      }
    }, 500);
  });

  /* ---------- Onglets ---------- */

  var tabs = Array.prototype.slice.call(document.querySelectorAll('.account-tab'));
  tabs.forEach(function (tab) {
    tab.addEventListener('click', function () {
      tabs.forEach(function (t) {
        var selected = t === tab;
        t.classList.toggle('is-active', selected);
        t.setAttribute('aria-selected', selected ? 'true' : 'false');
        document.getElementById('panel-' + t.dataset.panel).hidden = !selected;
      });
    });
  });

  /* ---------- Timeline de suivi (4 étapes) ---------- */

  function buildTimeline(order) {
    var status = orderStatus(order);
    var currentStep = STATUS_STEP[status];
    if (currentStep === undefined) currentStep = 1; // statut inconnu → étape 2

    var timeline = document.createElement('ol');
    timeline.className = 'order-timeline';
    timeline.setAttribute(
      'aria-label',
      'Suivi de la commande ' + (order.orderNumber || '')
    );

    TIMELINE_STEPS.forEach(function (label, index) {
      var li = document.createElement('li');
      li.className = 'timeline-step';
      if (index < currentStep) li.className += ' is-done';
      if (index === currentStep) li.className += ' is-current';

      var dot = document.createElement('span');
      dot.className = 'timeline-dot';
      dot.setAttribute('aria-hidden', 'true');
      dot.textContent = index < currentStep ? '✓' : String(index + 1);

      var text = document.createElement('span');
      text.className = 'timeline-label';
      text.textContent = label;

      li.appendChild(dot);
      li.appendChild(text);
      timeline.appendChild(li);
    });

    return timeline;
  }

  /* ---------- Badge de statut ---------- */

  function statusBadgeClass(status) {
    if (status === 'Livrée') return 'is-delivered';
    if (status === 'Expédiée') return 'is-shipped';
    if (status === 'Annulée') return 'is-cancelled';
    if (status === 'En attente') return 'is-pending';
    return 'is-processing';
  }

  function buildStatusBadge(status) {
    var badge = document.createElement('span');
    badge.className = 'order-status-badge ' + statusBadgeClass(status);
    badge.textContent = status;
    return badge;
  }
  /* ---------- Carte de commande (onglet suivi) ---------- */

  function buildActiveOrderCard(order) {
    var status = orderStatus(order);

    var card = document.createElement('article');
    card.className = 'account-card order-card';

    // En-tête : n° de commande + badge de statut
    var header = document.createElement('div');
    header.className = 'order-card-header';
    var number = document.createElement('strong');
    number.className = 'order-card-number';
    number.textContent = order.orderNumber || ('Commande #' + order.id);
    header.appendChild(number);
    header.appendChild(buildStatusBadge(status));
    card.appendChild(header);

    // Date de commande
    var date = document.createElement('p');
    date.className = 'order-card-date';
    date.textContent = 'Passée le ' + formatDate(order.createdAt);
    card.appendChild(date);

    // Timeline 4 étapes
    card.appendChild(buildTimeline(order));

    // Numéro de suivi (si la commande est expédiée ou livrée)
    if (order.trackingNumber && (status === 'Expédiée' || status === 'Livrée')) {
      var tracking = document.createElement('p');
      tracking.className = 'order-card-tracking';
      tracking.textContent = '📦 N° de suivi : ' + order.trackingNumber;
      card.appendChild(tracking);
    }

    // Date de livraison estimée
    if (order.estimatedDelivery && status !== 'Annulée') {
      var delivery = document.createElement('p');
      delivery.className = 'order-card-delivery';
      delivery.textContent =
        status === 'Livrée'
          ? '📅 Commande livée — passée le ' + formatDate(order.createdAt)
          : '📅 Livraison estimée : ' + formatDate(order.estimatedDelivery);
      card.appendChild(delivery);
    }

    // Total
    var total = document.createElement('p');
    total.className = 'order-card-total';
    total.textContent = 'Total : ' + formatPrice(order.total);
    card.appendChild(total);

    return card;
  }

  /* ---------- Ligne de commande (onglet historique) ---------- */

  function buildHistoryRow(order) {
    var status = orderStatus(order);

    var row = document.createElement('article');
    row.className = 'account-card order-card order-card-history';

    var info = document.createElement('div');
    info.className = 'order-card-header';
    var number = document.createElement('strong');
    number.className = 'order-card-number';
    number.textContent = order.orderNumber || ('Commande #' + order.id);
    info.appendChild(number);
    info.appendChild(buildStatusBadge(status));
    row.appendChild(info);

    var meta = document.createElement('p');
    meta.className = 'order-card-date';
    meta.textContent =
      formatDate(order.createdAt) + ' · ' + formatPrice(order.total);
    row.appendChild(meta);

    var detailBtn = document.createElement('button');
    detailBtn.type = 'button';
    detailBtn.className = 'btn btn-ghost btn-sm';
    detailBtn.textContent = 'Voir le détail';
    detailBtn.addEventListener('click', function () {
      openOrderDetail(order.id);
    });
    row.appendChild(detailBtn);

    return row;
  }
  /* ---------- Modale « détail de commande » ---------- */

  var modalEl = document.getElementById('order-modal');
  var modalBody = document.getElementById('order-modal-body');

  function closeOrderModal() {
    modalEl.classList.remove('is-open');
    setTimeout(function () { modalEl.hidden = true; }, 250);
  }

  document.getElementById('order-modal-close').addEventListener('click', closeOrderModal);
  modalEl.addEventListener('click', function (e) {
    if (e.target === modalEl) closeOrderModal();
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && !modalEl.hidden) closeOrderModal();
  });

  // Élément « libellé : valeur » du récapitulatif.
  function detailRow(label, value) {
    var row = document.createElement('div');
    row.className = 'order-detail-row';
    var l = document.createElement('span');
    l.className = 'order-detail-label';
    l.textContent = label;
    var v = document.createElement('span');
    v.className = 'order-detail-value';
    v.textContent = value;
    row.appendChild(l);
    row.appendChild(v);
    return row;
  }

  // Titre de section dans la modale.
  function detailTitle(text) {
    var title = document.createElement('h4');
    title.className = 'order-detail-title';
    title.textContent = text;
    return title;
  }

  // Ouvre la modale et charge le détail complet via GET /api/orders/:id.
  function openOrderDetail(orderId) {
    modalBody.textContent = '';
    var loading = document.createElement('p');
    loading.className = 'account-empty';
    loading.textContent = 'Chargement du détail…';
    modalBody.appendChild(loading);

    modalEl.hidden = false;
    requestAnimationFrame(function () { modalEl.classList.add('is-open'); });

    apiFetch('/api/orders/' + encodeURIComponent(orderId))
      .then(function (result) {
        if (!result.ok) {
          throw new Error(
            (result.data && result.data.error) || 'Erreur (' + result.status + ')'
          );
        }
        renderOrderDetail(result.data);
      })
      .catch(function (err) {
        modalBody.textContent = '';
        var error = document.createElement('p');
        error.className = 'account-empty';
        error.textContent = '❌ ' + err.message;
        modalBody.appendChild(error);
      });
  }

  // Remplit la modale : articles (nom, quantité, prix), total, adresse de
  // livraison et moyen de paiement.
  function renderOrderDetail(order) {
    modalBody.textContent = '';

    // Identification
    modalBody.appendChild(
      detailRow('N° de commande', order.orderNumber || ('#' + order.id))
    );
    modalBody.appendChild(detailRow('Date', formatDateTime(order.createdAt)));
    modalBody.appendChild(detailRow('Statut', orderStatus(order)));

    // Articles : nom, quantité, prix unitaire, sous-total
    modalBody.appendChild(detailTitle('Articles'));
    var list = document.createElement('ul');
    list.className = 'order-detail-items';
    (Array.isArray(order.items) ? order.items : []).forEach(function (item) {
      var li = document.createElement('li');
      var name = document.createElement('span');
      name.textContent = item.name + (item.color ? ' (' + item.color + ')' : '');
      var qty = document.createElement('span');
      qty.className = 'order-detail-qty';
      qty.textContent =
        '× ' + item.quantity + ' · ' + formatPrice(item.price) + " l'unité";
      var sub = document.createElement('strong');
      sub.textContent = formatPrice(item.price * item.quantity);
      li.appendChild(name);
      li.appendChild(qty);
      li.appendChild(sub);
      list.appendChild(li);
    });
    modalBody.appendChild(list);

    var total = document.createElement('p');
    total.className = 'order-detail-total';
    total.textContent = 'Total : ' + formatPrice(order.total);
    modalBody.appendChild(total);

    // Adresse de livraison
    modalBody.appendChild(detailTitle('Adresse de livraison'));
    var customer = order.customer || {};
    var addressLines = [
      customer.name,
      customer.address,
      customer.apartment,
      [customer.postalCode, customer.city].filter(Boolean).join(' '),
      customer.country,
    ].filter(Boolean);
    var address = document.createElement('p');
    address.className = 'order-detail-address';
    address.textContent = addressLines.length
      ? addressLines.join('\n')
      : 'Adresse non renseignée.';
    modalBody.appendChild(address);

    // Moyen de paiement
    modalBody.appendChild(
      detailRow(
        'Moyen de paiement',
        PAYMENT_LABELS[order.paymentMethod] || order.paymentMethod || 'Non précisé'
      )
    );
  }

  /* ---------- Mes informations ---------- */

  function renderUserInfo(user) {
    document.getElementById('account-welcome').textContent =
      'Bonjour ' + (user.name || user.email) + ' 👋';
    document.getElementById('info-name').textContent = user.name || '—';
    document.getElementById('info-email').textContent = user.email || '—';
    document.getElementById('info-since').textContent =
      user.createdAt ? formatDate(user.createdAt) : '—';
  }

  document.getElementById('account-logout').addEventListener('click', function () {
    if (window.AuthStore) AuthStore.logout();
    // Recharge pour repartir de l'écran « connexion requise ».
    setTimeout(function () { window.location.reload(); }, 400);
  });

  /* ---------- Chargement des commandes ---------- */

  function renderEmpty(container, message) {
    container.textContent = '';
    var p = document.createElement('p');
    p.className = 'account-empty';
    p.textContent = message;
    container.appendChild(p);
  }

  // Charge GET /api/orders/my-orders puis répartit les commandes entre
  // l'onglet « en cours & suivi » et l'onglet « historique ».
  function loadOrders() {
    var activeList = document.getElementById('active-orders-list');
    var historyList = document.getElementById('history-orders-list');

    apiFetch('/api/orders/my-orders')
      .then(function (result) {
        if (result.status === 401) {
          // Session expirée entre-temps : retour à l'écran de connexion.
          showGate();
          return;
        }
        if (!result.ok) {
          throw new Error(
            (result.data && result.data.error) || 'Erreur (' + result.status + ')'
          );
        }

        var orders = Array.isArray(result.data) ? result.data : [];
        var active = orders.filter(function (o) {
          return ACTIVE_STATUSES.indexOf(orderStatus(o)) !== -1;
        });
        var history = orders.filter(function (o) {
          return HISTORY_STATUSES.indexOf(orderStatus(o)) !== -1;
        });

        // Onglet 1 : commandes en cours & suivi
        if (active.length === 0) {
          renderEmpty(activeList, 'Aucune commande en cours pour le moment.');
        } else {
          activeList.textContent = '';
          active.forEach(function (o) {
            activeList.appendChild(buildActiveOrderCard(o));
          });
        }

        // Onglet 2 : historique
        if (history.length === 0) {
          renderEmpty(historyList, 'Aucune commande dans votre historique.');
        } else {
          historyList.textContent = '';
          history.forEach(function (o) {
            historyList.appendChild(buildHistoryRow(o));
          });
        }
      })
      .catch(function (err) {
        renderEmpty(activeList, '❌ ' + err.message);
        renderEmpty(historyList, '❌ ' + err.message);
      });
  }

  /* ---------- Initialisation ---------- */

  function init() {
    var token = window.AuthStore ? AuthStore.getToken() : null;
    if (!token) {
      showGate();
      return;
    }

    // Vérifie le token auprès du backend avant d'afficher les données.
    apiFetch('/api/auth/me')
      .then(function (result) {
        if (!result.ok) {
          showGate();
          return;
        }
        showContent();
        renderUserInfo(result.data.user || {});
        loadOrders();
      })
      .catch(function () {
        showGate();
      });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();