module.exports = {
  apps: [
    {
      name: 'reconciliation-service',
      script: 'dist/main.js',
      env_production: { NODE_ENV: 'production' },
    },
  ],
};
