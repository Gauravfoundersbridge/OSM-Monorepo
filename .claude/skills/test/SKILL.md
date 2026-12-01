---
name: test
description: Auto-load for *.spec.ts and *.e2e-spec.ts tests across backend services.
---

# Test conventions

- Unit tests use adjacent `*.spec.ts`; Nest application health smoke tests live in each service's `test/app.e2e-spec.ts`.
- Keep each service test process independent. Do not require live Postgres or Redis for health-controller unit/e2e tests.
- Exercise HTTP boundaries with the typed service clients; forward request headers in integration cases.
- Assert the stable health payload and exception response shape rather than implementation details.
- Add focused cases for new behavior only; do not add domain fixtures/entities during Step 1.
