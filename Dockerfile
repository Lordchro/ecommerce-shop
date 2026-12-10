# Image légère pour le déploiement conteneur de TechShop
FROM node:18-alpine

WORKDIR /app

# Installation des dépendances de production (couche mise en cache)
COPY package*.json ./
RUN npm ci --omit=dev

# Copie du code (les fichiers exclus sont listés dans .dockerignore)
COPY . .

# Données de l'application : à monter en volume pour la persistance
# (docker run -v techshop-data:/app/data ...)
ENV NODE_ENV=production
EXPOSE 3000

# Exécution sans root (utilisateur node fourni par l'image alpine)
USER node

CMD ["node", "server.js"]