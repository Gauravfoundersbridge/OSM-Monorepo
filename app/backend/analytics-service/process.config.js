module.exports = {
  apps: [
    {
      name: 'analytics-service',
      script: 'dist/main.js',
      env_production: { NODE_ENV: 'production' },
    },
  ],
};
