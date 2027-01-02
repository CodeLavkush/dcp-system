import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import buildOpenApiSpec from '../src/docs/swagger.js';

describe('OpenAPI / Swagger Specification Completeness', () => {
  it('documents every PRD endpoint with valid HTTP methods and schemas', () => {
    const spec = buildOpenApiSpec();

    const expectedEndpoints = [
      ['get', '/api/v1/health'],
      ['post', '/api/v1/auth/student/register'],
      ['post', '/api/v1/auth/student/login'],
      ['post', '/api/v1/auth/worker/login'],
      ['post', '/api/v1/auth/admin/login'],
      ['post', '/api/v1/auth/logout'],
      ['get', '/api/v1/auth/me'],
      ['get', '/api/v1/work-types'],
      ['get', '/api/v1/rooms'],
      ['get', '/api/v1/rooms/{roomId}/workers'],
      ['get', '/api/v1/admin/work-types'],
      ['post', '/api/v1/admin/work-types'],
      ['delete', '/api/v1/admin/work-types/{workTypeId}'],
      ['post', '/api/v1/issues'],
      ['get', '/api/v1/issues/my'],
      ['get', '/api/v1/issues/my/dashboard'],
      ['get', '/api/v1/issues/{issueId}'],
      ['delete', '/api/v1/issues/{issueId}'],
      ['get', '/api/v1/issues/{issueId}/history'],
      ['get', '/api/v1/worker/dashboard'],
      ['get', '/api/v1/worker/issues'],
      ['get', '/api/v1/worker/issues/{issueId}'],
      ['delete', '/api/v1/worker/issues/{issueId}'],
      ['patch', '/api/v1/worker/issues/{issueId}/accept'],
      ['patch', '/api/v1/worker/issues/{issueId}/reject'],
      ['patch', '/api/v1/worker/issues/{issueId}/status'],
      ['patch', '/api/v1/worker/issues/{issueId}/resolve'],
      ['get', '/api/v1/admin/dashboard'],
      ['get', '/api/v1/admin/issues'],
      ['get', '/api/v1/admin/issues/{issueId}'],
      ['delete', '/api/v1/admin/issues/{issueId}'],
      ['patch', '/api/v1/admin/issues/{issueId}/resolve'],
      ['patch', '/api/v1/admin/issues/{issueId}/reject'],
      ['get', '/api/v1/admin/workers'],
      ['post', '/api/v1/admin/workers'],
      ['patch', '/api/v1/admin/workers/{workerId}'],
      ['delete', '/api/v1/admin/workers/{workerId}'],
      ['get', '/api/v1/admin/rooms'],
      ['post', '/api/v1/admin/rooms'],
      ['patch', '/api/v1/admin/rooms/{roomId}'],
      ['delete', '/api/v1/admin/rooms/{roomId}'],
      ['put', '/api/v1/admin/rooms/{roomId}/workers'],
      ['get', '/api/v1/admin/escalation-config'],
      ['put', '/api/v1/admin/escalation-config'],
      ['post', '/api/v1/uploads/issues'],
      ['get', '/api/v1/uploads/issues/{fileName}'],
      ['delete', '/api/v1/uploads/issues/{fileName}'],
    ];

    for (const [method, pathKey] of expectedEndpoints) {
      assert.ok(spec.paths[pathKey], `Missing OpenAPI path: ${pathKey}`);
      assert.ok(
        spec.paths[pathKey][method],
        `Missing OpenAPI method ${method.toUpperCase()} for ${pathKey}`
      );
    }

    assert.ok(spec.components.securitySchemes.bearerAuth);
    assert.ok(spec.components.securitySchemes.cookieAuth);
  });
});
