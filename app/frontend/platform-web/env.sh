#!/bin/sh
set -eu
cat > /tmp/env.js <<EOF
window.__ENV__ = {
  API_BASE_URL: "${API_BASE_URL:-http://localhost:3002}",
  ACCOUNTING_API_BASE_URL: "${ACCOUNTING_API_BASE_URL:-http://localhost:3006}",
  AUTH_BASE_URL: "${AUTH_BASE_URL:-http://localhost:3020}",
  WAREHOUSE_API_BASE_URL: "${WAREHOUSE_API_BASE_URL:-http://localhost:3004}",
  ORGANISATION_ID: "${ORGANISATION_ID:-}",
  BRANDS: ${BRANDS:-null}
};
EOF
