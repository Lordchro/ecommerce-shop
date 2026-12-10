/* ============================================================
   TechShop — public/js/auth.js
   Connexion client partagée par les pages boutique.
   - Injection dynamique (DRY) : bouton « Se connecter » dans la
     barre de navigation + modale de connexion + état connecté.
   - Session persistée dans localStorage (clé 'techshop-auth') :
     { token, user } — le token est renvoyé par le backend
     (POST /api/auth/login, /api/auth/oauth) et envoyé en
     « Authorization: Bearer <token> ».
   - Formes de connexion :
       · e-mail + mot de passe (connexion ou inscription rapide)
       · code rapide par e-mail (mode démo : le code est affiché)
       · Google / Apple (boutons officiels ; en local, un petit
         formulaire simule la fenêtre de consentement OAuth)
   - Expose window.AuthStore pour les autres scripts
     (getUser, getToken, logout, open).
   ============================================================ */

(function () {
  'use strict';

  const STORAGE_KEY = 'techshop-auth';

  /* ---------- Persistance ---------- */

  function load() {
    try {
      const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
      if (stored && stored.token && stored.user) return stored;
    } catch (err) {
      /* session illisible : considérée absente */
    }
    return null;
  }

  function save(session) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
    } catch (err) {
      console.error('[auth] Impossible de sauvegarder la session :', err);
    }
  }

  function clear() {
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch (err) {
      /* rien à faire */
    }
  }

  /* ---------- Appels API ---------- */

  function api(path, options) {
    const opts = options || {};
    const session = load();
    const headers = { 'Content-Type': 'application/json' };
    if (session) headers.Authorization = 'Bearer ' + session.token;
    return fetch(path, {
      method: opts.method || 'GET',
      headers: headers,
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    }).then(function (res) {
      return res.json().then(function (data) {
        if (!res.ok) {
          throw new Error(data.error || 'Erreur (' + res.status + ')');
        }
        return data;
      });
    });
  }

  /* ---------- Logique d'authentification ---------- */

  /** Applique une réponse backend { token, user } : persiste + rafraîchit la nav. */
  function applySession(data, successMessage) {
    save({ token: data.token, user: data.user });
    renderNav();
    closeModal();
    // Notifie les autres scripts (settings.js redirige vers l'espace client
    // quand la connexion a été initiée depuis le tiroir Paramètres).
    document.dispatchEvent(new CustomEvent('auth-login', { detail: data }));
    showToast(successMessage || '✅ Bienvenue ' + data.user.name + ' !');
  }

  function loginWithPassword(email, password) {
    return api('/api/auth/login', {
      method: 'POST',
      body: { email: email, password: password },
    }).then(function (data) {
      applySession(data, '✅ Connecté en tant que ' + data.user.name);
    });
  }

  /** Code rapide : demande le code puis le soumet automatiquement (mode démo). */
  function loginWithQuickCode(email) {
    return api('/api/auth/request-code', {
      method: 'POST',
      body: { email: email },
    })
      .then(function (data) {
        setStatus(
          '📬 Mode démo : votre code est ' + data.code + ' (il serait envoyé par e-mail).',
          'info'
        );
        return api('/api/auth/login', {
          method: 'POST',
          body: { email: email, code: data.code },
        });
      })
      .then(function (data) {
        applySession(data, '✅ Connecté en tant que ' + data.user.name);
      });
  }

  /** OAuth (Google/Apple) — en local, mode simulation sans fenêtre externe. */
  function loginWithOAuth(provider, email, name) {
    return api('/api/auth/oauth', {
      method: 'POST',
      body: { provider: provider, email: email, name: name },
    }).then(function (data) {
      applySession(
        data,
        '✅ Connecté via ' + (provider === 'google' ? 'Google' : 'Apple')
      );
    });
  }

  function logout() {
    const session = load();
    if (session) {
      api('/api/auth/logout', { method: 'POST' }).catch(function () {
        /* le token est déjà invalide côté serveur : on ignore */
      });
    }
    clear();
    renderNav();
    showToast('👋 Vous êtes déconnecté.');
  }

  /** Vérifie le token au chargement (invalide le localStorage si expiré). */
  function restoreSession() {
    const session = load();
    if (!session) return;
    api('/api/auth/me')
      .then(function () {
        /* token toujours valide : rien à faire */
      })
      .catch(function () {
        clear();
        renderNav();
      });
  }

  /* ---------- Toast (même style que settings.js) ---------- */

  function showToast(message) {
    const toast = document.createElement('div');
    toast.className = 'settings-toast';
    toast.textContent = message;
    document.body.appendChild(toast);
    requestAnimationFrame(function () {
      toast.classList.add('is-visible');
    });
    setTimeout(function () {
      toast.classList.remove('is-visible');
      setTimeout(function () {
        toast.remove();
      }, 300);
    }, 2600);
  }

  /* ---------- Logos officiels (SVG) des fournisseurs ---------- */

  const GOOGLE_LOGO =
    '<svg viewBox="0 0 48 48" width="18" height="18" aria-hidden="true">' +
    '<path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/>' +
    '<path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/>' +
    '<path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/>' +
    '<path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/>' +
    '</svg>';

  const APPLE_LOGO =
    '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">' +
    '<path fill="currentColor" d="M17.05 20.28c-.98.95-2.05.8-3.08.35-1.09-.46-2.09-.48-3.24 0-1.44.62-2.2.44-3.06-.35C2.79 15.25 3.51 7.59 9.05 7.31c1.35.07 2.29.74 3.08.8 1.18-.24 2.31-.93 3.57-.84 1.51.12 2.65.72 3.4 1.8-3.12 1.87-2.38 5.98.48 7.13-.57 1.5-1.31 2.99-2.54 4.09l.01-.01zM12.03 7.25c-.15-2.23 1.66-4.07 3.74-4.25.29 2.58-2.34 4.5-3.74 4.25z"/>' +
    '</svg>';

  /* Icône utilisateur (SVG contour fin, monochrome) des boutons
     « Se connecter » / « Mon compte » de la barre de navigation. */
  const USER_ICON =
    '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor"' +
    ' stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path>' +
    '<circle cx="12" cy="7" r="4"></circle>' +
    '</svg>';

  /* ---------- Modale de connexion (injectée une seule fois) ---------- */

  let modalEl = null;

  function buildModal() {
    const wrapper = document.createElement('div');
    wrapper.className = 'auth-modal';
    wrapper.id = 'auth-modal';
    wrapper.hidden = true;
    wrapper.innerHTML =
      '<div class="auth-modal-box" role="dialog" aria-modal="true" aria-labelledby="auth-title">' +
      '  <div class="modal-header">' +
      '    <h3 id="auth-title">Se connecter</h3>' +
      '    <button type="button" class="modal-close" id="auth-close" aria-label="Fermer">✕</button>' +
      '  </div>' +
      '  <div class="modal-body">' +
      '    <div class="oauth-buttons">' +
      '      <button type="button" class="btn-oauth btn-google" data-provider="google">' + GOOGLE_LOGO + '<span>Continuer avec Google</span></button>' +
      '      <button type="button" class="btn-oauth btn-apple" data-provider="apple">' + APPLE_LOGO + '<span>Continuer avec Apple</span></button>' +
      '    </div>' +
      '    <div class="auth-divider"><span>ou par e-mail</span></div>' +
      '    <form id="auth-form" novalidate>' +
      '      <div class="form-field">' +
      '        <label for="auth-email">Adresse e-mail</label>' +
      '        <input type="email" id="auth-email" required placeholder="marie@exemple.fr" autocomplete="email" />' +
      '      </div>' +
      '      <div class="form-field">' +
      '        <label for="auth-password">Mot de passe <small>(facultatif si vous utilisez un code)</small></label>' +
      '        <input type="password" id="auth-password" placeholder="••••••••" autocomplete="current-password" />' +
      '      </div>' +
      '      <button type="submit" class="btn btn-primary auth-submit">Se connecter</button>' +
      '      <button type="button" class="btn btn-ghost auth-code-btn" id="auth-code-btn">📬 Recevoir un code rapide</button>' +
      '    </form>' +
      '    <form id="auth-oauth-demo" class="auth-oauth-demo" novalidate hidden>' +
      '      <p class="auth-demo-note" id="auth-demo-note"></p>' +
      '      <div class="form-field">' +
      '        <label for="auth-oauth-email">E-mail du compte</label>' +
      '        <input type="email" id="auth-oauth-email" required placeholder="marie@gmail.com" />' +
      '      </div>' +
      '      <div class="form-field">' +
      '        <label for="auth-oauth-name">Nom affiché</label>' +
      '        <input type="text" id="auth-oauth-name" placeholder="Marie Dupont" />' +
      '      </div>' +
      '      <button type="submit" class="btn btn-primary" id="auth-oauth-submit">Autoriser et continuer</button>' +
      '    </form>' +
      '    <p class="auth-status" id="auth-status" role="status" hidden></p>' +
      '  </div>' +
      '</div>';
    document.body.appendChild(wrapper);

    wrapper.addEventListener('click', function (e) {
      if (e.target === wrapper) closeModal();
    });
    document.getElementById('auth-close').addEventListener('click', closeModal);
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && !wrapper.hidden) closeModal();
    });

    // Fournisseurs : ouvre le panneau de simulation OAuth.
    wrapper.querySelectorAll('.btn-oauth').forEach(function (btn) {
      btn.addEventListener('click', function () {
        openOAuthDemo(btn.dataset.provider);
      });
    });

    // Soumission e-mail + mot de passe.
    document.getElementById('auth-form').addEventListener('submit', function (e) {
      e.preventDefault();
      const email = document.getElementById('auth-email').value.trim();
      const password = document.getElementById('auth-password').value;
      if (!email) return setStatus('Veuillez saisir votre adresse e-mail.', 'error');
      clearStatus();
      loginWithPassword(email, password).catch(function (err) {
        setStatus(err.message, 'error');
      });
    });

    // Code rapide (lien / code « magique »).
    document.getElementById('auth-code-btn').addEventListener('click', function () {
      const email = document.getElementById('auth-email').value.trim();
      if (!email) return setStatus('Saisissez d’abord votre adresse e-mail.', 'error');
      clearStatus();
      loginWithQuickCode(email).catch(function (err) {
        setStatus(err.message, 'error');
      });
    });

    // Simulation de consentement OAuth (mode local).
    document.getElementById('auth-oauth-demo').addEventListener('submit', function (e) {
      e.preventDefault();
      const provider = wrapper.dataset.pendingProvider || 'google';
      const email = document.getElementById('auth-oauth-email').value.trim();
      const name = document.getElementById('auth-oauth-name').value.trim();
      if (!email) return setStatus('E-mail requis pour la démonstration.', 'error');
      clearStatus();
      loginWithOAuth(provider, email, name).catch(function (err) {
        setStatus(err.message, 'error');
      });
    });

    modalEl = wrapper;
  }

  function openOAuthDemo(provider) {
    const demo = document.getElementById('auth-oauth-demo');
    const label = provider === 'google' ? 'Google' : 'Apple';
    demo.hidden = false;
    demo.dataset.provider = provider;
    modalEl.dataset.pendingProvider = provider;
    document.getElementById('auth-demo-note').textContent =
      '🔐 Mode démonstration : la fenêtre de consentement ' + label +
      ' est simulée localement (aucune clé OAuth réelle n’est encore branchée).';
    clearStatus();
  }

  function setStatus(message, kind) {
    const status = document.getElementById('auth-status');
    status.textContent = message;
    status.className = 'auth-status' + (kind === 'error' ? ' is-error' : '');
    status.hidden = false;
  }

  function clearStatus() {
    const status = document.getElementById('auth-status');
    status.hidden = true;
    status.textContent = '';
  }

  function openModal() {
    if (!modalEl) buildModal();
    document.getElementById('auth-oauth-demo').hidden = true;
    clearStatus();
    modalEl.hidden = false;
    requestAnimationFrame(function () {
      modalEl.classList.add('is-open');
      const email = document.getElementById('auth-email');
      if (email) email.focus();
    });
  }

  function closeModal() {
    if (!modalEl) return;
    modalEl.classList.remove('is-open');
    setTimeout(function () {
      modalEl.hidden = true;
    }, 250);
  }

  /* ---------- État connecté dans la barre de navigation ---------- */

  /** Échappe les caractères HTML avant insertion dans innerHTML (anti-XSS). */
  function escapeHtml(value) {
    return String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function renderNav() {
    const actions = document.querySelector('.header-actions');
    if (!actions) return;
    // retire un éventuel rendu précédent
    const old = document.getElementById('auth-nav-slot');
    if (old) old.remove();

    const session = load();
    const slot = document.createElement('span');
    slot.id = 'auth-nav-slot';
    slot.className = 'auth-nav-slot';

    if (session) {
      const initial = (session.user.name || session.user.email).charAt(0).toUpperCase();
      const isAccountPage =
        window.location.pathname.replace(/\/$/, '').endsWith('/account.html') ||
        window.location.pathname === '/account';
      // Connecté : affichage EXCLUSIF du cercle avatar (initiale, lien vers
      // l'espace client account.html) + nom + bouton « Déconnexion ».
      // L'icône personnage (.auth-button / USER_ICON) n'est PAS rendue :
      // les deux affichages sont mutuellement exclusifs, jamais de doublon.
      slot.innerHTML =
        '<a href="account.html" class="auth-user-link" title="Mon compte"' +
        (isAccountPage ? ' aria-current="page"' : '') +
        ' aria-label="Mon compte">' +
        '  <span class="auth-avatar" aria-hidden="true">' + escapeHtml(initial) + '</span>' +
        '  <span class="auth-user-name">' + escapeHtml(session.user.name) + '</span>' +
        '</a>' +
        '<button type="button" class="auth-logout" id="auth-logout" aria-label="Se déconnecter">Déconnexion</button>';
      slot.querySelector('#auth-logout').addEventListener('click', logout);
    } else {
      // Déconnecté : affichage EXCLUSIF de l'icône personnage qui ouvre la
      // modale de connexion / inscription. L'avatar, le nom et la
      // déconnexion ne sont pas rendus : jamais de doublon.
      slot.innerHTML =
        '<button type="button" class="auth-button" id="auth-open"' +
        ' aria-label="Se connecter" title="Se connecter">' + USER_ICON + '</button>';
      slot.querySelector('#auth-open').addEventListener('click', openModal);
    }

    // Inséré en tête des actions (avant le panier).
    actions.insertBefore(slot, actions.firstChild);
  }

  /* ---------- Initialisation ---------- */

  function init() {
    renderNav();
    restoreSession();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  // API publique pour les autres scripts (checkout, compte, etc.)
  window.AuthStore = {
    getUser: function () {
      const s = load();
      return s ? s.user : null;
    },
    getToken: function () {
      const s = load();
      return s ? s.token : null;
    },
    open: openModal,
    logout: logout,
  };
})();