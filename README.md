# DCP – DTSS Complaint Portal

## One-Command Startup (Docker Compose)

Docker Compose uses a single `docker-compose.yml` at the repository root and reads environment variables from `backend/.env` and `frontend/.env` (samples are provided in `backend/.env.sample` and `frontend/.env.sample`).

1. Ensure `backend/.env` and `frontend/.env` exist (copy from `.env.sample` if needed), and set a strong `ADMIN_SECRET_CODE` in `backend/.env` (8–72 chars in development, 12–72 chars in production):
   ```bash
   cp backend/.env.sample backend/.env
   cp frontend/.env.sample frontend/.env
   ```
2. Start the full stack (PostgreSQL 17, Redis 7, schema init + seed, Express API, BullMQ worker, and React/Nginx frontend):
   ```bash
   docker compose up --build
   ```

Once running:
- **Web App:** `http://localhost:5173`
- **Swagger / OpenAPI Docs:** `http://localhost:5173/api-docs` (or `http://127.0.0.1:5000/api-docs`)
- **Health Check:** `http://localhost:5173/api/v1/health`

### Default Seeded Accounts (when `SEED_ON_EMPTY=true`)

| Role | Credentials |
|---|---|
| **Student** | `student@dcp.local` / `StudentPass123!` |
| **Worker (Electrician)** | `electrician@dcp.local` / `WorkerPass123!` |
| **Worker (Technician)** | `technician@dcp.local` / `WorkerPass123!` |
| **Admin** | Configured exclusively via `ADMIN_SECRET_CODE` in `backend/.env` |

> Changing `ADMIN_SECRET_CODE` in `backend/.env` and recreating the `backend` container (`docker compose up -d --force-recreate backend`) updates the active Admin secret immediately and invalidates all previously issued Admin sessions.
> For production deployments, update `backend/.env` with `NODE_ENV=production`, a strong 32+ char `JWT_SECRET`, a strong non-placeholder `ADMIN_SECRET_CODE` (12–72 bytes), a strong `POSTGRES_PASSWORD`, `REDIS_PASSWORD`, HTTPS `APP_URL`/`FRONTEND_URL`/`CORS_ORIGIN`, and `SEED_ON_EMPTY=false`.
