export const healthPaths = {
  '/api/v1/health': {
    get: {
      tags: ['Health'],
      summary: 'Check API, PostgreSQL, and Redis health',
      security: [],
      responses: {
        200: { description: 'Service is healthy' },
        503: { description: 'PostgreSQL dependency unavailable' },
      },
    },
  },
};
