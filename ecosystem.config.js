// Configuration PM2 pour un déploiement sur VPS.
// Usage : pm2 start ecosystem.config.js  (puis : pm2 save / pm2 startup)
module.exports = {
  apps: [
    {
      name: 'techshop',
      script: 'server.js',
      instances: 1, // un seul processus : les données sont dans des fichiers JSON
      exec_mode: 'fork',
      env: {
        NODE_ENV: 'production',
        PORT: 3000, // le PORT réel est fourni par l'hébergeur / reverse proxy
      },
      max_memory_restart: '300M',
      autorestart: true,
    },
  ],
};