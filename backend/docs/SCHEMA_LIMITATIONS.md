# Existing Database Schema Limitations & Architectural Mitigations

Per PRD v4.0 policy, the six existing PostgreSQL tables and enums in [`backend/prisma/schema.prisma`](../prisma/schema.prisma) (`Admin`, `Student`, `Room`, `Escalation_config`, `Worker`, `Issue`) are retained **unchanged**.

Below are the schema-imposed limitations discovered during backend implementation and how the application handles each without altering PostgreSQL tables, columns, or enums:

| Area | Schema Limitation | Backend Design Decision |
|---|---|---|
| **1. Complaint Images** | `Issue` table has no `image_url` or `image_key` column. | Images are uploaded via `POST /api/v1/uploads/issues` (to Cloudflare R2 or local fallback storage). Returned `objectKey` and `url` can be passed in `POST /api/v1/issues` or attached via `issueId`, and are persisted in `IssueMetadataStore` (Redis) keyed by `dcp:issue:{issueId}:meta`. |
| **2. Complaint History & Rejection Reason** | No `issue_history` table, `rejection_reason` column, or `created_at`/`updated_at` timestamps exist on `Issue`. | `IssueMetadataStore` maintains an append-only timeline (`dcp:issue:{issueId}:history`) and metadata hash capturing creation, worker acceptance, progress notes, worker rejection reasons, escalation events, and resolution/closure events. If Redis history is absent, `GET /issues/:issueId/history` synthesizes a baseline `CREATED` entry from PostgreSQL. |
| **3. Complaint Progress States** | `ISSUE_STATUS` enum only supports `REVIEW`, `RESOLVED`, and `REJECTED` (no `ACCEPTED` or `IN_PROGRESS` values). | PostgreSQL `Issue.status` stays `REVIEW` throughout active processing and after worker rejection (so complaints remain open). Application-level progress states (`ASSIGNED_TO_WORKER`, `ACCEPTED`, `IN_PROGRESS`, `ON_HOLD`, `ROUTED_TO_ADMIN`) are tracked in `workflowState` inside `IssueMetadataStore`. |
| **4. Escalation Tracking & Deduplication** | `Issue` has no `escalated_middle_at` or `escalated_top_at` columns. | BullMQ uses deterministic job IDs (`escalate-{issueId}-middle`, `escalate-{issueId}-top`) plus atomic Redis `SET ... NX` locks (`dcp:issue:{issueId}:escalated:{level}`) to prevent duplicate escalation emails. Before sending, the worker always queries live PostgreSQL `Issue.status` so resolved/rejected complaints are never escalated even if Redis state lags. |
| **5. Admin Identity & Email Notifications** | `Admin` table has only `id` and `secret_code` (no `email`, `name`, or `username` column). | Admin login verifies `secretCode` against bcrypt-hashed `Admin.secret_code` (with optional `adminId` for O(1) lookup). Outbound Admin notifications (worker rejection or no-worker alerts) resolve recipients from `ADMIN_EMAIL_MAP` (per `adminId`) or fallback `ADMIN_EMAIL` environment variables. |
| **6. Room-to-Worker Array Foreign Keys** | `Room.worker_id` is a `uuid[]` array column; PostgreSQL cannot enforce foreign-key constraints on array elements. | Application code validates that every `workerId` exists and belongs to the room's `admin_id` on room creation, room updates, `PUT /admin/rooms/:roomId/workers`, and complaint submission. Deleting a worker atomically strips that UUID from all matching `Room.worker_id` arrays inside a Prisma `$transaction`. |

## Production Operations Note

Because `IssueMetadataStore` and BullMQ delayed jobs rely on Redis, production deployments should run Redis with persistent storage enabled (`appendonly yes` in `docker-compose.yml`).
