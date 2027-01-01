const SENSITIVE_KEY_PATTERN =
  /pass(word)?|secret|token|authorization|cookie|anamnesis|health|parq|injuries|medications|surgeries|conditions/i;

function redactValue(value: unknown, depth = 0): unknown {
  if (depth > 5 || value === null || value === undefined) {
    return value;
  }
  if (typeof value === 'string') {
    if (/^Bearer\s+/i.test(value)) {
      return 'Bearer [REDACTED]';
    }
    if (/^[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}$/.test(value)) {
      return '[REDACTED_JWT]';
    }
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactValue(item, depth + 1));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(k)) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = redactValue(v, depth + 1);
      }
    }
    return out;
  }
  return value;
}

export interface SafeLogger {
  info(event: string, meta?: Record<string, unknown>): void;
  warn(event: string, meta?: Record<string, unknown>): void;
  error(event: string, meta?: Record<string, unknown>): void;
}

export function createStderrLogger(enabled = process.env.MOVY_MCP_LOG_LEVEL !== 'silent'): SafeLogger {
  const write = (level: 'info' | 'warn' | 'error', event: string, meta?: Record<string, unknown>) => {
    if (!enabled) return;
    const payload = {
      ts: new Date().toISOString(),
      level,
      event,
      ...(meta ? (redactValue(meta) as Record<string, unknown>) : {}),
    };
    process.stderr.write(`${JSON.stringify(payload)}\n`);
  };

  return {
    info: (event, meta) => write('info', event, meta),
    warn: (event, meta) => write('warn', event, meta),
    error: (event, meta) => write('error', event, meta),
  };
}

export { redactValue };
