const TRANSIENT_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'EPIPE',
  'ENOTFOUND',
  'EAI_AGAIN',
]);

const TRANSIENT_REPLY_PATTERNS = [
  /max requests limit exceeded/i,
  /OOM command not allowed/i,
  /READONLY/i,
  /LOADING/i,
  /CLUSTERDOWN/i,
  /TRYAGAIN/i,
];

export const isTransientRedisError = (error: unknown): boolean => {
  if (typeof error !== 'object' || error === null) return false;
  const candidate = error as {
    name?: unknown;
    code?: unknown;
    message?: unknown;
  };

  if (
    typeof candidate.code === 'string' &&
    TRANSIENT_CODES.has(candidate.code)
  ) {
    return true;
  }
  if (candidate.name === 'MaxRetriesPerRequestError') return true;
  if (candidate.name === 'TimeoutError') return true;

  const message =
    typeof candidate.message === 'string' ? candidate.message : '';
  if (/(timeout|timed out)/i.test(message)) return true;
  if (candidate.name === 'ReplyError') {
    return TRANSIENT_REPLY_PATTERNS.some((pattern) => pattern.test(message));
  }
  return false;
};
