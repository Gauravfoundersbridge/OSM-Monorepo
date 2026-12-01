# CI/CD and deployment

## Branch model

- `development` deploys to QA.
- `main` deploys to QA, then production.
- QA and production are the only deployment environments. Add reviewer approval rules to the GitHub `qa` and `production` environments; production should be restricted to `main`.
- Feature branches deploy to QA only when a maintainer starts the generated workflow manually and selects `deploy_qa`.

Each deployable service has a generated `.github/workflows/<service>.yml` from `infra/scripts/render-workflows.py`. Edit `infra/services.json` and the generator/template, then run `python3 infra/scripts/render-workflows.py`; do not hand-edit generated files.

## Approvals and environment setup

Configure GitHub OIDC role/region/registry variables and EKS cluster/namespace variables before enabling deployments. Configure GitHub Environment reviewers for QA and production. Configure the AWS trust policy and Kubernetes RBAC for the OIDC deploy role, then apply `infra/cluster-prereqs/qa` and `infra/cluster-prereqs/prod` before application overlays.

No secrets belong in Git. External Secrets references cloud secret-manager paths; the repository contains no plaintext credentials.

## Adding a deployable service

1. Add its directory, image repository, port environment name, and QA/production names to `infra/services.json`.
2. Run `python3 infra/scripts/render-workflows.py`.
3. Add `infra/base/<service>` resources and include the base in both `infra/overlays/oms/qa` and `infra/overlays/oms/prod`.
4. Add its in-cluster URL to both cluster-prerequisite `global-config.yaml` files.
5. Configure the registry, workload secret references, environment approvals, and cluster RBAC before deployment.
