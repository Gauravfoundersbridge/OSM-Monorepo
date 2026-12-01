---
name: schema
description: Auto-load when creating or changing database schemas, entities, or migrations in OMS services.
---

# Schema and migration conventions

- Step 1 contains no real business entities. Ask for approval before adding domain schema.
- PostgreSQL/TypeORM is the current connection skeleton for auth, order, and payment; keep `synchronize: false`.
- Schema changes must use explicit, reversible TypeORM migrations; never rely on automatic production synchronization.
- MongoDB integration is deferred. Do not add Mongoose schemas or connection settings until the datastore decision is revisited.
- Store connection configuration only through the service's typed `src/config/config.ts`; never embed credentials in source or manifests.
- Keep schemas owned by their service; do not create cross-service database relations.
