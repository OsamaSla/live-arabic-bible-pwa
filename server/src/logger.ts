export type LogLevel = 'debug' | 'info' | 'warn' | 'error' | 'silent';

export interface Logger {
  debug(message: string, meta?: Record<string, unknown>): void;
  info(message: string, meta?: Record<string, unknown>): void;
  warn(message: string, meta?: Record<string, unknown>): void;
  error(message: string, meta?: Record<string, unknown>): void;
}

const ORDER: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40, silent: 99 };

export function createLogger(level: LogLevel = 'info'): Logger {
  const threshold = ORDER[level];
  const write = (lvl: Exclude<LogLevel, 'silent'>, stream: 'log' | 'warn' | 'error') => {
    return (message: string, meta?: Record<string, unknown>) => {
      if (ORDER[lvl] < threshold) return;
      const line = `[${new Date().toISOString()}] ${lvl.toUpperCase()} ${message}`;
      if (meta && Object.keys(meta).length > 0) console[stream](line, JSON.stringify(meta));
      else console[stream](line);
    };
  };
  return {
    debug: write('debug', 'log'),
    info: write('info', 'log'),
    warn: write('warn', 'warn'),
    error: write('error', 'error'),
  };
}

/** Logger that swallows everything (tests). */
export const silentLogger: Logger = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
};
