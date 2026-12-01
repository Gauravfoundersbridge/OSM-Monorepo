module.exports = {
  apps: [
    { name: 'log-tracer', script: 'dist/main.js', env_production: { NODE_ENV: 'production' } },
  ],
};
