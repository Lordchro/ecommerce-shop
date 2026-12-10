/* ============================================================
   TechShop — tests/auth-nav.test.js
   Vérifie le rendu EXCLUSIF du bouton compte dans le header
   (renderNav de public/js/auth.js) :
     - déconnecté : uniquement l'icône personnage (.auth-button),
       aucun avatar / nom / bouton « Déconnexion » ;
     - connecté  : uniquement le cercle avatar (.auth-avatar) + nom
       (lien account.html) + bouton « Déconnexion », aucune icône
       personnage (.auth-button / SVG USER_ICON).
   Exécution : node tests/auth-nav.test.js
   ============================================================ */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const AUTH_JS_PATH = path.join(__dirname, '..', 'public', 'js', 'auth.js');
const AUTH_JS_SOURCE = fs.readFileSync(AUTH_JS_PATH, 'utf8');

/* Marqueur du SVG « icône personnage » (USER_ICON) de auth.js. */
const PERSON_ICON_MARKER = 'M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2';

/* ---------- Shim DOM minimal (suffisant pour renderNav) ---------- */

function makeEl(tag) {
  return {
    tagName: String(tag).toUpperCase(),
    id: '',
    className: '',
    hidden: false,
    dataset: {},
    style: {},
    textContent: '',
    innerHTML: '',
    children: [],
    parentNode: null,
    attributes: {},
    classList: { add() {}, remove() {}, contains() { return false; } },
    get firstChild() { return this.children[0] || null; },
    setAttribute(k, v) { this.attributes[k] = v; if (k === 'id') this.id = v; },
    addEventListener() {},
    focus() {},
    appendChild(c) { c.parentNode = this; this.children.push(c); return c; },
    insertBefore(c, ref) {
      c.parentNode = this;
      const i = ref ? this.children.indexOf(ref) : -1;
      if (i >= 0) this.children.splice(i, 0, c);
      else this.children.push(c);
      return c;
    },
    remove() {
      if (this.parentNode) {
        this.parentNode.children = this.parentNode.children.filter((x) => x !== this);
      }
    },
    querySelector(sel) { return queryIn(this, sel); },
    querySelectorAll() { return []; },
  };
}

function findById(root, id) {
  if (root.id === id) return root;
  for (const child of root.children) {
    const found = findById(child, id);
    if (found) return found;
  }
  return null;
}

function queryIn(root, sel) {
  if (sel.startsWith('#')) {
    const id = sel.slice(1);
    const found = findById(root, id);
    if (found) return found;
    /* L'élément peut vivre dans un innerHTML (string) : renvoyer un stub. */
    if (root.innerHTML && root.innerHTML.includes('id="' + id + '"')) return makeEl('stub');
    return null;
  }
  if (sel.startsWith('.')) {
    const cls = sel.slice(1);
    if (root.className && root.className.split(/\s+/).includes(cls)) return root;
    if (root.innerHTML && root.innerHTML.includes('class="' + cls + '"')) return makeEl('stub');
  }
  for (const child of root.children) {
    const found = queryIn(child, sel);
    if (found) return found;
  }
  return null;
}

function makeStorage(session) {
  const store = session ? { 'techshop-auth': JSON.stringify(session) } : {};
  return {
    getItem: (k) => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); },
    removeItem: (k) => { delete store[k]; },
  };
}

/* ---------- Exécution de auth.js dans un contexte isolé ---------- */

async function runAuth(session, pathname) {
  const headerActions = makeEl('nav');
  headerActions.className = 'header-actions';
  const body = makeEl('body');
  body.appendChild(headerActions);

  const document = {
    readyState: 'complete',
    body,
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() { return true; },
    createElement(tag) { return makeEl(tag); },
    getElementById(id) { return findById(body, id); },
    querySelector(sel) { return queryIn(body, sel); },
    querySelectorAll() { return []; },
  };

  const sandbox = {
    console,
    setTimeout,
    clearTimeout,
    requestAnimationFrame(fn) { fn(); },
    CustomEvent: function CustomEvent(type, opts) { this.type = type; this.detail = opts && opts.detail; },
    /* restoreSession() appelle GET /api/auth/me : répondre « token valide ». */
    fetch() {
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({}) });
    },
    localStorage: makeStorage(session),
    document,
  };
  sandbox.window = sandbox;
  sandbox.window.location = { pathname: pathname || '/' };
  sandbox.location = sandbox.window.location;

  vm.createContext(sandbox);
  vm.runInContext(AUTH_JS_SOURCE, sandbox, { filename: AUTH_JS_PATH });
  /* Laisser les micro-taches (restoreSession) se résoudre. */
  await new Promise((resolve) => setImmediate(resolve));

  return sandbox.document.getElementById('auth-nav-slot');
}

/* ---------- Tests ---------- */

async function testLoggedOut() {
  const slot = await runAuth(null, '/index.html');
  assert(slot, 'Échec : #auth-nav-slot introuvable après rendu');
  const html = slot.innerHTML;

  assert(html.includes('auth-button') && html.includes('auth-open'),
    'Échec (déconnecté) : icône personnage absente');
  assert(html.includes(PERSON_ICON_MARKER),
    'Échec (déconnecté) : SVG icône personnage absent');
  assert(!html.includes('auth-avatar'),
    'Échec (déconnecté) : doublon — cercle avatar présent');
  assert(!html.includes('auth-user-name'),
    'Échec (déconnecté) : doublon — nom utilisateur présent');
  assert(!html.includes('auth-logout'),
    'Échec (déconnecté) : doublon — bouton Déconnexion présent');
  assert(!html.includes('account.html'),
    'Échec (déconnecté) : lien account.html présent');
  console.log('✔ Déconnecté : uniquement l\u2019icône personnage (connexion / inscription)');
}

async function testLoggedIn() {
  const slot = await runAuth(
    { token: 'tok-123', user: { name: 'Rémy Durand', email: 'remy@exemple.fr' } },
    '/index.html'
  );
  assert(slot, 'Échec : #auth-nav-slot introuvable après rendu');
  const html = slot.innerHTML;

  assert(html.includes('auth-avatar') && html.includes('R'),
    'Échec (connecté) : cercle avatar avec initiale absent');
  assert(html.includes('auth-user-name') && html.includes('Rémy Durand'),
    'Échec (connecté) : nom utilisateur absent');
  assert(html.includes('href="account.html"'),
    'Échec (connecté) : accès account.html absent');
  assert(html.includes('auth-logout'),
    'Échec (connecté) : bouton Déconnexion absent');
  assert(!html.includes('auth-button'),
    'Échec (connecté) : doublon — bouton icône personnage présent');
  assert(!html.includes(PERSON_ICON_MARKER),
    'Échec (connecté) : doublon — SVG icône personnage présent');
  console.log('✔ Connecté : uniquement cercle avatar (initiale) + nom + Déconnexion');
}

async function testLoggedInOnAccountPage() {
  const slot = await runAuth(
    { token: 'tok-123', user: { name: 'Alice Martin', email: 'alice@exemple.fr' } },
    '/account.html'
  );
  assert(slot, 'Échec : #auth-nav-slot introuvable sur account.html');
  const html = slot.innerHTML;
  assert(html.includes('aria-current="page"'),
    'Échec (account.html) : aria-current="page" absent du lien compte');
  assert(!html.includes('auth-button') && !html.includes(PERSON_ICON_MARKER),
    'Échec (account.html) : doublon — icône personnage présente');
  console.log('✔ account.html (connecté) : aria-current présent, pas de doublon');
}

(async function main() {
  try {
    await testLoggedOut();
    await testLoggedIn();
    await testLoggedInOnAccountPage();
    console.log('\n✅ Tous les tests du bouton compte sont passés (aucun doublon).');
  } catch (err) {
    console.error('\n❌ ' + err.message);
    process.exit(1);
  }
})();