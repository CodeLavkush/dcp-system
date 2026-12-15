# DCP – Digital Complaint & Escalation Platform
## Product Requirements Document (PRD)
**Version:** 4.0  
**Status:** Updated  
**Database:** Existing schema retained  
**Architecture:** REST API + Background Job Processing

---

# 1. Project Overview

DCP (Digital Complaint & Escalation Platform) is a web-based complaint management system designed for educational institutions.

Students can report maintenance issues related to classrooms, laboratories, staff rooms, and other institutional facilities. They can select an available worker associated with the selected room.

Workers receive email notifications and can accept or reject assigned complaints. If a worker rejects an issue, or no worker is available, the complaint is routed to the Admin.

The platform includes automatic email notifications and a sequential escalation mechanism. If an issue remains unresolved for the configured duration, escalation emails are sent to the configured authorities.

## 1.1 Main Objectives

- Provide a centralized complaint reporting system.
- Allow students to select workers based on room availability.
- Notify workers and administrators through Gmail.
- Track complaint progress.
- Automatically escalate unresolved complaints.
- Allow Admins to configure escalation email addresses and duration.

# 2. User Roles

## 2.1 Student

- Register and log in.
- View available rooms.
- Select a room.
- View workers assigned to that room.
- Select a worker.
- Submit a complaint with title, description, and optional image.
- View complaint status and progress.

## 2.2 Worker

- Log in to the worker dashboard.
- View assigned complaints.
- View complaint details and images.
- Accept an assigned complaint.
- Reject an assigned complaint with a reason.
- Update complaint progress.
- Mark a complaint as resolved.

## 2.3 Admin

- Manage workers.
- Manage rooms.
- Associate workers with rooms.
- View all complaints.
- Receive complaints routed from workers or directly assigned to Admin.
- Review and manage complaints.
- Resolve complaints.
- Configure escalation email addresses.
- Configure the common escalation duration.
- Monitor escalated complaints.

# 3. Functional Requirements

## 3.1 Authentication

The system supports separate authentication for Students, Workers, and Admins.

Requirements:
- Secure registration and login.
- Password hashing.
- Role-based authorization.
- Protected API routes.
- Logout and session/token management.

Admin registration should be controlled rather than publicly available.

## 3.2 Student Complaint Reporting

The complaint form contains:

| Field | Requirement |
|---|---|
| Title | Required |
| Description | Optional |
| Image | Optional |
| Room | Required |
| Worker | Required when workers are available |

Workflow:

1. Student opens the complaint form.
2. Student selects a room.
3. Frontend requests workers associated with that room.
4. Backend returns available worker details.
5. Student selects the appropriate worker.
6. Student submits the complaint.
7. Backend validates the room and worker association.
8. Complaint is saved and the worker receives a Gmail notification.

If no worker is available, the complaint is routed directly to the Admin associated with the room.

## 3.3 Worker Complaint Management

Workers can:

- View their assigned complaints.
- Accept complaints.
- Reject complaints with a reason.
- Update progress.
- Resolve complaints.

When a worker accepts a complaint, the complaint moves into active processing.

When a worker rejects a complaint:
1. The rejection reason is recorded.
2. The complaint is routed to the associated Admin.
3. The worker assignment is cleared according to the existing assignment workflow.
4. The Admin receives a Gmail notification.
5. The complaint remains open until resolved or otherwise closed by an authorized Admin.

A worker rejection does not mean the student's complaint itself is rejected.

## 3.4 Admin Complaint Management

The Admin can:

- View all complaints associated with their administration.
- Review complaint details and images.
- View worker rejection reasons.
- Handle complaints without an available worker.
- Handle worker-rejected complaints.
- Resolve complaints.
- Monitor escalation history and status.

## 3.5 Gmail Notifications

The system sends email notifications for:

| Event | Recipient |
|---|---|
| New worker assignment | Selected Worker |
| Worker rejects complaint | Associated Admin |
| No worker available | Associated Admin |
| Complaint escalated to middle-level authority | Middle-level email |
| Complaint escalated to top-level authority | Top-level email |

Email sending should be handled asynchronously through the background job system.

## 3.6 Sequential Escalation System

DCP uses **one common escalation duration for both escalation levels**.

The Admin configures:
- Middle-level authority Gmail address.
- Top-level authority Gmail address.
- One common escalation duration.

The existing `Escalation_config` table stores these settings through its existing fields:
- `middle_level`
- `top_level`
- `issue_duration`

### Escalation workflow

**Normal worker assignment:**

1. Student reports an issue and selects a worker.
2. Worker receives an email notification.
3. If the issue remains unresolved after the configured duration, the system sends an escalation email to the middle-level authority.
4. If the issue is still unresolved after another interval of the same duration, the system sends an email to the top-level authority.

**Worker rejection or no worker available:**

1. The issue is routed to the Admin immediately.
2. The Admin receives an email notification.
3. If the Admin does not resolve the issue within the configured duration, the middle-level authority receives an escalation email.
4. If the issue remains unresolved after another interval of the same duration, the top-level authority receives an escalation email.

### Example

If the Admin configures the duration as 24 hours:

| Event | Action |
|---|---|
| Complaint assigned | Worker receives notification |
| First 24 hours elapsed | Middle-level authority receives email if unresolved |
| Another 24 hours elapsed | Top-level authority receives email if unresolved |
| Complaint resolved | All pending escalation jobs stop |

The same duration is reused for both escalation stages. It is not necessary to configure separate durations.

### Escalation rules

- Escalation is based on whether the complaint remains unresolved.
- A resolved complaint must never be escalated.
- The system must check the latest complaint status before sending an escalation email.
- Each escalation level must be sent only once per complaint.
- If the complaint is resolved between escalation stages, the next escalation must be cancelled.
- A worker rejection immediately notifies the Admin; it does not count as a complaint resolution.
- BullMQ and Redis manage delayed jobs, while PostgreSQL remains the source of truth.

# 4. Technology Stack

## 4.1 Frontend

| Technology | Purpose |
|---|---|
| React.js | User interface |
| JavaScript | Frontend programming |
| CSS | Styling and responsive layouts |
| Axios | HTTP requests to backend APIs |

The frontend provides separate dashboards for Students, Workers, and Admins.

## 4.2 Backend

| Technology | Purpose |
|---|---|
| Node.js | Backend runtime |
| Express.js 5 | REST API framework |
| JavaScript / TypeScript | Backend development |
| Prisma ORM | Database access and queries |
| PostgreSQL 17 | Relational database |
| JWT / secure session mechanism | Authentication and authorization |

The backend handles authentication, complaint creation, worker assignment, status management, Admin operations, and escalation configuration.

## 4.3 Background Processing

| Technology | Purpose |
|---|---|
| Redis | Job queue storage and delayed-job scheduling |
| BullMQ | Background jobs and escalation timers |

BullMQ handles:
- Gmail notification jobs.
- Delayed escalation jobs.
- Cancellation of pending escalation jobs when a complaint is resolved.

The backend must validate complaint status again before processing every escalation job.

## 4.4 File Storage

| Technology | Purpose |
|---|---|
| Cloudflare R2 or compatible object storage | Complaint image storage |
| Multer | Image upload handling |

Images should be stored in object storage rather than directly inside PostgreSQL.

**Existing schema limitation:** The supplied `Issue` table has no image URL or object-key column. The application must not assume that an image reference can be permanently stored in that table. The storage-reference approach must be decided before implementing persistent complaint-image retrieval.

## 4.5 Email Service

| Technology | Purpose |
|---|---|
| Gmail SMTP / Nodemailer | Sending email notifications |

Email credentials must be stored securely in environment variables. Email delivery should be performed through background jobs rather than blocking complaint API requests.

## 4.6 Development and API Documentation

| Technology | Purpose |
|---|---|
| Docker Compose | Local service orchestration |
| Swagger / OpenAPI | API documentation |
| Git / GitHub | Version control |

# 5. REST API Endpoints

Base URL:

`/api/v1`

All protected endpoints require authentication. Authorization must be checked according to the user's role and ownership of the requested resource.

## 5.1 Authentication APIs

| Method | Endpoint | Description | Access |
|---|---|---|---|
| POST | `/auth/student/register` | Register a student | Public |
| POST | `/auth/student/login` | Student login | Public |
| POST | `/auth/worker/login` | Worker login | Public |
| POST | `/auth/admin/login` | Admin login | Public |
| POST | `/auth/logout` | Logout | Authenticated |
| GET | `/auth/me` | Get current user details | Authenticated |

Admin accounts should be provisioned through an authorized process.

## 5.2 Student APIs

| Method | Endpoint | Description |
|---|---|---|
| GET | `/rooms` | Get available rooms |
| GET | `/rooms/:roomId/workers` | Get workers associated with a room |
| POST | `/issues` | Submit a complaint |
| GET | `/issues/my` | Get student's complaints |
| GET | `/issues/:issueId` | Get complaint details |
| GET | `/issues/:issueId/history` | Get complaint history |

### Submit complaint

`POST /api/v1/issues`

Example request:

```json
{
  "roomId": "room-uuid",
  "workerId": "worker-uuid",
  "title": "Projector not working",
  "description": "The classroom projector is not turning on."
}
```

The `workerId` may be omitted only when no worker is available and the backend routes the complaint to the room's Admin.

Example response:

```json
{
  "success": true,
  "message": "Complaint submitted successfully",
  "data": {
    "issueId": "issue-uuid",
    "status": "REVIEW"
  }
}
```

The server must validate that the selected worker belongs to the selected room.

## 5.3 Worker APIs

| Method | Endpoint | Description |
|---|---|---|
| GET | `/worker/issues` | Get assigned complaints |
| GET | `/worker/issues/:issueId` | Get complaint details |
| PATCH | `/worker/issues/:issueId/accept` | Accept complaint |
| PATCH | `/worker/issues/:issueId/reject` | Reject complaint |
| PATCH | `/worker/issues/:issueId/status` | Update complaint status |
| PATCH | `/worker/issues/:issueId/resolve` | Mark complaint as resolved |

### Reject complaint

`PATCH /api/v1/worker/issues/:issueId/reject`

Example request:

```json
{
  "reason": "This issue requires an electrician."
}
```

Expected backend actions:
1. Validate the assigned worker.
2. Record the rejection reason.
3. Route the complaint to the associated Admin.
4. Notify the Admin through a background email job.

## 5.4 Admin APIs

| Method | Endpoint | Description |
|---|---|---|
| GET | `/admin/dashboard` | Admin dashboard data |
| GET | `/admin/issues` | Get all Admin complaints |
| GET | `/admin/issues/:issueId` | Get complaint details |
| PATCH | `/admin/issues/:issueId/resolve` | Resolve complaint |
| PATCH | `/admin/issues/:issueId/reject` | Reject/close complaint when authorized |
| GET | `/admin/workers` | Get workers |
| POST | `/admin/workers` | Add worker |
| PATCH | `/admin/workers/:workerId` | Update worker |
| DELETE | `/admin/workers/:workerId` | Remove worker |
| GET | `/admin/rooms` | Get rooms |
| POST | `/admin/rooms` | Create room |
| PATCH | `/admin/rooms/:roomId` | Update room |
| DELETE | `/admin/rooms/:roomId` | Delete room |
| PUT | `/admin/rooms/:roomId/workers` | Manage room-worker associations |

## 5.5 Escalation Configuration APIs

| Method | Endpoint | Description |
|---|---|---|
| GET | `/admin/escalation-config` | Get escalation configuration |
| PUT | `/admin/escalation-config` | Update escalation configuration |

### Update escalation configuration

`PUT /api/v1/admin/escalation-config`

Example request:

```json
{
  "middleLevel": "hod@example.com",
  "topLevel": "principal@example.com",
  "issueDuration": 86400
}
```

Here, `86400` represents 24 hours in seconds.

The API updates the existing `Escalation_config` record. It must not introduce new database columns or tables.

## 5.6 Image Upload API

| Method | Endpoint | Description |
|---|---|---|
| POST | `/uploads/issues` | Upload complaint image |

The API accepts multipart/form-data and stores the image in object storage.

The image-reference persistence limitation described in Section 4.4 must be resolved before this endpoint is integrated with permanent complaint retrieval.

# 6. Database Requirements

**Important: The existing database schema must remain unchanged.**

The current database contains the following six tables:

1. `Admin`
2. `Student`
3. `Room`
4. `Escalation_config`
5. `Worker`
6. `Issue`

The existing enums are:

- `BUILDING_TYPE`
- `COURSE`
- `DEPARTMENTS`
- `ISSUE_STATUS`
- `ROLE`
- `ROOM_TYPES`

The existing `Escalation_config` table already contains the fields needed for the agreed escalation configuration:

- `top_level`
- `middle_level`
- `issue_duration`

The same `issue_duration` value is used for both escalation stages.

No new table, column, or enum is included in this PRD.

# 7. Backend Business Logic

## 7.1 Complaint Creation

1. Validate the student's authentication.
2. Validate room existence.
3. Check the workers associated with the room.
4. Validate the selected worker if one is provided.
5. Create the complaint.
6. If a worker is selected, send a worker notification.
7. If no worker is available, route the complaint to the Admin and notify the Admin.

## 7.2 Worker Rejection

1. Verify that the worker is assigned to the complaint.
2. Validate the rejection reason.
3. Update the complaint routing.
4. Notify the associated Admin.
5. Preserve the rejection reason in the application's complaint history mechanism.

The existing schema does not contain a dedicated assignment-history table. Do not assume a new history table exists.

## 7.3 Escalation Job Processing

When an issue enters an unresolved assignment state, the backend schedules the escalation process using BullMQ.

The same configured duration is used at both stages:

- First delayed job: after `issue_duration`, notify middle-level authority if unresolved.
- Second delayed job: after another `issue_duration`, notify top-level authority if unresolved.

Before sending each email:
1. Fetch the latest complaint state from PostgreSQL.
2. Verify that the complaint is still unresolved.
3. Verify that the escalation stage has not already been processed.
4. Send the notification.
5. Record the escalation event using the existing application's persistence/logging approach.

When a complaint is resolved:
- Cancel pending delayed jobs where possible.
- Ensure any job already picked up by a worker performs a final database status check.
- Do not send further escalation emails.

Redis is not the source of truth for complaint resolution.

# 8. Non-Functional Requirements

- Secure authentication and role-based authorization.
- Passwords must be hashed.
- API inputs must be validated.
- Students must only access their own complaints.
- Workers must only access complaints assigned to them.
- Admins must only manage their authorized institutional data.
- Email credentials must not be exposed in frontend code.
- Background jobs must handle retries and failures.
- Escalation emails must not be duplicated.
- The application must support responsive desktop and mobile interfaces.
- Database operations involving complaint routing must be performed safely and consistently.

# 9. Acceptance Criteria

The project is considered functionally complete when:

1. Students can register and log in.
2. Students can select rooms and view associated workers.
3. Students can submit complaints.
4. Workers receive Gmail notifications.
5. Workers can accept and reject complaints.
6. Rejected complaints reach the Admin.
7. Complaints without available workers reach the Admin.
8. Admins can resolve complaints.
9. Admins can configure both authority Gmail addresses.
10. Admins can configure one common escalation duration.
11. The first escalation email is sent after the configured duration if the issue remains unresolved.
12. The second escalation email is sent after another interval of the same duration if the issue remains unresolved.
13. Resolved complaints do not receive further escalation emails.
14. The original database schema remains unchanged.

# 10. Recommended Development Sequence

| Phase | Work |
|---|---|
| 1 | Finalize and create the existing PostgreSQL database schema |
| 2 | Configure Prisma and database connectivity |
| 3 | Implement authentication and role-based authorization |
| 4 | Implement Admin, Worker, Room, and Student APIs |
| 5 | Implement student complaint submission |
| 6 | Implement worker acceptance and rejection |
| 7 | Implement Admin complaint management |
| 8 | Integrate image object storage |
| 9 | Integrate Gmail notifications |
| 10 | Configure Redis and BullMQ |
| 11 | Implement sequential escalation |
| 12 | Implement dashboards and frontend integration |
| 13 | Test complete workflows and deploy |

---

**Final architecture decision:** React frontend → Express backend → Prisma ORM → PostgreSQL. Redis and BullMQ handle background notifications and sequential escalation jobs. Object storage handles complaint images, and Gmail SMTP handles email delivery.

**Database policy:** Existing six tables and existing fields remain unchanged. Any implementation limitation caused by the current schema must be documented rather than silently solved by modifying the database.