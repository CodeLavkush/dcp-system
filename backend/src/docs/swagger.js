import env from '../config/env.js';
import { components } from './components.js';
import { adminPaths } from './paths/admin.js';
import { authPaths } from './paths/auth.js';
import { healthPaths } from './paths/health.js';
import { studentPaths } from './paths/student.js';
import { uploadPaths } from './paths/uploads.js';
import { workerPaths } from './paths/worker.js';

export function buildOpenApiSpec() {
  return {
    openapi: '3.0.3',
    info: {
      title: 'DCP – Digital Complaint & Escalation Platform API',
      version: '4.0.0',
      description: [
        'REST API for the **Digital Complaint & Escalation Platform (DCP)**.',
        '',
        '### Key Workflows',
        '- **Students** register/login, browse rooms and assigned workers, submit complaints (with optional image), and track complaint history.',
        '- **Workers** view assigned complaints, accept, reject with reason (re-routing to Admin while keeping status `REVIEW`), update progress, or resolve.',
        '- **Admins** manage workers, rooms, room-worker assignments, complaints, and sequential escalation configuration.',
        '- **Background Jobs (BullMQ + Redis)** send Gmail/SMTP notifications and trigger two-stage sequential escalations (`middleLevel` after `issueDuration`s, `topLevel` after another `issueDuration`s) while verifying live PostgreSQL `Issue.status` before sending.',
        '',
        '### Existing Schema Policy Notes',
        'PostgreSQL uses the 6 existing Prisma tables unchanged (`Admin`, `Student`, `Room`, `Escalation_config`, `Worker`, `Issue`).',
        'Extended complaint state (`workflowState`, complaint `history`, worker rejection reasons, image references, and escalation sent markers) is persisted in Redis metadata (`IssueMetadataStore`) while PostgreSQL remains the source of truth for complaint status (`REVIEW`, `RESOLVED`, `REJECTED`).',
      ].join('\n'),
    },
    servers: [
      {
        url: '/',
        description: 'Current origin',
      },
      {
        url: env.APP_URL,
        description: 'Configured application server',
      },
      {
        url: 'http://localhost:5000',
        description: 'Local backend server',
      },
    ],
    tags: [
      { name: 'Health', description: 'Service readiness and dependency checks' },
      { name: 'Auth', description: 'Role-based authentication for Student, Worker, and Admin' },
      { name: 'Student', description: 'Room selection, complaint submission, and tracking' },
      { name: 'Worker', description: 'Assigned complaint acceptance, rejection, progress, and resolution' },
      { name: 'Admin - Complaints & Dashboard', description: 'Admin complaint triage and dashboard metrics' },
      { name: 'Admin - Workers', description: 'Worker lifecycle management' },
      { name: 'Admin - Rooms', description: 'Room lifecycle and worker association management' },
      { name: 'Admin - Escalation Config', description: 'Authority email and escalation interval settings' },
      { name: 'Uploads', description: 'Complaint image upload to object storage / local storage' },
    ],
    components,
    paths: {
      ...healthPaths,
      ...authPaths,
      ...studentPaths,
      ...workerPaths,
      ...adminPaths,
      ...uploadPaths,
    },
  };
}

export default buildOpenApiSpec;
