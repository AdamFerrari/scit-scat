/**
 * How errors appear in the logs. A failed database query's own message lists the values being
 * saved, which can be cards or chat, so for those only the database's reason is logged.
 */
export function errorForLog(error: unknown): {
  type: string;
  message: string;
  stack: string;
  code?: string;
} {
  if (!(error instanceof Error)) return { type: typeof error, message: String(error), stack: '' };
  const isQuery = 'params' in error || 'parameters' in error;
  const source = isQuery && error.cause instanceof Error ? error.cause : error;
  const code = 'code' in source && typeof source.code === 'string' ? source.code : undefined;
  const reason = source === error && isQuery ? 'unknown reason' : source.message;
  return {
    type: error.name,
    message: isQuery ? `Database query failed: ${reason}` : error.message,
    // The stack starts with the message, so keep only its "at …" lines.
    stack: (error.stack ?? '')
      .split('\n')
      .filter((line) => /^\s+at /.test(line))
      .join('\n'),
    ...(code ? { code } : {}),
  };
}
