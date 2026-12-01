# Scaffold and next steps

## Step 1 scaffold

- [x] Root npm workspace, pinned Node/npm metadata, Turborepo, TypeScript, formatting and ignore rules
- [x] Shared JSON logger and shared types packages
- [x] Independent auth, order, inventory, catalog, payment, notification, cron, and log services
- [x] Service health endpoints, typed HTTP client skeletons, auth propagation, audit sink, Bull producer/consumer
- [x] PostgreSQL connection skeleton for auth/order/payment; MongoDB deferred
- [x] React/Vite admin and operations apps with login and health placeholders
- [x] Flutter source skeleton with Dio client and device run helper
- [x] Docker Compose PostgreSQL/Redis stack and app Dockerfiles
- [x] CI gates, generated deploy workflows, Kubernetes base/overlays, and cluster prerequisites
- [x] Runbooks, editor settings, issue templates, and agent/skill instructions

## Step 2 domain work

- [ ] Implement real authentication and JWT policy
- [ ] Define order domain and persistence
- [ ] Define inventory domain and persistence
- [ ] Define catalog domain and persistence
- [ ] Define payments integration
- [ ] Implement notifications delivery and retry policy
- [ ] Build mobile application screens
- [ ] Decide whether and where MongoDB connectivity is required
