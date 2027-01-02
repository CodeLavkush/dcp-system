const uuidParam = (name, description) => ({
  name,
  in: 'path',
  required: true,
  schema: { type: 'string', format: 'uuid' },
  description,
});

export const studentPaths = {
  '/api/v1/work-types': {
    get: {
      tags: ['Student'],
      summary: 'Get available work types (including default "Others")',
      security: [{ bearerAuth: [] }, { cookieAuth: [] }],
      responses: {
        200: { description: 'List of available work types' },
        401: { description: 'Unauthorized' },
      },
    },
  },
  '/api/v1/rooms': {
    get: {
      tags: ['Student'],
      summary: 'Get available rooms',
      security: [{ bearerAuth: [] }, { cookieAuth: [] }],
      parameters: [
        { name: 'roomType', in: 'query', schema: { $ref: '#/components/schemas/ROOM_TYPES' } },
        { name: 'buildingType', in: 'query', schema: { $ref: '#/components/schemas/BUILDING_TYPE' } },
        { name: 'floorNo', in: 'query', schema: { type: 'integer' } },
        { name: 'roomNo', in: 'query', schema: { type: 'integer' } },
        { name: 'page', in: 'query', schema: { type: 'integer', default: 1 } },
        { name: 'limit', in: 'query', schema: { type: 'integer', default: 20 } },
      ],
      responses: {
        200: { description: 'Paginated rooms list' },
        401: { description: 'Unauthorized' },
      },
    },
  },
  '/api/v1/rooms/{roomId}/workers': {
    get: {
      tags: ['Student'],
      summary: 'Get workers assigned to a room',
      security: [{ bearerAuth: [] }, { cookieAuth: [] }],
      parameters: [uuidParam('roomId', 'Room UUID')],
      responses: {
        200: { description: 'Assigned workers for the selected room' },
        404: { description: 'Room not found' },
      },
    },
  },
  '/api/v1/issues': {
    post: {
      tags: ['Student'],
      summary: 'Submit a new complaint',
      description:
        'Validates room and worker association. Requires `workerId` when workers are available for the room; routes directly to Admin when none are available.',
      security: [{ bearerAuth: [] }, { cookieAuth: [] }],
      requestBody: {
        required: true,
        content: {
          'application/json': {
            schema: { $ref: '#/components/schemas/CreateIssueRequest' },
            example: {
              roomId: '11111111-1111-4111-8111-111111111111',
              workerId: '22222222-2222-4222-8222-222222222222',
              title: 'Projector not working',
              description: 'The classroom projector is not turning on.',
            },
          },
        },
      },
      responses: {
        201: {
          description: 'Complaint submitted successfully',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  success: { type: 'boolean', example: true },
                  message: { type: 'string', example: 'Complaint submitted successfully' },
                  data: { $ref: '#/components/schemas/Issue' },
                },
              },
            },
          },
        },
        400: { description: 'Validation or room/worker mismatch error' },
        401: { description: 'Unauthorized' },
        403: { description: 'Requires STUDENT role' },
        404: { description: 'Room not found' },
      },
    },
  },
  '/api/v1/issues/my/dashboard': {
    get: {
      tags: ['Student'],
      summary: 'Get authenticated student overview statistics and recent complaints',
      security: [{ bearerAuth: [] }, { cookieAuth: [] }],
      responses: {
        200: { description: 'Student dashboard summary' },
        403: { description: 'Requires STUDENT role' },
      },
    },
  },
  '/api/v1/issues/my': {
    get: {
      tags: ['Student'],
      summary: 'List complaints submitted by the current student',
      security: [{ bearerAuth: [] }, { cookieAuth: [] }],
      parameters: [
        { name: 'status', in: 'query', schema: { $ref: '#/components/schemas/ISSUE_STATUS' } },
        { name: 'page', in: 'query', schema: { type: 'integer', default: 1 } },
        { name: 'limit', in: 'query', schema: { type: 'integer', default: 20 } },
      ],
      responses: {
        200: { description: 'Paginated list of student complaints' },
      },
    },
  },
  '/api/v1/issues/{issueId}': {
    get: {
      tags: ['Student'],
      summary: 'Get complaint details (owner student only)',
      security: [{ bearerAuth: [] }, { cookieAuth: [] }],
      parameters: [uuidParam('issueId', 'Complaint UUID')],
      responses: {
        200: { description: 'Complaint details with room, worker, metadata, and history' },
        403: { description: 'Complaint belongs to another student' },
        404: { description: 'Complaint not found' },
      },
    },
    delete: {
      tags: ['Student'],
      summary: 'Soft delete a RESOLVED or REJECTED complaint from the student view',
      security: [{ bearerAuth: [] }, { cookieAuth: [] }],
      parameters: [uuidParam('issueId', 'Complaint UUID')],
      responses: {
        200: { description: 'Complaint removed from student view' },
        400: { description: 'Only RESOLVED or REJECTED complaints can be removed' },
        403: { description: 'Complaint belongs to another student' },
        404: { description: 'Complaint not found' },
      },
    },
  },
  '/api/v1/issues/{issueId}/history': {
    get: {
      tags: ['Student'],
      summary: 'Get complaint timeline/history (owner student only)',
      security: [{ bearerAuth: [] }, { cookieAuth: [] }],
      parameters: [uuidParam('issueId', 'Complaint UUID')],
      responses: {
        200: {
          description: 'Complaint timeline events',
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
                      issueId: { type: 'string', format: 'uuid' },
                      status: { $ref: '#/components/schemas/ISSUE_STATUS' },
                      history: {
                        type: 'array',
                        items: { $ref: '#/components/schemas/IssueHistoryEvent' },
                      },
                    },
                  },
                },
              },
            },
          },
        },
        403: { description: 'Complaint belongs to another student' },
        404: { description: 'Complaint not found' },
      },
    },
  },
};
