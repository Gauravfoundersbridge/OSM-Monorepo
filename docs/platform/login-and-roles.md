# Login and roles — design note

Task: **G-P5** · Owner: `auth-service` · Status: draft for review · Implementation: backlog **B-14**

## Goals

One login for every module in platform-web; each user sees only their organisation's data and only the modules and actions their role allows. Services keep verifying tokens through auth-service, as they do today.

## Model

| Record           | Fields                                                                                                                                 |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| **Organisation** | `id`, `name`, `gstin`, `status` (`active`, `suspended`), `created_at`                                                                  |
| **User**         | `id`, `email` (unique), `phone`, `name`, `password_hash` (argon2id), `status` (`invited`, `active`, `disabled`), `last_login_at`       |
| **Membership**   | `user_id`, `organisation_id`, `role_id` — a user can belong to several organisations                                                   |
| **Role**         | `id`, `organisation_id` (null for built-in roles), `name`, `permissions[]`                                                             |
| **Session**      | `id`, `user_id`, `refresh_token_hash`, `user_agent`, `ip`, `expires_at`, `revoked_at`                                                  |
| **API key**      | `id`, `organisation_id`, `name`, `key_hash`, `permissions[]`, `last_used_at`, `revoked_at` — for seller systems calling `POST /orders` |

All tables live in auth-service's database; other services only see token claims.

## Permissions

Format `<module>:<resource>:<action>`, e.g. `orders:order:create`, `orders:ndr:act`, `warehouse:inventory:read`, `accounting:invoice:approve`, `admin:user:manage`. A wildcard `<module>:*` grants the whole module.

## Built-in roles

| Role                | Orders | Warehouse     | Accounting | Reconciliation | Analytics | Admin                 |
| ------------------- | ------ | ------------- | ---------- | -------------- | --------- | --------------------- |
| **Owner**           | full   | full          | full       | full           | full      | full (users, billing) |
| **Admin**           | full   | full          | full       | full           | full      | users and roles       |
| **Operations**      | full   | full          | —          | —              | read      | —                     |
| **Warehouse staff** | read   | pick/pack/GRN | —          | —              | —         | —                     |
| **Finance**         | read   | read          | full       | full           | read      | —                     |
| **Viewer**          | read   | read          | read       | read           | read      | —                     |

Organisations can create custom roles from the same permission list.

## Tokens

| Token         | Format / lifetime                                   | Where kept                                                              |
| ------------- | --------------------------------------------------- | ----------------------------------------------------------------------- |
| Access token  | JWT, RS256, **15 minutes**                          | Memory in the web app; `Authorization: Bearer`                          |
| Refresh token | Opaque random, **7 days**, rotated on every use     | `HttpOnly`, `Secure`, `SameSite=Strict` cookie; only its hash is stored |
| API key       | Opaque, prefix `osm_live_`, no expiry until revoked | Seller's system; only its hash is stored                                |

Access token claims: `sub` (user id), `org` (active organisation id), `role`, `perms[]`, `iat`, `exp`, `jti`.

- auth-service signs with a private key from a runtime secret; it publishes the public key at `GET /.well-known/jwks.json`.
- Services verify the signature locally using the cached JWKS (no network call per request), then check `perms` in a shared `@RequirePermission()` guard. The existing `/verify` endpoint stays for API keys.
- Reusing an already-rotated refresh token revokes the whole session (theft detection).
- Switching organisation issues a new access token with the new `org` claim.

## Login flows

1. **Email + password** → access + refresh token. Lock the account for 15 minutes after 5 failed attempts.
2. **Invite** → owner/admin invites by email; the user sets a password from a one-time link (valid 48 hours).
3. **Password reset** → one-time emailed link, 30 minutes; all sessions revoked after reset.
4. **OTP by phone** (optional, later) through notification-service.
5. **Logout** → revoke the session and clear the cookie.

## Data isolation

Every business table carries `organisation_id` (see Order Management Part 1). Services take it **only from the token**, never from the request body, and every query filters on it.

## Audit

Logins, failed logins, role changes, API-key creation/revocation and permission denials are sent to log-tracer.

## Open questions

1. Is single sign-on (Google Workspace) needed for the client's team?
2. Should two-factor authentication be mandatory for Owner/Admin roles?
3. Do warehouse staff need a PIN login on shared devices (mobile app)?
