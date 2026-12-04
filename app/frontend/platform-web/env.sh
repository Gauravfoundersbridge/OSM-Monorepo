#!/bin/sh
set -eu
cat > /usr/share/nginx/html/env.js <<EOF
window.__ENV__ = {
  API_BASE_URL: "${API_BASE_URL:-http://localhost:3002}",
  AUTH_BASE_URL: "${AUTH_BASE_URL:-http://localhost:3020}"
};
EOF
