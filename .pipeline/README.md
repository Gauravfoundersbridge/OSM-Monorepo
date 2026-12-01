# Deployment pipeline scripts

| Script                                                    | Responsibility                                                                                         |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `version-detect.sh <service> <package-dir>`               | Produces `YYYY.MM.DD.<run>.<sha8>.<pkgver>` and writes a workflow output plus `version-<service>.txt`. |
| `docker-build.sh <service> <dockerfile-dir> <image-repo>` | Buildx builds from the repository root, tags and pushes the image.                                     |
| `post-deploy-check.sh <deployment> <namespace>`           | Waits for rollout; on failure prints pod description and recent container logs.                        |

Set the repository variable `DEPLOYMENTS_ENABLED` to `true` only after configuring the AWS OIDC, registry, cluster, and namespace variables documented in [the CI/CD runbook](../docs/runbooks/cicd.md). Until then, generated deploy workflows are skipped. These scripts contain no credentials.
