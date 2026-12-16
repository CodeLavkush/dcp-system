import env from '../config/env.js';

function formatLog(level, message, meta) {
  const payload = {
    timestamp: new Date().toISOString(),
    level,
    message,
    ...(meta && Object.keys(meta).length > 0 ? { meta } : {}),
  };

  if (env.NODE_ENV === 'production') {
    return JSON.stringify(payload);
  }

  const metaStr = meta && Object.keys(meta).length > 0 ? ` ${JSON.stringify(meta)}` : '';
  return `[${payload.timestamp}] ${level.toUpperCase()}: ${message}${metaStr}`;
}

export const logger = {
  info(message, meta = {}) {
    if (env.NODE_ENV !== 'test') {
      console.log(formatLog('info', message, meta));
    }
  },
  warn(message, meta = {}) {
    if (env.NODE_ENV !== 'test') {
      console.warn(formatLog('warn', message, meta));
    }
  },
  error(message, meta = {}) {
    if (env.NODE_ENV !== 'test') {
      console.error(formatLog('error', message, meta));
    }
  },
  debug(message, meta = {}) {
    if (env.NODE_ENV === 'development') {
      console.debug(formatLog('debug', message, meta));
    }
  },
};

export default logger;
