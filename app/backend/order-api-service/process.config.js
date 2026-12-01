module.exports = {
  apps: [
    {
      name: 'order-api-service',
      script: 'dist/main.js',
      env_production: { NODE_ENV: 'production' },
    },
  ],
};
