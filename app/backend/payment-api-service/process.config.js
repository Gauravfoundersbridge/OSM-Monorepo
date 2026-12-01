module.exports = {
  apps: [
    {
      name: 'payment-api-service',
      script: 'dist/main.js',
      env_production: { NODE_ENV: 'production' },
    },
  ],
};
