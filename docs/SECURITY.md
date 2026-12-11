# Security

## Implemented

| Control | Implementation |
|---|---|
| Password storage | Argon2id (19 MiB, t=2), timing-equalised for unknown emails |
| Brute force | Lockout after 5 failures for 15 min; per-route rate limits (register 5/min, login 10/min, pairing 10/min, global 300/min per IP) |
| Sessions | 15-min HS256 access JWT in memory (never localStorage); refresh token in httpOnly, Secure (prod), SameSite=Strict cookie scoped to `/api/v1/auth`; rotation on every refresh; reuse of a rotated token revokes the whole session family; logout revokes the family; every request re-checks the session row |
| Authorization | Global guard enforces `@RequirePermissions` on the server. Membership and permissions resolved per request (15 s cache) |
| Tenant isolation | Every query filters by the caller's organization; cross-org IDs return 404; broadcast targets are re-resolved server-side and foreign IDs are rejected. Covered by `authorization.spec.ts` |
| Device credentials | 256-bit opaque tokens, stored as HMAC-SHA256 with a server pepper, shown once, revocable (immediate socket disconnect + REVOKE command) |
| Pairing | Single-use, 10-min codes stored hashed; a claim secret held only by the screen; **on-device approval** required before any credential exists |
| Command safety | Versioned schema, per-device addressing, expiry, duplicate detection on the device; no queued commands |
| Input validation | Zod on every body/query (shared schemas), 256 KB JSON limit, 16 KB realtime payload limit, socket event rate limiting |
| SQL injection | Prisma parameterised queries; the one raw query uses tagged template parameters |
| XSS | React escaping, no `dangerouslySetInnerHTML` except a static theme script; strict CSP on admin-web, player-web and API |
| SSRF | Metadata calls go only to fixed provider hosts (`www.youtube.com/oembed`, `www.googleapis.com`), with redirects disabled, 5 s timeout; user input is only an encoded query parameter |
| Provider allowlist | Only parsed, allowlisted providers are accepted; look-alike hosts are rejected (tested) |
| CSRF | Access token is a bearer header (not a cookie); the only cookie is SameSite=Strict and path-scoped |
| CSV injection | Export prefixes cells starting with `= + - @` |
| Headers | Helmet on the API; CSP, HSTS, nosniff, Referrer-Policy, Permissions-Policy on admin-web |
| Audit | Append-only `audit_logs` for auth, pairing, device and broadcast actions |
| Emergency stop | Organization-wide stop of all broadcasts and screens, gated by its own permission |
| Two-step sign-in | TOTP (RFC 6238, ±1 step). Secrets encrypted at rest with AES-256-GCM (key from `MFA_ENCRYPTION_KEY`, or derived from `TOKEN_PEPPER` via HKDF). Login returns a 5-minute, single-purpose MFA token instead of a session until the code is verified. 10 single-use recovery codes stored as peppered hashes. Disabling needs a valid code. |
| Sessions UI | Users see their signed-in sessions and can sign any of them out. Disabling a member revokes all their sessions immediately. |
| Invitations | Single-use link token (stored hashed, 7-day expiry), bound to the invited email and role; accepting with an existing account requires its password; accounts with MFA must sign in normally first. Last administrator cannot be demoted, disabled or removed. |
| API keys | `sgk_` keys, shown once, stored as HMAC; scoped (devices:read, broadcasts:read/manage/control, analytics:read); optional expiry; revocable; **deny-by-default**: accepted only on routes explicitly marked for integrations (screens, broadcasts, analytics), never on account, team, billing or key management routes. |
| Metrics | `/api/v1/metrics` returns 404 unless `METRICS_TOKEN` is set and presented as a bearer token. |
| Bulk actions | Device ids are re-scoped to the caller's organization (foreign ids are ignored and counted); each action checks its own permission. |
| Location privacy | Map coordinates are only those an administrator types in; nothing is derived from IP addresses or tracked. |

## Required in production (operator responsibilities)

* TLS everywhere (terminate at the load balancer; `wss://` for realtime). Set `NODE_ENV=production` so cookies are `Secure`.
* Secrets (`JWT_ACCESS_SECRET`, `TOKEN_PEPPER`, DB credentials) from a secrets manager, rotated periodically. Rotating `TOKEN_PEPPER` invalidates all device credentials and requires re-pairing.
* Encryption at rest for PostgreSQL and backups (KMS), private subnets for DB/Redis, WAF in front of the public entry point.
* Set `TRUST_PROXY` to the number of proxies so rate limits see real client IPs.
* Run `pnpm audit` and container scanning in CI (the CI job runs `pnpm audit`, currently as a non-blocking report).

## Not yet implemented

SSO (SAML/OIDC), email verification and password reset (need an email provider), security notifications for suspicious logins, enforced MFA per organization, credential expiry policies. See MILESTONES.md.
