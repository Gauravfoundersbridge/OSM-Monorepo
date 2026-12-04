module.exports = {
  apps: [
    {
      name: 'accounting-service',
      script: 'dist/main.js',
      env_production: { NODE_ENV: 'production' },
    },
  ],
};
