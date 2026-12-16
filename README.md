# DCP – Digital Complaint & Escalation Platform

## One-Command Startup (Docker Compose)

Start PostgreSQL 17, Redis 7, automatic schema initialization + sample seed, Express 5 API, BullMQ background worker, and React/Nginx frontend:

```bash
docker compose up --build
```

Once running:
- **Web App:** `http://localhost:5173`
- **Swagger / OpenAPI Docs:** `http://localhost:5173/api-docs` (or `http://localhost:5000/api-docs`)
- **Health Check:** `http://localhost:5173/api/v1/health`

### Default Seeded Accounts (when database starts empty)

| Role | Credentials |
|---|---|
| **Student** | `student@dcp.local` / `StudentPass123!` |
| **Worker (Electrician)** | `electrician@dcp.local` / `WorkerPass123!` |
| **Worker (Technician)** | `technician@dcp.local` / `WorkerPass123!` |
| **Admin** | Secret code: `DCP-Admin-Dev-2026!` |

> Override credentials, SMTP settings, or R2 object storage via environment variables or a root `.env` file (see `.env.example`). Set `SEED_ON_EMPTY=false` to skip demo accounts on initialization.
