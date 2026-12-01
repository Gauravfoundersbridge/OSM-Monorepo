module.exports = {
  apps: [
    {
      name: 'catalog-api-service',
      script: 'dist/main.js',
      env_production: { NODE_ENV: 'production' },
    },
  ],
};
