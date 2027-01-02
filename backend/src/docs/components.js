import {
  BUILDING_TYPES,
  COURSES,
  DEPARTMENTS,
  ISSUE_STATUSES,
  ROOM_TYPES,
  WORKFLOW_STATES,
  WORKER_ROLES,
  WORKER_UPDATABLE_STATES,
} from '../utils/constants.js';

export const components = {
  securitySchemes: {
    bearerAuth: {
      type: 'http',
      scheme: 'bearer',
      bearerFormat: 'JWT',
      description: 'JWT token returned by login or student registration.',
    },
    cookieAuth: {
      type: 'apiKey',
      in: 'cookie',
      name: 'dcp_token',
      description: 'HTTP-only session cookie set automatically on login/register.',
    },
  },
  schemas: {
    BUILDING_TYPE: { type: 'string', enum: [...BUILDING_TYPES] },
    COURSE: { type: 'string', enum: [...COURSES] },
    DEPARTMENTS: { type: 'string', enum: [...DEPARTMENTS] },
    ISSUE_STATUS: { type: 'string', enum: [...ISSUE_STATUSES] },
    ROLE: { type: 'string', enum: [...WORKER_ROLES] },
    ROOM_TYPES: { type: 'string', enum: [...ROOM_TYPES] },
    WORKFLOW_STATE: {
      type: 'string',
      enum: Object.values(WORKFLOW_STATES),
    },
    WORKER_UPDATABLE_STATE: {
      type: 'string',
      enum: [...WORKER_UPDATABLE_STATES],
    },

    ValidationErrorItem: {
      type: 'object',
      properties: {
        field: { type: 'string', example: 'email' },
        message: { type: 'string', example: 'Valid email is required' },
      },
    },
    ErrorResponse: {
      type: 'object',
      properties: {
        success: { type: 'boolean', example: false },
        message: { type: 'string', example: 'Validation failed' },
        errors: {
          type: 'array',
          items: { $ref: '#/components/schemas/ValidationErrorItem' },
        },
      },
    },
    PaginationMeta: {
      type: 'object',
      properties: {
        total: { type: 'integer', example: 25 },
        page: { type: 'integer', example: 1 },
        limit: { type: 'integer', example: 20 },
        totalPages: { type: 'integer', example: 2 },
        hasNextPage: { type: 'boolean', example: true },
        hasPrevPage: { type: 'boolean', example: false },
      },
    },

    StudentUser: {
      type: 'object',
      properties: {
        id: { type: 'string', format: 'uuid' },
        firstName: { type: 'string', example: 'Aarav' },
        lastName: { type: 'string', example: 'Sharma' },
        email: { type: 'string', format: 'email', example: 'aarav@college.edu' },
        rollNo: { type: 'integer', example: 104 },
        department: {
          allOf: [{ $ref: '#/components/schemas/DEPARTMENTS' }],
          nullable: true,
        },
        course: {
          allOf: [{ $ref: '#/components/schemas/COURSE' }],
          nullable: true,
        },
        role: { type: 'string', example: 'STUDENT' },
      },
    },
    WorkerUser: {
      type: 'object',
      properties: {
        id: { type: 'string', format: 'uuid' },
        firstName: { type: 'string', example: 'Ramesh' },
        lastName: { type: 'string', example: 'Kumar' },
        email: { type: 'string', format: 'email', example: 'ramesh@college.edu' },
        role: { type: 'string', nullable: true, example: 'ELECTRICIAN' },
        workTypes: {
          type: 'array',
          items: { type: 'string' },
          example: ['Lift Fixing', 'Projector Fixing'],
        },
      },
    },
    WorkType: {
      type: 'object',
      properties: {
        id: { type: 'string', example: 'others' },
        name: { type: 'string', example: 'Lift Fixing' },
        isDefault: { type: 'boolean', example: false },
        createdAt: { type: 'string', format: 'date-time', nullable: true },
      },
    },
    AdminUser: {
      type: 'object',
      properties: {
        id: { type: 'string', example: 'admin' },
        role: { type: 'string', example: 'ADMIN' },
      },
    },

    Room: {
      type: 'object',
      properties: {
        id: { type: 'string', format: 'uuid' },
        roomNo: { type: 'integer', nullable: true, example: 204 },
        roomType: { $ref: '#/components/schemas/ROOM_TYPES' },
        floorNo: { type: 'integer', example: 2 },
        buildingType: {
          allOf: [{ $ref: '#/components/schemas/BUILDING_TYPE' }],
          nullable: true,
        },
        workerIds: {
          type: 'array',
          items: { type: 'string', format: 'uuid' },
        },
        workerCount: { type: 'integer', example: 2 },
        hasAvailableWorkers: { type: 'boolean', example: true },
        workers: {
          type: 'array',
          items: { $ref: '#/components/schemas/WorkerUser' },
        },
      },
    },

    EscalationState: {
      type: 'object',
      properties: {
        middleSent: { type: 'boolean', example: false },
        middleSentAt: { type: 'string', format: 'date-time', nullable: true },
        topSent: { type: 'boolean', example: false },
        topSentAt: { type: 'string', format: 'date-time', nullable: true },
      },
    },

    ImageReference: {
      type: 'object',
      nullable: true,
      properties: {
        objectKey: { type: 'string', nullable: true, example: 'issues/550e8400.png' },
        url: {
          type: 'string',
          nullable: true,
          example: 'http://localhost:5000/api/v1/uploads/issues/550e8400.png',
        },
      },
    },

    Issue: {
      type: 'object',
      properties: {
        id: { type: 'string', format: 'uuid' },
        issueId: { type: 'string', format: 'uuid', description: 'Included on complaint submission' },
        roomId: { type: 'string', format: 'uuid' },
        workerId: { type: 'string', format: 'uuid', nullable: true },
        studentId: { type: 'string', format: 'uuid' },
        title: { type: 'string', example: 'Projector not working' },
        description: {
          type: 'string',
          nullable: true,
          example: 'The classroom projector is not turning on.',
        },
        status: { $ref: '#/components/schemas/ISSUE_STATUS' },
        workflowState: { $ref: '#/components/schemas/WORKFLOW_STATE' },
        workType: { type: 'string', nullable: true, example: 'Lift Fixing' },
        routedTo: { type: 'string', enum: ['WORKER', 'ADMIN'], example: 'WORKER' },
        image: { $ref: '#/components/schemas/ImageReference' },
        rejectionReason: { type: 'string', nullable: true },
        adminRejectionReason: { type: 'string', nullable: true },
        progressNote: { type: 'string', nullable: true },
        resolutionNote: { type: 'string', nullable: true },
        escalation: { $ref: '#/components/schemas/EscalationState' },
        room: { $ref: '#/components/schemas/Room' },
        worker: {
          allOf: [{ $ref: '#/components/schemas/WorkerUser' }],
          nullable: true,
        },
      },
    },

    IssueHistoryEvent: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        issueId: { type: 'string', format: 'uuid' },
        type: { type: 'string', example: 'WORKER_REJECTED' },
        actorRole: { type: 'string', example: 'WORKER' },
        actorId: { type: 'string', nullable: true },
        message: { type: 'string', example: 'Worker rejected assignment and routed complaint to Admin' },
        details: { type: 'object', additionalProperties: true },
        createdAt: { type: 'string', format: 'date-time', nullable: true },
      },
    },

    EscalationConfig: {
      type: 'object',
      nullable: true,
      properties: {
        id: { type: 'string', format: 'uuid' },
        middleLevel: { type: 'string', format: 'email', example: 'hod@example.com' },
        topLevel: { type: 'string', format: 'email', example: 'principal@example.com' },
        issueDuration: {
          type: 'integer',
          nullable: true,
          description: 'Common escalation duration in seconds reused for both stages',
          example: 86400,
        },
      },
    },

    // Request Schemas
    StudentRegisterRequest: {
      type: 'object',
      required: ['firstName', 'lastName', 'email', 'password'],
      properties: {
        firstName: { type: 'string', example: 'Aarav' },
        lastName: { type: 'string', example: 'Sharma' },
        email: { type: 'string', format: 'email', example: 'aarav@college.edu' },
        password: { type: 'string', format: 'password', minLength: 8, example: 'StrongPass123!' },
        rollNo: { type: 'integer', example: 104 },
        department: { $ref: '#/components/schemas/DEPARTMENTS' },
        course: { $ref: '#/components/schemas/COURSE' },
      },
    },
    EmailPasswordLoginRequest: {
      type: 'object',
      required: ['email', 'password'],
      properties: {
        email: { type: 'string', format: 'email', example: 'user@college.edu' },
        password: { type: 'string', format: 'password', example: 'StrongPass123!' },
      },
    },
    AdminLoginRequest: {
      type: 'object',
      required: ['secretCode'],
      properties: {
        secretCode: {
          type: 'string',
          format: 'password',
          example: 'ReplaceWithYourConfiguredSecret',
        },
      },
    },
    CreateIssueRequest: {
      type: 'object',
      required: ['roomId', 'title'],
      properties: {
        roomId: { type: 'string', format: 'uuid' },
        workerId: {
          type: 'string',
          format: 'uuid',
          nullable: true,
          description: 'Optional legacy worker UUID; when workType is provided, backend auto-assigns a matching worker.',
        },
        workType: {
          type: 'string',
          nullable: true,
          description: 'Work type name (e.g. "Lift Fixing") or "Others" to route directly to Admin.',
          example: 'Lift Fixing',
        },
        title: { type: 'string', example: 'Projector not working' },
        description: {
          type: 'string',
          nullable: true,
          example: 'The classroom projector is not turning on.',
        },
        imageUrl: { type: 'string', format: 'uri', nullable: true },
        imageKey: { type: 'string', nullable: true },
      },
    },
    AcceptIssueRequest: {
      type: 'object',
      properties: {
        note: { type: 'string', example: 'Checking projector power cable this afternoon' },
      },
    },
    RejectIssueRequest: {
      type: 'object',
      required: ['reason'],
      properties: {
        reason: { type: 'string', example: 'This issue requires an electrician.' },
      },
    },
    UpdateWorkerIssueStatusRequest: {
      type: 'object',
      required: ['status'],
      properties: {
        status: { $ref: '#/components/schemas/WORKER_UPDATABLE_STATE' },
        note: { type: 'string', example: 'Replacement bulb ordered' },
      },
    },
    ResolveIssueRequest: {
      type: 'object',
      properties: {
        resolutionNote: { type: 'string', example: 'Replaced HDMI splitter and tested display' },
      },
    },
    AdminRejectIssueRequest: {
      type: 'object',
      required: ['reason'],
      properties: {
        reason: { type: 'string', example: 'Duplicate complaint of existing work order' },
      },
    },
    CreateWorkerRequest: {
      type: 'object',
      required: ['firstName', 'lastName', 'email', 'password'],
      properties: {
        firstName: { type: 'string', example: 'Ramesh' },
        lastName: { type: 'string', example: 'Kumar' },
        email: { type: 'string', format: 'email', example: 'ramesh@college.edu' },
        password: { type: 'string', format: 'password', minLength: 8, example: 'WorkerPass123!' },
        role: {
          type: 'string',
          nullable: true,
          description: 'Recommended values: CLEANER, TECHNICIAN, PLUMBER, ELECTRICIAN, OTHER',
          example: 'ELECTRICIAN',
        },
        workTypes: {
          type: 'array',
          items: { type: 'string' },
          example: ['Lift Fixing', 'Projector Fixing'],
        },
      },
    },
    UpdateWorkerRequest: {
      type: 'object',
      properties: {
        firstName: { type: 'string' },
        lastName: { type: 'string' },
        email: { type: 'string', format: 'email' },
        password: { type: 'string', format: 'password', minLength: 8 },
        role: { type: 'string', nullable: true },
      },
    },
    CreateRoomRequest: {
      type: 'object',
      required: ['roomType', 'floorNo'],
      properties: {
        roomNo: { type: 'integer', nullable: true, example: 204 },
        roomType: { $ref: '#/components/schemas/ROOM_TYPES' },
        floorNo: { type: 'integer', example: 2 },
        buildingType: { $ref: '#/components/schemas/BUILDING_TYPE' },
        workerIds: {
          type: 'array',
          items: { type: 'string', format: 'uuid' },
        },
      },
    },
    UpdateRoomRequest: {
      type: 'object',
      properties: {
        roomNo: { type: 'integer', nullable: true },
        roomType: { $ref: '#/components/schemas/ROOM_TYPES' },
        floorNo: { type: 'integer' },
        buildingType: { $ref: '#/components/schemas/BUILDING_TYPE' },
        workerIds: {
          type: 'array',
          items: { type: 'string', format: 'uuid' },
        },
      },
    },
    UpdateRoomWorkersRequest: {
      type: 'object',
      required: ['workerIds'],
      properties: {
        workerIds: {
          type: 'array',
          items: { type: 'string', format: 'uuid' },
        },
      },
    },
    UpdateEscalationConfigRequest: {
      type: 'object',
      required: ['middleLevel', 'topLevel', 'issueDuration'],
      properties: {
        middleLevel: { type: 'string', format: 'email', example: 'hod@example.com' },
        topLevel: { type: 'string', format: 'email', example: 'principal@example.com' },
        issueDuration: {
          type: 'integer',
          minimum: 1,
          description: 'Duration in seconds used for both middle-level and top-level escalation intervals',
          example: 86400,
        },
      },
    },
  },
};
