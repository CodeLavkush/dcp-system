const issueIdParam = {
  name: 'issueId',
  in: 'path',
  required: true,
  schema: { type: 'string', format: 'uuid' },
  description: 'Complaint UUID',
};

export const workerPaths = {
  '/api/v1/worker/dashboard': {
    get: {
      tags: ['Worker'],
      summary: 'Get authenticated worker overview statistics, assigned rooms, and urgent complaints',
      security: [{ bearerAuth: [] }, { cookieAuth: [] }],
      responses: {
        200: { description: 'Worker dashboard summary' },
        403: { description: 'Requires WORKER role' },
      },
    },
  },
  '/api/v1/worker/issues': {
    get: {
      tags: ['Worker'],
      summary: 'List complaints assigned to the authenticated worker',
      security: [{ bearerAuth: [] }, { cookieAuth: [] }],
      parameters: [
        { name: 'status', in: 'query', schema: { $ref: '#/components/schemas/ISSUE_STATUS' } },
        { name: 'page', in: 'query', schema: { type: 'integer', default: 1 } },
        { name: 'limit', in: 'query', schema: { type: 'integer', default: 20 } },
      ],
      responses: {
        200: { description: 'Paginated list of assigned complaints' },
        403: { description: 'Requires WORKER role' },
      },
    },
  },
  '/api/v1/worker/issues/{issueId}': {
    get: {
      tags: ['Worker'],
      summary: 'Get assigned complaint details',
      security: [{ bearerAuth: [] }, { cookieAuth: [] }],
      parameters: [issueIdParam],
      responses: {
        200: { description: 'Complaint details with student, room, and history' },
        403: { description: 'Complaint is not assigned to this worker' },
        404: { description: 'Complaint not found' },
      },
    },
    delete: {
      tags: ['Worker'],
      summary: 'Soft delete an assigned RESOLVED or REJECTED complaint from the worker view',
      security: [{ bearerAuth: [] }, { cookieAuth: [] }],
      parameters: [issueIdParam],
      responses: {
        200: { description: 'Complaint removed from worker view' },
        400: { description: 'Only RESOLVED or REJECTED complaints can be removed' },
        403: { description: 'Complaint is not assigned to this worker' },
        404: { description: 'Complaint not found' },
      },
    },
  },
  '/api/v1/worker/issues/{issueId}/accept': {
    patch: {
      tags: ['Worker'],
      summary: 'Accept an assigned complaint',
      description:
        'Moves application workflowState to `ACCEPTED` while keeping PostgreSQL `Issue.status` as `REVIEW` (since `ISSUE_STATUS` enum only supports `REVIEW`, `RESOLVED`, `REJECTED`).',
      security: [{ bearerAuth: [] }, { cookieAuth: [] }],
      parameters: [issueIdParam],
      requestBody: {
        required: false,
        content: {
          'application/json': {
            schema: { $ref: '#/components/schemas/AcceptIssueRequest' },
          },
        },
      },
      responses: {
        200: { description: 'Complaint accepted' },
        400: { description: 'Complaint is already closed/resolved' },
        403: { description: 'Complaint is not assigned to this worker' },
        404: { description: 'Complaint not found' },
      },
    },
  },
  '/api/v1/worker/issues/{issueId}/reject': {
    patch: {
      tags: ['Worker'],
      summary: 'Reject assigned complaint with reason and route to Admin',
      description:
        'Records rejection reason, clears `worker_id` in PostgreSQL while keeping `status = REVIEW`, and queues an Admin notification email.',
      security: [{ bearerAuth: [] }, { cookieAuth: [] }],
      parameters: [issueIdParam],
      requestBody: {
        required: true,
        content: {
          'application/json': {
            schema: { $ref: '#/components/schemas/RejectIssueRequest' },
          },
        },
      },
      responses: {
        200: { description: 'Complaint rejected by worker and routed to Admin' },
        400: { description: 'Invalid reason or complaint already closed' },
        403: { description: 'Complaint is not assigned to this worker' },
        404: { description: 'Complaint not found' },
      },
    },
  },
  '/api/v1/worker/issues/{issueId}/status': {
    patch: {
      tags: ['Worker'],
      summary: 'Update assigned complaint progress',
      security: [{ bearerAuth: [] }, { cookieAuth: [] }],
      parameters: [issueIdParam],
      requestBody: {
        required: true,
        content: {
          'application/json': {
            schema: { $ref: '#/components/schemas/UpdateWorkerIssueStatusRequest' },
          },
        },
      },
      responses: {
        200: { description: 'Complaint progress updated' },
        400: { description: 'Invalid status update' },
        403: { description: 'Complaint is not assigned to this worker' },
        404: { description: 'Complaint not found' },
      },
    },
  },
  '/api/v1/worker/issues/{issueId}/resolve': {
    patch: {
      tags: ['Worker'],
      summary: 'Mark assigned complaint as resolved',
      description:
        'Sets PostgreSQL `Issue.status = RESOLVED` and cancels any pending escalation jobs.',
      security: [{ bearerAuth: [] }, { cookieAuth: [] }],
      parameters: [issueIdParam],
      requestBody: {
        required: false,
        content: {
          'application/json': {
            schema: { $ref: '#/components/schemas/ResolveIssueRequest' },
          },
        },
      },
      responses: {
        200: { description: 'Complaint marked as resolved' },
        400: { description: 'Complaint already resolved/rejected' },
        403: { description: 'Complaint is not assigned to this worker' },
        404: { description: 'Complaint not found' },
      },
    },
  },
};
