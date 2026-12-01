#!/bin/sh
set -eu

DEPLOYMENT="$1"
NAMESPACE="$2"
if ! kubectl rollout status "deployment/${DEPLOYMENT}" --namespace "$NAMESPACE" --timeout=180s; then
  kubectl describe pods --namespace "$NAMESPACE" \
    --selector="app.kubernetes.io/name=${DEPLOYMENT}" || true
  kubectl logs --namespace "$NAMESPACE" \
    --selector="app.kubernetes.io/name=${DEPLOYMENT}" \
    --all-containers=true --tail=200 || true
  exit 1
fi
