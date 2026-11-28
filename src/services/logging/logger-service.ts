import type { LogEntry, LogLevel } from '../../domain/entities';
import { createId } from '../../utils';
import type { StorageService } from '../storage/storage-service';

const LOG_PRIORITY: Record<LogLevel, number> = {
  error: 0,
  warn: 1,
  info: 2,
  debug: 3,
};

export class LoggerService {
  private level: LogLevel = 'info';

  constructor(private readonly storage?: StorageService) {}

  setLevel(level: LogLevel): void {
    this.level = level;
  }

  async log(
    level: LogLevel,
    scope: string,
    message: string,
    context?: Record<string, string | number | boolean | null>,
  ): Promise<void> {
    if (LOG_PRIORITY[level] > LOG_PRIORITY[this.level]) return;
    const entry: LogEntry = {
      id: createId('log'),
      level,
      scope,
      message,
      timestamp: new Date().toISOString(),
      context,
    };
    if (this.storage) {
      try {
        await this.storage.appendLog(entry);
      } catch {
        // Never crash core logic due to log persistence failure
      }
    }
  }

  error(scope: string, message: string, context?: Record<string, string | number | boolean | null>) {
    return this.log('error', scope, message, context);
  }

  warn(scope: string, message: string, context?: Record<string, string | number | boolean | null>) {
    return this.log('warn', scope, message, context);
  }

  info(scope: string, message: string, context?: Record<string, string | number | boolean | null>) {
    return this.log('info', scope, message, context);
  }

  debug(scope: string, message: string, context?: Record<string, string | number | boolean | null>) {
    return this.log('debug', scope, message, context);
  }
}
