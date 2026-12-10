# Image légère pour le déploiement conteneur de TechShop
FROM node:18-alpine

WORKDIR /app

# Installation des dépendances de production (couche mise en cache)
COPY package*.json ./
RUN npm ci --omit=dev

# Copie du code (les fichiers exclus sont listés dans .dockerignore)
COPY . .

# Données de l'application : le catalogue products.json est inclus dans
# l'image (voir !data/products.json dans .dockerignore) ; pour la
# persistance en production, monter un volume
# (docker run -v techshop-data:/app/data ...)
ENV NODE_ENV=production
EXPOSE 3000

# Droits d'écriture pour l'utilisateur node (le code copié est propriétaire
# de root) : indispensable pour que data/ puisse être créé/mis à jour au
# démarrage (ensureDataFiles) si aucun volume n'est monté.
RUN chown -R node:node /app

# Exécution sans root (utilisateur node fourni par l'image alpine)
USER node

CMD ["node", "server.js"]