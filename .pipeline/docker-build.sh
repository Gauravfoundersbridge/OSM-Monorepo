#!/bin/sh
set -eu

SERVICE="$1"
DOCKERFILE_DIR="$2"
IMAGE_REPO="$3"
VERSION="$(cat "version-${SERVICE}.txt")"
IMAGE="${REGISTRY_PREFIX}/${IMAGE_REPO}:${VERSION}"

docker buildx build --file "${DOCKERFILE_DIR}/Dockerfile" --tag "$IMAGE" --push .
printf '%s\n' "$IMAGE"
