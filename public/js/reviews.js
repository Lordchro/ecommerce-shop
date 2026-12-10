/* ============================================================
   TechShop — public/js/reviews.js
   Page d'avis clients (reviews.html?id=X).
   - Lit le paramètre ?id= pour rattacher les avis au produit ;
   - charge le produit via GET /api/products/:id afin de personnaliser
     le titre et le sous-titre avec son nom ;
   - complète les liens « Retour à la fiche produit » avec ?id= ;
   - dégradation gracieuse : sans id valide, les liens retournent
     simplement vers l'accueil (href par défaut dans le HTML).
   ============================================================ */

(function () {
  'use strict';

  var params = new URLSearchParams(window.location.search);
  var rawId = params.get('id');
  var id = Number(rawId);

  // Id absent ou invalide : on conserve le comportement par défaut (accueil).
  if (rawId === null || !Number.isInteger(id) || id <= 0) return;

  var productUrl = 'product.html?id=' + encodeURIComponent(id);

  // Liens retour vers la fiche produit (haut et bas de page)
  var backTop = document.getElementById('reviews-back-link');
  var backBottom = document.getElementById('reviews-back-link-bottom');
  if (backTop) backTop.href = productUrl;
  if (backBottom) backBottom.href = productUrl;

  // Personnalisation avec le nom du produit (titre + sous-titre)
  fetch('/api/products/' + encodeURIComponent(id), {
    headers: { Accept: 'application/json' },
  })
    .then(function (response) {
      if (!response.ok) throw new Error('HTTP ' + response.status);
      return response.json();
    })
    .then(function (product) {
      if (!product || !product.name) return;
      document.title = 'Avis — ' + product.name + ' – TechShop';

      var titleEl = document.getElementById('reviews-title');
      if (titleEl) titleEl.textContent = 'Avis clients — ' + product.name;

      var subtitleEl = document.getElementById('reviews-subtitle');
      if (subtitleEl) {
        subtitleEl.textContent =
          'Notes et commentaires laissés par des clients vérifiés après ' +
          'l’achat de « ' + product.name + ' ».';
      }
    })
    .catch(function (error) {
      // Produit introuvable : les avis génériques restent affichés,
      // les liens retournent vers l'accueil (comportement par défaut).
      console.error('[avis] Impossible de charger le produit :', error);
    });
})();