# CI gates

| Gate          | Purpose                                                             | Baseline/update guidance                                                                                                                                      |
| ------------- | ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| npm audit     | Checks production dependency advisories at low severity             | Upgrade or replace affected packages; do not lower severity thresholds to hide unresolved risks.                                                              |
| Gitleaks      | Scans full Git history for secrets                                  | `.gitleaks-baseline.json` starts empty; review findings and use the tool's baseline workflow only for confirmed historical findings. Never add a real secret. |
| OSV-Scanner   | Scans the root npm lockfile against OSV advisories                  | Resolve vulnerable dependency paths and regenerate the one root lockfile.                                                                                     |
| Semgrep       | Runs TypeScript, Node.js, and secrets rulesets                      | Fix findings or document a narrow, reviewed exception.                                                                                                        |
| License check | Compares production dependency licenses to `.license-baseline.json` | Review new license identifiers before adding them to `allowed_licenses`.                                                                                      |
| Trivy config  | Scans Docker and infrastructure configuration                       | Review `.trivyignore` entries, include owner/expiry context, and remove stale suppressions.                                                                   |
| build-test    | Runs npm install, typecheck, lint, build, and tests                 | Fix regressions in the owning workspace before merging.                                                                                                       |

Baselines are review records, not blanket suppressions. Do not add credentials or suppressions without a verified finding and rationale.
