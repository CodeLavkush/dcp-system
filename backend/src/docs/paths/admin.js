const pathUuid = (name, description) => ({
  name,
  in: 'path',
  required: true,
  schema: { type: 'string', format: 'uuid' },
  description,
});

export const adminPaths = {
  '/api/v1/admin/dashboard': {
    get: {
      tags: ['Admin - Complaints & Dashboard'],
      summary: 'Get Admin dashboard statistics and active escalations',
      security: [{ bearerAuth: [] }, { cookieAuth: [] }],
      responses: {
        200: { description: 'Dashboard metrics, escalation config, and escalated issues' },
      },
    },
  },
  '/api/v1/admin/issues': {
    get: {
      tags: ['Admin - Complaints & Dashboard'],
      summary: 'List all complaints under Admin institutional scope',
      security: [{ bearerAuth: [] }, { cookieAuth: [] }],
      parameters: [
        { name: 'status', in: 'query', schema: { $ref: '#/components/schemas/ISSUE_STATUS' } },
        { name: 'unassignedOnly', in: 'query', schema: { type: 'boolean' } },
        { name: 'escalatedOnly', in: 'query', schema: { type: 'boolean' } },
        { name: 'roomId', in: 'query', schema: { type: 'string', format: 'uuid' } },
        { name: 'workerId', in: 'query', schema: { type: 'string', format: 'uuid' } },
        { name: 'page', in: 'query', schema: { type: 'integer', default: 1 } },
        { name: 'limit', in: 'query', schema: { type: 'integer', default: 20 } },
      ],
      responses: {
        200: { description: 'Paginated complaints list' },
      },
    },
  },
  '/api/v1/admin/issues/{issueId}': {
    get: {
      tags: ['Admin - Complaints & Dashboard'],
      summary: 'Get complaint details and history (Admin scope)',
      security: [{ bearerAuth: [] }, { cookieAuth: [] }],
      parameters: [pathUuid('issueId', 'Complaint UUID')],
      responses: {
        200: { description: 'Complaint details with history and escalation metadata' },
        403: { description: 'Complaint belongs to another Admin' },
        404: { description: 'Complaint not found' },
      },
    },
    delete: {
      tags: ['Admin - Complaints & Dashboard'],
      summary: 'Soft delete a RESOLVED or REJECTED complaint from the admin view',
      security: [{ bearerAuth: [] }, { cookieAuth: [] }],
      parameters: [pathUuid('issueId', 'Complaint UUID')],
      responses: {
        200: { description: 'Complaint removed from admin view' },
        400: { description: 'Only RESOLVED or REJECTED complaints can be removed' },
        403: { description: 'Complaint belongs to another Admin' },
        404: { description: 'Complaint not found' },
      },
    },
  },
  '/api/v1/admin/issues/{issueId}/resolve': {
    patch: {
      tags: ['Admin - Complaints & Dashboard'],
      summary: 'Resolve complaint as Admin',
      description: 'Marks complaint `RESOLVED` in PostgreSQL and cancels pending escalation jobs.',
      security: [{ bearerAuth: [] }, { cookieAuth: [] }],
      parameters: [pathUuid('issueId', 'Complaint UUID')],
      requestBody: {
        required: false,
        content: {
          'application/json': {
            schema: { $ref: '#/components/schemas/ResolveIssueRequest' },
          },
        },
      },
      responses: {
        200: { description: 'Complaint resolved' },
        400: { description: 'Complaint already closed' },
        404: { description: 'Complaint not found' },
      },
    },
  },
  '/api/v1/admin/issues/{issueId}/reject': {
    patch: {
      tags: ['Admin - Complaints & Dashboard'],
      summary: 'Reject/close complaint as Admin',
      description: 'Marks complaint `REJECTED` in PostgreSQL and cancels pending escalation jobs.',
      security: [{ bearerAuth: [] }, { cookieAuth: [] }],
      parameters: [pathUuid('issueId', 'Complaint UUID')],
      requestBody: {
        required: true,
        content: {
          'application/json': {
            schema: { $ref: '#/components/schemas/AdminRejectIssueRequest' },
          },
        },
      },
      responses: {
        200: { description: 'Complaint rejected/closed' },
        400: { description: 'Invalid reason or complaint already closed' },
        404: { description: 'Complaint not found' },
      },
    },
  },

  // Work Types
  '/api/v1/admin/work-types': {
    get: {
      tags: ['Admin - Workers'],
      summary: 'List all configured work types (including default "Others")',
      security: [{ bearerAuth: [] }, { cookieAuth: [] }],
      responses: { 200: { description: 'List of work types' } },
    },
    post: {
      tags: ['Admin - Workers'],
      summary: 'Create a new work type',
      security: [{ bearerAuth: [] }, { cookieAuth: [] }],
      requestBody: {
        required: true,
        content: {
          'application/json': {
            schema: {
              type: 'object',
              required: ['name'],
              properties: {
                name: { type: 'string', example: 'Lift Fixing' },
              },
            },
          },
        },
      },
      responses: {
        201: { description: 'Work type created' },
        409: { description: 'Work type already exists' },
      },
    },
  },
  '/api/v1/admin/work-types/{workTypeId}': {
    delete: {
      tags: ['Admin - Workers'],
      summary: 'Delete a custom work type',
      security: [{ bearerAuth: [] }, { cookieAuth: [] }],
      parameters: [
        {
          name: 'workTypeId',
          in: 'path',
          required: true,
          schema: { type: 'string' },
          description: 'Work type ID',
        },
      ],
      responses: {
        200: { description: 'Work type deleted' },
        400: { description: 'Cannot delete default "Others" work type' },
        404: { description: 'Work type not found' },
      },
    },
  },

  // Workers
  '/api/v1/admin/workers': {
    get: {
      tags: ['Admin - Workers'],
      summary: 'List workers managed by Admin',
      security: [{ bearerAuth: [] }, { cookieAuth: [] }],
      responses: { 200: { description: 'List of workers and assigned rooms' } },
    },
    post: {
      tags: ['Admin - Workers'],
      summary: 'Create a new worker account',
      security: [{ bearerAuth: [] }, { cookieAuth: [] }],
      requestBody: {
        required: true,
        content: {
          'application/json': {
            schema: { $ref: '#/components/schemas/CreateWorkerRequest' },
          },
        },
      },
      responses: {
        201: { description: 'Worker created' },
        409: { description: 'Worker email already exists' },
      },
    },
  },
  '/api/v1/admin/workers/{workerId}': {
    patch: {
      tags: ['Admin - Workers'],
      summary: 'Update worker details',
      security: [{ bearerAuth: [] }, { cookieAuth: [] }],
      parameters: [pathUuid('workerId', 'Worker UUID')],
      requestBody: {
        required: true,
        content: {
          'application/json': {
            schema: { $ref: '#/components/schemas/UpdateWorkerRequest' },
          },
        },
      },
      responses: {
        200: { description: 'Worker updated' },
        404: { description: 'Worker not found' },
        409: { description: 'Email conflict' },
      },
    },
    delete: {
      tags: ['Admin - Workers'],
      summary: 'Remove worker and clean up room worker arrays',
      security: [{ bearerAuth: [] }, { cookieAuth: [] }],
      parameters: [pathUuid('workerId', 'Worker UUID')],
      responses: {
        200: { description: 'Worker removed and room associations cleaned up' },
        404: { description: 'Worker not found' },
      },
    },
  },

  // Rooms
  '/api/v1/admin/rooms': {
    get: {
      tags: ['Admin - Rooms'],
      summary: 'List rooms managed by Admin',
      security: [{ bearerAuth: [] }, { cookieAuth: [] }],
      responses: { 200: { description: 'List of rooms with resolved workers' } },
    },
    post: {
      tags: ['Admin - Rooms'],
      summary: 'Create a room',
      security: [{ bearerAuth: [] }, { cookieAuth: [] }],
      requestBody: {
        required: true,
        content: {
          'application/json': {
            schema: { $ref: '#/components/schemas/CreateRoomRequest' },
          },
        },
      },
      responses: {
        201: { description: 'Room created' },
        400: { description: 'Validation error or unauthorized workerIds' },
      },
    },
  },
  '/api/v1/admin/rooms/{roomId}': {
    patch: {
      tags: ['Admin - Rooms'],
      summary: 'Update room details',
      security: [{ bearerAuth: [] }, { cookieAuth: [] }],
      parameters: [pathUuid('roomId', 'Room UUID')],
      requestBody: {
        required: true,
        content: {
          'application/json': {
            schema: { $ref: '#/components/schemas/UpdateRoomRequest' },
          },
        },
      },
      responses: {
        200: { description: 'Room updated' },
        404: { description: 'Room not found' },
      },
    },
    delete: {
      tags: ['Admin - Rooms'],
      summary: 'Delete a room (if it has no existing complaints)',
      security: [{ bearerAuth: [] }, { cookieAuth: [] }],
      parameters: [pathUuid('roomId', 'Room UUID')],
      responses: {
        200: { description: 'Room deleted' },
        404: { description: 'Room not found' },
        409: { description: 'Room has existing complaints' },
      },
    },
  },
  '/api/v1/admin/rooms/{roomId}/workers': {
    put: {
      tags: ['Admin - Rooms'],
      summary: 'Manage room-worker associations',
      description: 'Validates all workerIds belong to the Admin and updates `Room.worker_id`.',
      security: [{ bearerAuth: [] }, { cookieAuth: [] }],
      parameters: [pathUuid('roomId', 'Room UUID')],
      requestBody: {
        required: true,
        content: {
          'application/json': {
            schema: { $ref: '#/components/schemas/UpdateRoomWorkersRequest' },
          },
        },
      },
      responses: {
        200: { description: 'Room workers updated' },
        400: { description: 'Invalid or unauthorized workerIds' },
        404: { description: 'Room not found' },
      },
    },
  },

  // Escalation Config
  '/api/v1/admin/escalation-config': {
    get: {
      tags: ['Admin - Escalation Config'],
      summary: 'Get escalation configuration',
      security: [{ bearerAuth: [] }, { cookieAuth: [] }],
      responses: {
        200: {
          description: 'Current escalation configuration (or null if not configured yet)',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  success: { type: 'boolean', example: true },
                  message: { type: 'string' },
                  data: {
                    type: 'object',
                    properties: {
                      config: { $ref: '#/components/schemas/EscalationConfig' },
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
    put: {
      tags: ['Admin - Escalation Config'],
      summary: 'Configure authority emails and common escalation duration',
      description:
        'Upserts the singleton `Escalation_config`. `issueDuration` (in seconds) is used for both middle-level and top-level escalation intervals.',
      security: [{ bearerAuth: [] }, { cookieAuth: [] }],
      requestBody: {
        required: true,
        content: {
          'application/json': {
            schema: { $ref: '#/components/schemas/UpdateEscalationConfigRequest' },
          },
        },
      },
      responses: {
        200: { description: 'Escalation configuration saved' },
        400: { description: 'Validation error' },
      },
    },
  },
};
