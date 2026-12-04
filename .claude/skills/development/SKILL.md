---
name: development
description: Auto-load for TypeScript files under app/backend/*/src; follow the OMS NestJS service boundaries and runtime configuration rules.
---

# Backend development conventions

- Each folder under `app/backend/` is a separate NestJS process with `src/main.ts`, `src/app.module.ts`, config, health, clients, and service-local modules.
- Keep environment reads in that service's `src/config/config.ts`; inject the typed config through Nest `ConfigService`.
- Put inter-service HTTP calls in typed clients under `src/clients/`. Forward the `Authorization` and `x-request-id` headers.
- Keep authentication verification in the shared guard and return the standard exception shape: `statusCode`, `serverName`, `timestamp`, `path`, and `exceptionMessage`.
- Validate request DTOs with `class-validator`/`class-transformer` and the global `ValidationPipe`.
- Keep controllers thin. Put each business area in its own module folder `src/<area>/` inside the owning core service; build only what the signed-off module spec in `TASKS.md` covers.
- Use `src/health/` for the always-public `GET /health`; service tests live beside source as `*.spec.ts`, e2e tests under `test/`.
