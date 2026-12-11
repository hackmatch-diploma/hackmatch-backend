import { describe, expect, it } from 'vitest';
import { ConfigurationError, loadConfig } from '../src/config.js';

describe('configuration', () => {
  it('uses documented defaults for absent variables', () => {
    expect(loadConfig({})).toEqual({
      port: 4000, nodeEnv: 'development', corsOrigin: 'http://localhost:3000',
    });
  });

  it('reads valid explicit values', () => {
    expect(loadConfig({ PORT: '8080', NODE_ENV: 'production', CORS_ORIGIN: 'https://hackmatch.example' }))
      .toEqual({ port: 8080, nodeEnv: 'production', corsOrigin: 'https://hackmatch.example' });
  });

  it.each(['1', '65535'])('accepts the valid port boundary %s', (PORT) => {
    expect(loadConfig({ PORT }).port).toBe(Number(PORT));
  });

  it.each(['', ' ', 'abc', '0', '-1', '65536', '4000.5', '1e3', '0xff', 'Infinity', 'NaN'])
    ('rejects invalid PORT %j', (PORT) => {
      expect(() => loadConfig({ PORT })).toThrow(/PORT must be an integer between 1 and 65535/);
    });

  it.each(['development', 'test', 'production'])('accepts NODE_ENV=%s', (NODE_ENV) => {
    expect(loadConfig({ NODE_ENV }).nodeEnv).toBe(NODE_ENV);
  });

  it.each(['', 'staging', 'Production'])('rejects unknown NODE_ENV %j', (NODE_ENV) => {
    expect(() => loadConfig({ NODE_ENV })).toThrow(/NODE_ENV/);
  });

  it.each(['http://localhost:3000', 'https://frontend.example', 'http://127.0.0.1:3000'])
    ('accepts HTTP(S) origin %s', (CORS_ORIGIN) => {
      expect(loadConfig({ CORS_ORIGIN }).corsOrigin).toBe(CORS_ORIGIN);
    });

  it.each(['', '*', 'null', 'not-a-url', 'ftp://frontend.example', 'https://frontend.example/',
    'https://frontend.example/path', 'https://frontend.example?q=1',
    'https://frontend.example#section', 'https://user:password@frontend.example',
    'https://one.example,https://two.example'])
    ('rejects invalid CORS_ORIGIN %j', (CORS_ORIGIN) => {
      expect(() => loadConfig({ CORS_ORIGIN })).toThrow(/CORS_ORIGIN/);
    });

  it('reports all invalid field names without echoing their values', () => {
    expect(() => loadConfig({ PORT: 'private-value', NODE_ENV: 'unknown', CORS_ORIGIN: 'secret' }))
      .toThrow(ConfigurationError);
    try {
      loadConfig({ PORT: 'private-value', NODE_ENV: 'unknown', CORS_ORIGIN: 'secret' });
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigurationError);
      expect((error as Error).message).toMatch(/PORT.*NODE_ENV.*CORS_ORIGIN/);
      expect((error as Error).message).not.toMatch(/private-value|unknown|secret/);
    }
  });
});
