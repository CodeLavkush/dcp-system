export const uploadPaths = {
  '/api/v1/uploads/issues': {
    post: {
      tags: ['Uploads'],
      summary: 'Upload complaint image',
      description:
        'Accepts `multipart/form-data` with field `image` (JPEG, PNG, WEBP, GIF, max `MAX_UPLOAD_SIZE_MB`, default 5 MB). Records uploader ownership metadata and stores in Cloudflare R2 (when configured) or local fallback storage. Optional `issueId` attaches the uploaded image reference directly to an existing issue owned by the caller in the metadata store.',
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
                  description: 'Complaint photo (JPEG, PNG, WEBP, GIF; default max 5 MB)',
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
      summary: 'Stream complaint image (authorized users only)',
      description:
        'Streams complaint images stored in private Cloudflare R2 (`GetObjectCommand`) or local storage. Requires authentication and verifies uploader ownership (for unattached previews) or role-based complaint access (for attached complaint images) before reading storage.',
      security: [{ bearerAuth: [] }, { cookieAuth: [] }],
      parameters: [
        {
          name: 'fileName',
          in: 'path',
          required: true,
          schema: { type: 'string', example: '550e8400-e29b-41d4-a716-446655440000.png' },
        },
      ],
      responses: {
        200: { description: 'Image binary stream' },
        400: { description: 'Invalid filename' },
        401: { description: 'Unauthorized' },
        403: { description: 'Forbidden' },
        404: { description: 'Image not found' },
      },
    },
    delete: {
      tags: ['Uploads'],
      summary: 'Delete an unattached uploaded image (original uploader only)',
      description:
        'Removes both the stored file/object (R2 or local) and its Redis metadata when the upload has not yet been attached to any complaint.',
      security: [{ bearerAuth: [] }, { cookieAuth: [] }],
      parameters: [
        {
          name: 'fileName',
          in: 'path',
          required: true,
          schema: { type: 'string', example: '550e8400-e29b-41d4-a716-446655440000.png' },
        },
      ],
      responses: {
        200: { description: 'Uploaded image deleted successfully' },
        400: { description: 'Invalid filename' },
        401: { description: 'Unauthorized' },
        403: { description: 'Forbidden' },
        404: { description: 'Image not found' },
        409: { description: 'Image is already attached to a complaint' },
      },
    },
  },
};
