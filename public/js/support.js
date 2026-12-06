/* ==========================================================================
   TechShop — support.js
   Page « Support client » (support.html) : validation du formulaire de
   ticket puis envoi à POST /api/support/tickets, avec confirmation
   visuelle ou message d'erreur. Aucune dépendance externe.
   ========================================================================== */

(function () {
  'use strict';

  /* ---------- Références DOM ---------- */
  var form = document.getElementById('support-form');
  var submitBtn = document.getElementById('support-submit');
  var errorBox = document.getElementById('support-error');
  var successBox = document.getElementById('support-success');
  var ticketIdEl = document.getElementById('support-ticket-id');
  var ticketEmailEl = document.getElementById('support-ticket-email');

  if (!form) return; // Page sans formulaire : on ne fait rien.

  // Regex email simple, cohérente avec la validation serveur (isValidEmail).
  var EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  /* ---------- Helpers ---------- */

  // Affiche (ou vide) le message d'erreur d'un champ précis.
  function setFieldError(field, message) {
    var el = document.getElementById('error-' + field);
    if (el) el.textContent = message || '';
  }

  // Vide toutes les erreurs de champ.
  function clearErrors() {
    ['name', 'email', 'subject', 'message'].forEach(function (f) { setFieldError(f, ''); });
    errorBox.hidden = true;
    errorBox.textContent = '';
  }

  // Validation locale : renvoie true si le formulaire est valide.
  function validate(values) {
    var ok = true;
    if (!values.name) { setFieldError('name', 'Le nom est requis.'); ok = false; }
    if (!values.email) { setFieldError('email', 'L\'email est requis.'); ok = false; }
    else if (!EMAIL_RE.test(values.email)) { setFieldError('email', 'Format d\'email invalide.'); ok = false; }
    if (!values.subject) { setFieldError('subject', 'Le sujet est requis.'); ok = false; }
    if (!values.message) { setFieldError('message', 'Le message est requis.'); ok = false; }
    return ok;
  }

  // Affiche l'erreur globale (envoi refusé, serveur injoignable…).
  function showGlobalError(message) {
    errorBox.textContent = message;
    errorBox.hidden = false;
  }

  /* ---------- Soumission ---------- */

  form.addEventListener('submit', function (event) {
    event.preventDefault();
    clearErrors();

    var values = {
      name: form.elements.name.value.trim(),
      email: form.elements.email.value.trim(),
      subject: form.elements.subject.value.trim(),
      message: form.elements.message.value.trim()
    };

    if (!validate(values)) return;

    // État « envoi en cours » : bouton désactivé + libellé explicite.
    submitBtn.disabled = true;
    submitBtn.textContent = 'Envoi en cours…';

    fetch('/api/support/tickets', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(values)
    })
      .then(function (res) {
        return res.json().catch(function () { return {}; }).then(function (data) {
          return { ok: res.ok, status: res.status, data: data };
        });
      })
      .then(function (result) {
        if (!result.ok) {
          // Le serveur renvoie { message } ou { error } selon les cas.
          throw new Error(result.data.message || result.data.error || 'Envoi impossible. Réessayez plus tard.');
        }
        // Succès : on masque le formulaire et on affiche la confirmation.
        form.hidden = true;
        var ticket = result.data.ticket || result.data;
        ticketIdEl.textContent = ticket.id ? '#' + ticket.id : '';
        ticketEmailEl.textContent = values.email;
        successBox.hidden = false;
        successBox.scrollIntoView({ behavior: 'smooth', block: 'center' });
      })
      .catch(function (err) {
        showGlobalError(err.message || 'Erreur réseau : vérifiez votre connexion.');
      })
      .finally(function () {
        submitBtn.disabled = false;
        submitBtn.textContent = '📨 Envoyer ma demande';
      });
  });
})();