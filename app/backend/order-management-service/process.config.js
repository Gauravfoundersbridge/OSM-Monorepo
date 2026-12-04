module.exports = {
  apps: [
    {
      name: 'order-management-service',
      script: 'dist/main.js',
      env_production: { NODE_ENV: 'production' },
    },
  ],
};
