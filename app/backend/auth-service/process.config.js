module.exports = {
  apps: [
    { name: 'auth-service', script: 'dist/main.js', env_production: { NODE_ENV: 'production' } },
  ],
};
