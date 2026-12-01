module.exports = {
  apps: [
    { name: 'cron-scheduler', script: 'dist/main.js', env_production: { NODE_ENV: 'production' } },
  ],
};
