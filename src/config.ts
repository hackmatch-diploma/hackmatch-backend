export interface Config {
  port: number;
  nodeEnv: 'development' | 'test' | 'production';
  corsOrigin: string;
}

export class ConfigurationError extends Error {
  constructor(issues: string[]) {
    super('Invalid configuration: ' + issues.join('; '));
    this.name = 'ConfigurationError';
  }
}

function isHttpOrigin(value: string): boolean {
  try {
    const url = new URL(value);
    return (url.protocol === 'http:' || url.protocol === 'https:')
      && url.origin === value;
  } catch {
    return false;
  }
}

export function loadConfig(
  env: Readonly<Record<string, string | undefined>> = process.env,
): Config {
  const issues: string[] = [];
  const portValue = (env.PORT ?? '4000').trim();
  const port = Number(portValue);
  if (!/^\d+$/.test(portValue) || !Number.isInteger(port) || port < 1 || port > 65535) {
    issues.push('PORT must be an integer between 1 and 65535');
  }

  const nodeEnv = env.NODE_ENV ?? 'development';
  if (nodeEnv !== 'development' && nodeEnv !== 'test' && nodeEnv !== 'production') {
    issues.push('NODE_ENV must be development, test or production');
  }

  const corsOrigin = env.CORS_ORIGIN ?? 'http://localhost:3000';
  if (!isHttpOrigin(corsOrigin)) {
    issues.push('CORS_ORIGIN must be a single HTTP(S) origin without a path or trailing slash');
  }

  if (issues.length > 0) {
    throw new ConfigurationError(issues);
  }
  // The explicit check also narrows nodeEnv for TypeScript.
  if (nodeEnv !== 'development' && nodeEnv !== 'test' && nodeEnv !== 'production') {
    throw new ConfigurationError(['NODE_ENV is invalid']);
  }
  return { port, nodeEnv, corsOrigin };
}
