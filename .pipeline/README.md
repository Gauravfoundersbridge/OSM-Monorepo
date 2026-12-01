# Deployment pipeline scripts

| Script                                                    | Responsibility                                                                                         |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `version-detect.sh <service> <package-dir>`               | Produces `YYYY.MM.DD.<run>.<sha8>.<pkgver>` and writes a workflow output plus `version-<service>.txt`. |
| `docker-build.sh <service> <dockerfile-dir> <image-repo>` | Buildx builds from the repository root, tags and pushes the image.                                     |
| `post-deploy-check.sh <deployment> <namespace>`           | Waits for rollout; on failure prints pod description and recent container logs.                        |

Configure registry and AWS OIDC variables in GitHub before enabling generated deploy workflows. These scripts contain no credentials.
