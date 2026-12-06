import { z } from 'zod';

export const HealthResponse = z.object({
  status: z.literal('ok'),
  uptimeSeconds: z.number().nonnegative(),
});

export type HealthResponse = z.infer<typeof HealthResponse>;

/** /readyz: whether this server can take traffic (its database answers, and it isn't stopping). */
export const ReadyResponse = z.object({
  status: z.enum(['ready', 'unavailable']),
  database: z.boolean(),
  stopping: z.boolean(),
});

export type ReadyResponse = z.infer<typeof ReadyResponse>;

/** What the browser reports when something goes wrong on a player's device. */
export const ClientErrorReport = z
  .object({
    message: z.string().max(500),
    stack: z.string().max(4000).optional(),
    url: z.string().max(300).optional(),
  })
  .strict();

export type ClientErrorReport = z.infer<typeof ClientErrorReport>;
