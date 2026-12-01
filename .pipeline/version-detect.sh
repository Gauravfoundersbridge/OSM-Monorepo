#!/bin/sh
set -eu

SERVICE="$1"
PACKAGE_DIR="$2"
PACKAGE_VERSION="$(node -p "require('./${PACKAGE_DIR}/package.json').version")"
RUN_NUMBER="${GITHUB_RUN_NUMBER:-local}"
COMMIT_SHA="$(git rev-parse --short=8 HEAD 2>/dev/null || printf '00000000')"
VERSION="$(date -u +%Y.%m.%d).${RUN_NUMBER}.${COMMIT_SHA}.${PACKAGE_VERSION}"

printf '%s\n' "$VERSION" > "version-${SERVICE}.txt"
if [ -n "${GITHUB_OUTPUT:-}" ]; then
  printf 'version=%s\n' "$VERSION" >> "$GITHUB_OUTPUT"
fi
printf '%s\n' "$VERSION"
