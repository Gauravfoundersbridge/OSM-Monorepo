module.exports = {
  apps: [
    {
      name: 'inventory-api-service',
      script: 'dist/main.js',
      env_production: { NODE_ENV: 'production' },
    },
  ],
};
