module.exports = {
  apps: [
    {
      name: 'warehouse-management-service',
      script: 'dist/main.js',
      env_production: { NODE_ENV: 'production' },
    },
  ],
};
