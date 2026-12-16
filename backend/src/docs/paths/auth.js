const authResponses = {
  200: { description: 'Success' },
  400: {
    description: 'Validation error',
    content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } },
  },
  401: {
    description: 'Invalid credentials or unauthorized',
    content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } },
  },
};

export const authPaths = {
  '/api/v1/auth/student/register': {
    post: {
      tags: ['Auth'],
      summary: 'Register a new student account',
      security: [],
      requestBody: {
        required: true,
        content: {
          'application/json': {
            schema: { $ref: '#/components/schemas/StudentRegisterRequest' },
          },
        },
      },
      responses: {
        201: {
          description: 'Student registered and JWT issued',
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
                      user: { $ref: '#/components/schemas/StudentUser' },
                      accessToken: { type: 'string' },
                    },
                  },
                },
              },
            },
          },
        },
        400: authResponses[400],
        409: {
          description: 'Email already registered',
          content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } },
        },
      },
    },
  },
  '/api/v1/auth/student/login': {
    post: {
      tags: ['Auth'],
      summary: 'Student login',
      security: [],
      requestBody: {
        required: true,
        content: {
          'application/json': {
            schema: { $ref: '#/components/schemas/EmailPasswordLoginRequest' },
          },
        },
      },
      responses: authResponses,
    },
  },
  '/api/v1/auth/worker/login': {
    post: {
      tags: ['Auth'],
      summary: 'Worker login',
      security: [],
      requestBody: {
        required: true,
        content: {
          'application/json': {
            schema: { $ref: '#/components/schemas/EmailPasswordLoginRequest' },
          },
        },
      },
      responses: authResponses,
    },
  },
  '/api/v1/auth/admin/login': {
    post: {
      tags: ['Auth'],
      summary: 'Admin login via secret code',
      description:
        'Authenticates a provisioned Admin using `secretCode` (and optional `adminId`). Admin accounts are provisioned via CLI/seed rather than public registration.',
      security: [],
      requestBody: {
        required: true,
        content: {
          'application/json': {
            schema: { $ref: '#/components/schemas/AdminLoginRequest' },
          },
        },
      },
      responses: authResponses,
    },
  },
  '/api/v1/auth/logout': {
    post: {
      tags: ['Auth'],
      summary: 'Logout and revoke current session token',
      security: [{ bearerAuth: [] }, { cookieAuth: [] }],
      responses: {
        200: { description: 'Logged out successfully' },
        401: authResponses[401],
      },
    },
  },
  '/api/v1/auth/me': {
    get: {
      tags: ['Auth'],
      summary: 'Get authenticated user profile',
      security: [{ bearerAuth: [] }, { cookieAuth: [] }],
      responses: {
        200: {
          description: 'Current authenticated user profile',
        },
        401: authResponses[401],
      },
    },
  },
};
