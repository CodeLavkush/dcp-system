# DCP Backend (Express 5 + Prisma 7 + BullMQ + Swagger)

## Quick Start

1. Configure environment variables:
   ```bash
   cp .env.example .env
   ```
2. Start PostgreSQL 17 and Redis (or run `docker compose up -d postgres redis` from the repository root).
3. Sync the unchanged Prisma schema and generate Prisma Client:
   ```bash
   pnpm db:push
   pnpm db:generate
   ```
4. Provision an Admin account (or run the dev seed):
   ```bash
   pnpm admin:provision -- --secret "YourStrongAdminSecret"
   # OR for sample dev data:
   pnpm seed
   ```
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
