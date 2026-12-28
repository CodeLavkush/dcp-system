# DCP Backend (Express 5 + Prisma 7 + BullMQ + Swagger)

## Quick Start

1. Configure environment variables (including `ADMIN_SECRET_CODE`, database/Redis credentials, `SUPABASE_URL`/`SUPABASE_SERVICE_ROLE_KEY`/`SUPABASE_STORAGE_BUCKET` for Supabase Storage, and `EMAIL_PROVIDER=json` for local dev or `EMAIL_PROVIDER=mailjet` as the sole production email provider with `MAILJET_API_KEY`/`MAILJET_SECRET_KEY`/`EMAIL_FROM`—see root `README.md` for Mailjet DNS/SPF/DKIM/DMARC and live inbox verification steps):
   ```bash
   cp .env.sample .env
   ```
2. Start PostgreSQL 17 and Redis (or run `docker compose up -d postgres redis` from the repository root).
3. Apply Prisma migrations and generate Prisma Client:
   ```bash
   pnpm db:deploy
   pnpm db:generate
   ```
4. Optionally run initial dev seed (`pnpm seed`) or set `SEED_ON_EMPTY=true` for Docker `db-init`. Admin authentication is controlled via `ADMIN_SECRET_CODE` in `backend/.env`.
5. Start the API server and/or standalone BullMQ worker:
   ```bash
   pnpm dev
   # Optional standalone worker (when RUN_WORKERS_IN_PROCESS=false):
   pnpm worker:dev
   ```

## Swagger / OpenAPI Documentation

- Interactive UI: `http://localhost:5000/api-docs`
- Raw OpenAPI 3.0.3 JSON: `http://localhost:5000/api-docs.json`

## Schema Policy & Limitations

The existing six tables and enums in [`prisma/schema.prisma`](./prisma/schema.prisma) are preserved unchanged. See [`docs/SCHEMA_LIMITATIONS.md`](./docs/SCHEMA_LIMITATIONS.md) for all schema constraints and how the backend handles them.

## Running Tests

```bash
pnpm test
```
