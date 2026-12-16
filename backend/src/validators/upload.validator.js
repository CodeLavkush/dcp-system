import { z } from 'zod';

export const uploadIssueBodySchema = z.object({
  issueId: z.preprocess(
    (v) => (v === '' || v === undefined ? undefined : v),
    z.string().uuid('Invalid issueId UUID').optional()
  ),
});

export const uploadFilenameParamSchema = z.object({
  fileName: z
    .string()
    .regex(/^[a-zA-Z0-9-]+\.(jpg|jpeg|png|webp|gif)$/, 'Invalid image filename'),
});
