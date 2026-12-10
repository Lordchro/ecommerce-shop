/* ============================================================
   TechShop — services/mailer.js
   Service d'envoi d'e-mails transactionnels (nodemailer).

   Configuration via variables d'environnement (.env) :
   - SMTP_HOST : serveur SMTP (ex. smtp.example.com)
   - SMTP_PORT : port SMTP (587 pour STARTTLS, 465 pour SSL)
   - SMTP_USER : identifiant / utilisateur SMTP
   - SMTP_PASS : mot de passe / app password SMTP
   - SMTP_FROM : adresse d'expédition (ex. "TechShop <boutique@techshop.dev>")

   Si la configuration est incomplète, aucun envoi n'est tenté :
   sendOrderConfirmationEmail() renvoie alors { ok: false, skipped: true }
   sans jamais lever d'exception — l'appelant (route POST /api/orders)
   traite l'e-mail comme non-bloquant : la commande reste validée même
   si la messagerie échoue.
   ============================================================ */

'use strict';

const nodemailer = require('nodemailer');

// Libellés lisibles des moyens de paiement acceptés par le backend.
const PAYMENT_METHOD_LABELS = {
  apple_pay: 'Apple Pay',
  google_pay: 'Google Pay',
  klarna: 'Klarna',
  card: 'Carte bancaire (Mastercard / Visa)',
};

/** Indique si la configuration SMTP est complète. */
function isMailConfigured() {
  return Boolean(
    process.env.SMTP_HOST &&
      process.env.SMTP_PORT &&
      process.env.SMTP_USER &&
      process.env.SMTP_PASS &&
      process.env.SMTP_FROM
  );
}

// Transporteur créé paresseusement (une seule instance par processus).
let transporter = null;

function getTransporter() {
  if (transporter) return transporter;
  // Port normalisé en nombre : 587 (STARTTLS) par défaut, 465 = SSL.
  const smtpPort = Number(process.env.SMTP_PORT) || 587;
  transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: smtpPort,
    secure: Number(process.env.SMTP_PORT) === 465, // 465 = SSL, 587 = STARTTLS
    auth: {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS,
    },
  });
  return transporter;
}

/** Formate un montant en euros (ex. 1299.9 → "1 299,90 €"). */
function formatPrice(value) {
  const n = Math.round((Number(value) || 0) * 100) / 100;
  return (
    n.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) +
    ' €'
  );
}

/** Formate une date ISO en date française lisible (ex. "12 octobre 2026 à 14:30"). */
function formatDate(isoDate) {
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return String(isoDate || '');
  return date.toLocaleString('fr-FR', {
    day: '2-digit',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/** Échappe les caractères HTML (prévention XSS dans l'e-mail). */
function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Adresse de livraison multi-lignes d'un client (chaîne unique). */
function formatDeliveryAddress(customer) {
  if (!customer) return '';
  const lines = [
    [customer.firstName, customer.lastName].filter(Boolean).join(' ') ||
      customer.name ||
      '',
    customer.apartment,
    customer.address,
    [customer.postalCode, customer.city].filter(Boolean).join(' '),
    customer.country,
    customer.phone,
  ];
  return lines.filter(Boolean).join('\n');
}

/* ---------- Gabarit HTML de l'e-mail de confirmation ---------- */

function buildOrderEmailHtml(order) {
  const customer = order.customer || {};
  const itemsRows = (order.items || [])
    .map(function (item) {
      const variant = item.color
        ? '<br><span style="color:#8a857e;font-size:12px;">Couleur : ' +
          escapeHtml(item.color) +
          '</span>'
        : '';
      return (
        '<tr>' +
        '<td style="padding:10px 12px;border-bottom:1px solid #e5e0da;">' +
        escapeHtml(item.name) + variant +
        '</td>' +
        '<td style="padding:10px 12px;border-bottom:1px solid #e5e0da;text-align:center;">' +
        escapeHtml(item.quantity) +
        '</td>' +
        '<td style="padding:10px 12px;border-bottom:1px solid #e5e0da;text-align:right;">' +
        formatPrice(item.price * item.quantity) +
        '</td>' +
        '</tr>'
      );
    })
    .join('');

  const paymentLabel =
    PAYMENT_METHOD_LABELS[order.paymentMethod] || 'Non précisé';
  const address = formatDeliveryAddress(customer);
  const orderNumber = order.orderNumber || order.id;

  const rows = [
    '<!DOCTYPE html>',
    '<html lang="fr">',
    '<body style="margin:0;padding:0;background:#faf4ee;font-family:Inter,\'Segoe UI\',system-ui,sans-serif;color:#333;">',
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#faf4ee;padding:24px 12px;">',
    '<tr><td align="center">',
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid #e5e0da;border-radius:12px;overflow:hidden;">',
    '<tr><td style="background:#111111;color:#ffffff;padding:20px 24px;text-align:center;font-size:18px;font-weight:700;letter-spacing:.18em;">TECHSHOP</td></tr>',
    '<tr><td style="padding:28px 24px;">',
    '<h1 style="margin:0 0 8px;font-size:22px;">Merci pour votre commande !</h1>',
    '<p style="margin:0 0 20px;color:#8a857e;font-size:14px;">Votre commande est confirmée. Voici son récapitulatif :</p>',
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:14px;margin-bottom:20px;">',
    '<tr><td style="padding:4px 0;color:#8a857e;">Numéro de commande</td><td style="padding:4px 0;text-align:right;font-weight:700;">#' + escapeHtml(orderNumber) + '</td></tr>',
    '<tr><td style="padding:4px 0;color:#8a857e;">Date</td><td style="padding:4px 0;text-align:right;">' + escapeHtml(formatDate(order.createdAt)) + '</td></tr>',
    '<tr><td style="padding:4px 0;color:#8a857e;">E-mail</td><td style="padding:4px 0;text-align:right;">' + escapeHtml(customer.email || '') + '</td></tr>',
    '<tr><td style="padding:4px 0;color:#8a857e;">Paiement</td><td style="padding:4px 0;text-align:right;">' + escapeHtml(paymentLabel) + '</td></tr>',
    '</table>',
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #e5e0da;border-radius:10px;font-size:14px;margin-bottom:20px;">',
    '<tr style="background:#faf4ee;"><th style="padding:10px 12px;text-align:left;">Article</th><th style="padding:10px 12px;text-align:center;">Qté</th><th style="padding:10px 12px;text-align:right;">Total</th></tr>',
    itemsRows,
    '<tr><td colspan="2" style="padding:12px;font-weight:700;">Total payé</td><td style="padding:12px;text-align:right;font-weight:700;">' + formatPrice(order.total) + '</td></tr>',
    '</table>',
    '<p style="margin:0 0 6px;font-size:13px;font-weight:700;">Adresse de livraison</p>',
    '<p style="margin:0 0 20px;color:#555;font-size:14px;white-space:pre-line;">' + escapeHtml(address) + '</p>',
    '<p style="margin:0;color:#8a857e;font-size:13px;">Une question ? Répondez à cet e-mail ou contactez notre support.</p>',
    '</td></tr>',
    '<tr><td style="padding:16px 24px;border-top:1px solid #e5e0da;color:#8a857e;font-size:12px;text-align:center;">© 2026 TechShop — Boutique de démonstration.</td></tr>',
    '</table>',
    '</td></tr>',
    '</table>',
    '</body>',
    '</html>',
  ];
  return rows.join('\n');
}

/* ---------- API publique ---------- */

/**
 * Envoie l'e-mail HTML de confirmation de commande.
 * Ne lève jamais d'exception : renvoie toujours un objet de résultat.
 * @param {object} order — commande telle qu'enregistrée par POST /api/orders
 * @returns {Promise<{ ok: boolean, skipped?: boolean, error?: string }>}
 */
async function sendOrderConfirmationEmail(order) {
  try {
    const customer = order && order.customer;
    if (!customer || !customer.email) {
      return { ok: false, skipped: true, error: 'Aucune adresse e-mail fournie.' };
    }
    if (!isMailConfigured()) {
      console.warn(
        '[mail] SMTP non configuré (SMTP_HOST/PORT/USER/PASS/FROM absents) : ' +
          "e-mail de confirmation ignoré pour la commande #%s.",
        order.orderNumber || order.id
      );
      return { ok: false, skipped: true, error: 'SMTP non configuré.' };
    }

    // Trace visible dans les logs Render : destinataire + configuration SMTP.
    // (Le port est relu ici car smtpPort est propre à getTransporter().)
    console.log('[MAIL] Envoi vers', customer.email,
      '(SMTP %s:%s, secure=%s)',
      process.env.SMTP_HOST,
      Number(process.env.SMTP_PORT) || 587,
      Number(process.env.SMTP_PORT) === 465);

    const info = await getTransporter().sendMail({
      from: process.env.SMTP_FROM,
      to: customer.email,
      subject:
        'Confirmation de votre commande #' + (order.orderNumber || order.id) + ' — TechShop',
      html: buildOrderEmailHtml(order),
    });
    console.log('[mail] E-mail de confirmation envoyé : %s', info.messageId);
    return { ok: true };
  } catch (err) {
    // Jamais bloquant pour la commande : simple journalisation.
    console.error('[MAIL ERROR]', err);
    console.error(
      "[mail] Échec de l'envoi de l'e-mail de confirmation :",
      err && err.message ? err.message : err
    );
    return { ok: false, error: String((err && err.message) || err) };
  }
}

module.exports = {
  sendOrderConfirmationEmail,
  isMailConfigured,
  // Exportés pour les tests unitaires éventuels.
  buildOrderEmailHtml,
  formatPrice,
};