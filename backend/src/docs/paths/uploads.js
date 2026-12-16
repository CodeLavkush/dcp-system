export const uploadPaths = {
  '/api/v1/uploads/issues': {
    post: {
      tags: ['Uploads'],
      summary: 'Upload complaint image',
      description:
        'Accepts `multipart/form-data` with field `image` (JPEG, PNG, WEBP, GIF). Stores in Cloudflare R2 (when configured) or local fallback storage. Optional `issueId` attaches the uploaded image reference directly to an existing issue in the metadata store (since PostgreSQL `Issue` table has no image column).',
      security: [{ bearerAuth: [] }, { cookieAuth: [] }],
      requestBody: {
        required: true,
        content: {
          'multipart/form-data': {
            schema: {
              type: 'object',
              required: ['image'],
              properties: {
                image: {
                  type: 'string',
                  format: 'binary',
                  description: 'Complaint photo (JPEG, PNG, WEBP, GIF)',
                },
                issueId: {
                  type: 'string',
                  format: 'uuid',
                  description: 'Optional complaint UUID to attach the image to immediately',
                },
              },
            },
          },
        },
      },
      responses: {
        201: { description: 'Image uploaded successfully' },
        400: { description: 'Missing file, invalid MIME type/magic bytes, or oversized file' },
        401: { description: 'Unauthorized' },
        403: { description: 'Forbidden' },
        404: { description: 'Issue not found when issueId provided' },
      },
    },
  },
  '/api/v1/uploads/issues/{fileName}': {
    get: {
      tags: ['Uploads'],
      summary: 'Retrieve locally stored complaint image (dev/local driver)',
      security: [],
      parameters: [
        {
          name: 'fileName',
          in: 'path',
          required: true,
          schema: { type: 'string', example: '550e8400-e29b-41d4-a716-446655440000.png' },
        },
      ],
      responses: {
        200: { description: 'Image binary content' },
        400: { description: 'Invalid filename' },
        404: { description: 'Image not found' },
      },
    },
  },
};
