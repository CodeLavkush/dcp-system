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
> For production deployments, update `backend/.env` with `NODE_ENV=production`, a strong 32+ char `JWT_SECRET`, a strong non-placeholder `ADMIN_SECRET_CODE` (12–72 bytes), a strong `POSTGRES_PASSWORD`, `REDIS_PASSWORD`, HTTPS `APP_URL`/`FRONTEND_URL`/`CORS_ORIGIN`, `EMAIL_PROVIDER=mailjet` with verified `MAILJET_API_KEY`/`MAILJET_SECRET_KEY`/`EMAIL_FROM`, and `SEED_ON_EMPTY=false`.

### Image Storage Setup (Supabase Storage — Sole Provider)

Complaint photo uploads use a **private Supabase Storage bucket** (`dcp-issue-images`) proxied through the authenticated backend (`/api/v1/uploads/issues/:fileName`). Supabase Storage is the only supported image-storage provider.

> **Pending manual setup:** Create the Supabase project, private bucket, and credentials before performing image uploads or downloads. Never place `SUPABASE_SERVICE_ROLE_KEY` in `frontend/.env`, Vite variables, or Git.
> **Legacy R2 notice:** Previous Cloudflare R2 storage support has been removed. Historical R2 complaint images are no longer supported and return an unavailable (`410`) response, while their existing complaint records and issue history remain intact.

1. **Create a Supabase Project:** Sign in to [Supabase](https://supabase.com/dashboard), create a new project, and wait for provisioning to complete.
2. **Create a Private Bucket:** Open **Storage → Buckets → New bucket**:
   - **Name:** `dcp-issue-images`
   - **Public bucket:** **OFF / Disabled** (private bucket only; no public URLs)
   - **File size limit:** `5 MB` (matches `MAX_UPLOAD_SIZE_MB=5` / Nginx `6m`)
   - **Allowed MIME types:** `image/jpeg`, `image/png`, `image/webp`, `image/gif`
3. **Copy Credentials:** In **Project Settings**:
   - **API / Data API:** Copy the **Project URL** (`https://<project-ref>.supabase.co`) → `SUPABASE_URL`.
   - **API Keys:** Copy the server-side **`service_role` / Secret key** → `SUPABASE_SERVICE_ROLE_KEY` (keep strictly in `backend/.env`; both `backend` and `worker` containers read it via `env_file`).
4. **Configure `backend/.env`:**
   ```env
   SUPABASE_URL=https://YOUR_PROJECT_ID.supabase.co
   SUPABASE_SERVICE_ROLE_KEY=YOUR_SUPABASE_SECRET_KEY
   SUPABASE_STORAGE_BUCKET=dcp-issue-images
   ```
5. **Apply & Recreate Services:**
   ```bash
   docker compose up -d --force-recreate backend worker
   ```
6. **Verify Integration:**
   - Upload a complaint photo in the Student dashboard and confirm `POST /api/v1/uploads/issues` returns `"storageProvider": "supabase"` and an object appears under `issues/<uuid>.<ext>` in Supabase **Storage → `dcp-issue-images`**.
   - Open the complaint receipt (`ProtectedImage`) as Student, assigned Worker, and Admin to verify `/api/v1/uploads/issues/<fileName>` streams with HTTP `200` and `Cache-Control: private, no-store`.
7. **Supabase Free Plan Operational Notes:**
   - Free tier includes **1 GB storage**, **50 MB max single file**, **10 GB/month total egress** (5 GB uncached + 5 GB cached), and **pauses projects after 7 days of inactivity**.
   - Keep `frontend` image rendering routed through `ProtectedImage.jsx` and periodically monitor storage and egress usage in the Supabase Dashboard.

### Email Delivery Setup (Mailjet Send API v3.1 — Sole Production Provider)

Background notifications (`dcp-email-notifications` queue for assignments, unassigned routing, and worker rejections) and delayed escalations (`dcp-issue-escalations` queue) are dispatched asynchronously via Redis/BullMQ by the worker runtime (`src/workers/index.js` — executed in the dedicated `worker` container in Compose with `RUN_WORKERS_IN_PROCESS=false`, or optionally in-process locally when `RUN_WORKERS_IN_PROCESS=true`). Development/testing uses **`EMAIL_PROVIDER=json`** (no network calls), and production exclusively uses **Mailjet Send API v3.1** (`EMAIL_PROVIDER=mailjet`). Keep `MAILJET_API_KEY` and `MAILJET_SECRET_KEY` strictly in `backend/.env`—never expose them in `frontend/.env`, Vite variables, or Git.

> **Pending live verification:** Live Mailjet email delivery still requires configuring real Mailjet API credentials, completing domain DNS verification (`SPF`, `DKIM`, `DMARC`), and verifying live inbox delivery before production cutover.

1. **Verify Sending Domain in Mailjet:** Mailjet does not permit `@gmail.com`, `@yahoo.com`, or `.local` sender addresses. In the Mailjet dashboard, verify your custom domain and publish the required DNS records:
   - **Domain Ownership:** Mailjet verification `TXT` record.
   - **SPF:** Include `include:spf.mailjet.com` in your domain's `SPF` TXT record.
   - **DKIM:** Add Mailjet's `mailjet._domainkey` TXT record for your domain.
   - **DMARC:** Publish a `_dmarc` TXT policy (e.g., `v=DMARC1; p=none;` initially, tightening after verification).
2. **Configure `backend/.env` (Production):**
   ```env
   EMAIL_PROVIDER=mailjet
   MAILJET_API_KEY=your-mailjet-api-key
   MAILJET_SECRET_KEY=your-mailjet-secret-key
   EMAIL_FROM=no-reply@complaints.yourdomain.edu
   EMAIL_FROM_NAME="DCP Portal"
   EMAIL_REPLY_TO=""
   MAILJET_TIMEOUT_MS=10000
   ```
3. **Deploy & Live Verify:**
   ```bash
   docker compose up -d --build backend worker
   ```
   Confirm `dcp-backend` and `dcp-worker` start cleanly, trigger live notification/escalation flows, and confirm Mailjet `200`/`Status: success`, actual inbox receipt, and passing `SPF`, `DKIM`, and `DMARC` headers.
4. **Rollback Procedure:**
   - **Release rollback:** Roll back by re-deploying the previous application release image/commit and matching runtime environment (`docker compose up -d --force-recreate backend worker`), rather than reintroducing unsupported email transport settings into the current release. No database schema or migration rollback is needed.
   - **Emergency traffic halt (staging/dev):** Switch `EMAIL_PROVIDER=json` in non-production environments to halt external Mailjet API calls while preserving worker queue consumption. Note that `NODE_ENV=production` intentionally refuses `EMAIL_PROVIDER=json` at startup to prevent silent notification loss.
