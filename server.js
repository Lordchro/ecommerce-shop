const express = require('express');
const path = require('path');
const fs = require('fs');

const app = express();
const PORT = process.env.PORT || 3000;

const DATA_DIR = path.join(__dirname, 'data');
const PRODUCTS_FILE = path.join(DATA_DIR, 'products.json');
const ORDERS_FILE = path.join(DATA_DIR, 'orders.json');

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function writeJson(file, data) {
  fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf8');
}

// Middleware : protège les routes d'écriture des produits.
// Le mot de passe admin est envoyé par le front dans le header "x-admin-key".
function requireAdmin(req, res, next) {
  const expectedKey = process.env.ADMIN_KEY || 'mon-mot-de-passe-admin';
  if (req.headers['x-admin-key'] !== expectedKey) {
    return res.status(401).json({ error: 'Accès admin refusé.' });
  }
  next();
}

// GET /api/products (optionnel: ?category=Audio)
app.get('/api/products', (req, res) => {
  try {
    const products = readJson(PRODUCTS_FILE);
    const { category } = req.query;
    if (category) {
      const filtered = products.filter(
        (p) => p.category.toLowerCase() === String(category).toLowerCase()
      );
      return res.json(filtered);
    }
    res.json(products);
  } catch (err) {
    res.status(500).json({ error: "Impossible de lire les produits." });
  }
});

// GET /api/products/:id
app.get('/api/products/:id', (req, res) => {
  try {
    const products = readJson(PRODUCTS_FILE);
    const product = products.find((p) => p.id === Number(req.params.id));
    if (!product) return res.status(404).json({ error: 'Produit introuvable.' });
    res.json(product);
  } catch (err) {
    res.status(500).json({ error: "Impossible de lire le produit." });
  }
});

// POST /api/products (ajoute un nouveau produit — réservé à l'admin)
app.post('/api/products', requireAdmin, (req, res) => {
  try {
    const { name, category, price, image, description, stock } = req.body || {};
    if (
      !name ||
      !category ||
      typeof price !== 'number' ||
      !Number.isFinite(price) ||
      price <= 0
    ) {
      return res.status(400).json({
        error: "Champs requis : name, category et un price valide (> 0).",
      });
    }

    const products = readJson(PRODUCTS_FILE);
    const newId =
      products.length > 0 ? Math.max(...products.map((p) => p.id)) + 1 : 1;

    const product = {
      id: newId,
      name,
      category,
      price: Math.round(price * 100) / 100,
      image:
        image ||
        'https://images.unsplash.com/photo-1526304640581-d334cdbbf45e?auto=format&fit=crop&w=600&q=80',
      description: description || '',
      stock: Math.max(0, Math.floor(Number(stock) || 0)),
    };

    products.push(product);
    writeJson(PRODUCTS_FILE, products);
    res.status(201).json(product);
  } catch (err) {
    res.status(500).json({ error: "Erreur lors de l'ajout du produit." });
  }
});

// PUT /api/products/:id (modifie un produit — réservé à l'admin)
app.put('/api/products/:id', requireAdmin, (req, res) => {
  try {
    const products = readJson(PRODUCTS_FILE);
    const product = products.find((p) => p.id === Number(req.params.id));
    if (!product) return res.status(404).json({ error: 'Produit introuvable.' });

    const { name, category, price, image, description, stock } = req.body || {};

    // Champs optionnels : on ne met à jour que ceux fournis,
    // mais si un price est envoyé il doit rester valide.
    if (price !== undefined) {
      const parsedPrice = Number(price);
      if (!Number.isFinite(parsedPrice) || parsedPrice <= 0) {
        return res.status(400).json({ error: 'Le prix doit être un nombre valide (> 0).' });
      }
      product.price = Math.round(parsedPrice * 100) / 100;
    }
    if (name !== undefined) product.name = name;
    if (category !== undefined) product.category = category;
    if (image !== undefined) product.image = image;
    if (description !== undefined) product.description = description;
    if (stock !== undefined) {
      product.stock = Math.max(0, Math.floor(Number(stock) || 0));
    }

    writeJson(PRODUCTS_FILE, products);
    res.json(product);
  } catch (err) {
    res.status(500).json({ error: "Erreur lors de la modification du produit." });
  }
});

// DELETE /api/products/:id (supprime un produit — réservé à l'admin)
app.delete('/api/products/:id', requireAdmin, (req, res) => {
  try {
    const products = readJson(PRODUCTS_FILE);
    const index = products.findIndex((p) => p.id === Number(req.params.id));
    if (index === -1) return res.status(404).json({ error: 'Produit introuvable.' });

    products.splice(index, 1);
    writeJson(PRODUCTS_FILE, products);
    res.json({ message: 'Produit supprimé.' });
  } catch (err) {
    res.status(500).json({ error: 'Erreur lors de la suppression du produit.' });
  }
});

// GET /api/orders
app.get('/api/orders', (req, res) => {
  try {
    res.json(readJson(ORDERS_FILE));
  } catch (err) {
    res.status(500).json({ error: "Impossible de lire les commandes." });
  }
});

// POST /api/orders
app.post('/api/orders', (req, res) => {
  try {
    const { items, customer } = req.body || {};
    if (!Array.isArray(items) || items.length === 0) {
      return res
        .status(400)
        .json({ error: "La commande doit contenir au moins un article." });
    }

    const products = readJson(PRODUCTS_FILE);
    const orderItems = [];

    for (const item of items) {
      const product = products.find((p) => p.id === Number(item.id));
      if (!product) {
        return res
          .status(400)
          .json({ error: `Produit introuvable (id: ${item.id}).` });
      }
      const quantity = Math.max(1, Number(item.quantity) || 1);
      if (product.stock < quantity) {
        return res.status(400).json({
          error: `Stock insuffisant pour « ${product.name} » (disponible: ${product.stock}).`,
        });
      }
      orderItems.push({
        id: product.id,
        name: product.name,
        price: product.price,
        quantity,
      });
    }

    // Décrément du stock
    for (const item of orderItems) {
      const product = products.find((p) => p.id === item.id);
      product.stock -= item.quantity;
    }
    writeJson(PRODUCTS_FILE, products);

    const total = orderItems.reduce(
      (sum, it) => sum + it.price * it.quantity,
      0
    );

    const order = {
      id: Date.now(),
      customer: customer || null,
      items: orderItems,
      total: Math.round(total * 100) / 100,
      status: 'confirmed',
      createdAt: new Date().toISOString(),
    };

    const orders = readJson(ORDERS_FILE);
    orders.push(order);
    writeJson(ORDERS_FILE, orders);

    res.status(201).json(order);
  } catch (err) {
    res.status(500).json({ error: 'Erreur lors de la création de la commande.' });
  }
});

app.listen(PORT, () => {
  console.log(`Serveur TechShop démarré sur http://localhost:${PORT}`);
});
