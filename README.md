# DCP – Digital Complaint & Escalation Platform

## Startup (Docker Compose)

### Local Development (exposes dev ports and enables demo seed accounts)

Neither `docker-compose.yml` nor `docker-compose.dev.yml` embeds default database passwords or JWT signing secrets. Configure local credentials via a gitignored `.env` file (or shell environment variables) before starting Compose:

```bash
cp .env.example .env
# Edit gitignored .env (or export in your shell):
#   1. POSTGRES_PASSWORD=<your local PostgreSQL password>
#      (If reusing an existing postgres_data volume, supply its previously initialized password;
#       special characters like @, #, /, ? are supported safely.)
#   2. JWT_SECRET=<random 32+ char string, e.g. output of `openssl rand -hex 32`>
docker compose -f docker-compose.yml -f docker-compose.dev.yml up --build
```

`docker-compose.dev.yml` overrides `NODE_ENV=development`, localhost URLs, loopback-only host ports (`5432`, `6379`, `5000`), and demo account seeding on empty databases.

Once running locally:
- **Web App:** `http://localhost:5173`
- **Swagger / OpenAPI Docs:** `http://127.0.0.1:5000/api-docs`
- **Health Check:** `http://localhost:5173/api/v1/health`

### Production Deployment (exposes only the web service; demo seeding disabled)

Base `docker-compose.yml` defaults `NODE_ENV=production` across `db-init`, `backend`, and `worker` and does not expose database/Redis/backend host ports, hardcoded DB passwords, JWT fallback secrets, or demo seed credentials.

```bash
cp .env.example .env
# Edit .env before starting:
#   1. NODE_ENV=production
#   2. JWT_SECRET=<strong random 32+ character secret>
#   3. POSTGRES_PASSWORD=<strong non-default password>
#   4. APP_URL=https://your-domain.example
#   5. FRONTEND_URL=https://your-domain.example
#   6. CORS_ORIGIN=https://your-domain.example
#   7. SEED_ON_EMPTY=false and ADMIN_SECRET_CODE=<min 8 char initial admin secret>
docker compose up -d --build
```

#### Production HTTPS & Cookie Notes
- **HTTPS Requirement:** Serve production behind HTTPS (`https://` required across `APP_URL`, `FRONTEND_URL`, and `CORS_ORIGIN`). Production startup fails closed on missing, non-HTTPS, or loopback URLs rather than falling back to plaintext HTTP or `localhost`.
- **`COOKIE_SECURE`:** Auto-detects `true` when `APP_URL` starts with `https://` (or accepts `true`/`false`/`1`/`0` case-insensitively). If TLS terminates before an internal HTTP URL, set `COOKIE_SECURE=true`.
- **`COOKIE_SAME_SITE`:** Defaults to `lax` (recommended when frontend and `/api` share the same site via Nginx proxy). Cross-origin deployments requiring `COOKIE_SAME_SITE=none` strictly require HTTPS and `COOKIE_SECURE=true`.
- **`TRUST_PROXY` & `NGINX_TRUSTED_PROXY_CIDRS`:** Standalone Express defaults `TRUST_PROXY=false` (ignores spoofed `X-Forwarded-For` headers), while Compose sets `TRUST_PROXY=1` for traffic behind the Nginx proxy (adjust to hop count `2` if an external TLS CDN/ALB sits in front; never use `"true"`). Nginx ignores incoming `X-Forwarded-Proto` and `X-Forwarded-For` headers by default unless the upstream proxy CIDR is listed in `NGINX_TRUSTED_PROXY_CIDRS`. API, auth, upload, and complaint-creation routes enforce Redis-backed rate limits (with isolated per-user buckets after authentication and IP buckets for unauthenticated requests).
- **Redis Authentication & Token Revocation:** Set `REDIS_PASSWORD` in `.env` to enable Redis `requirepass` (supported in both base and development Compose, without exposing Redis publicly in production). In `production`, JWT revocation checks fail closed (returning HTTP `503` if Redis is unavailable or errors during lookup/logout).
- **JWT Expiration:** Access tokens default to `JWT_EXPIRES_IN=24h` in `production` (configurable via `JWT_EXPIRES_IN`, and mirrored onto auth cookie `maxAge`) and `7d` in development.
- **Private Image Storage (R2 & Local):** Keep any Cloudflare R2 bucket completely private (do not expose public `r2.dev` URLs). Both R2 and local uploads store canonical backend-proxied `/api/v1/uploads/issues/:fileName` URLs, enforce `assertCanAccessUploadedImage()` prior to streaming via `GetObjectCommand`, enforce per-user unbound upload quotas (`MAX_UNBOUND_UPLOADS_PER_USER`), and expire abandoned unattached uploads (`UNBOUND_UPLOAD_TTL_SECONDS`).
- **PostgreSQL Passwords:** Special characters (`@`, `#`, `/`, `?`) in `POSTGRES_PASSWORD` are safely percent-encoded by the Compose configuration; if manually supplying `DATABASE_URL`, either pass valid percent-encoding or standard URL syntax.

### Default Seeded Accounts (only via `docker-compose.dev.yml` / explicit dev seed)

| Role | Credentials |
|---|---|
| **Student** | `student@dcp.local` / `StudentPass123!` |
| **Worker (Electrician)** | `electrician@dcp.local` / `WorkerPass123!` |
| **Worker (Technician)** | `technician@dcp.local` / `WorkerPass123!` |
| **Admin** | Secret code: `DCP-Admin-Dev-2026!` |

> In `production` (`NODE_ENV=production`), missing or placeholder `JWT_SECRET` values, default `POSTGRES_PASSWORD=postgres` credentials, omitted `APP_URL`/`FRONTEND_URL`/`CORS_ORIGIN`, wildcard `CORS_ORIGIN=*`, and accidental demo seeding (`SEED_ON_EMPTY=true` without `ALLOW_PRODUCTION_SEED=true`) are rejected at startup across `db-init`, `backend`, and `worker`.
