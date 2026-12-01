module.exports = {
  apps: [
    {
      name: 'notification-service',
      script: 'dist/main.js',
      env_production: { NODE_ENV: 'production' },
    },
  ],
};
