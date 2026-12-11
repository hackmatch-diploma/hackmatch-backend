import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { errorHandler } from '../src/errors.js';

const allowedOrigin = 'http://localhost:3000';
const app = createApp({ corsOrigin: allowedOrigin });

describe('HTTP API', () => {
  it('returns the exact health response as JSON', async () => {
    const response = await request(app).get('/api/health').expect(200).expect('Content-Type', /json/);
    expect(response.body).toEqual({ status: 'ok' });
    expect(response.headers['x-powered-by']).toBeUndefined();
  });

  it('returns JSON 404 for an unknown route', async () => {
    const response = await request(app).get('/missing').expect(404).expect('Content-Type', /json/);
    expect(response.body).toEqual({ error: { code: 'NOT_FOUND', message: 'Route not found' } });
  });

  it('returns JSON 404 for an unsupported method', async () => {
    const response = await request(app).post('/api/health').send({}).expect(404);
    expect(response.body.error.code).toBe('NOT_FOUND');
  });

  it('returns a client error for malformed JSON before routing', async () => {
    const response = await request(app).post('/missing').set('Content-Type', 'application/json')
      .send('{broken').expect(400).expect('Content-Type', /json/);
    expect(response.body).toEqual({ error: { code: 'INVALID_JSON', message: 'Request body must be valid JSON' } });
  });

  it('returns a JSON error for a body exceeding the limit', async () => {
    const response = await request(app).post('/missing').send({ text: 'a'.repeat(110000) }).expect(413);
    expect(response.body.error.code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('does not expose a diagnostic failure route', async () => {
    await request(app).get('/failure').expect(404);
  });

  it.each(['development', 'production'])('safely handles async failures in %s', async (environment) => {
    // Use a separate test application: no failure endpoint is added to createApp.
    const failingApp = express();
    failingApp.set('env', environment);
    failingApp.get('/failure', async () => { throw new Error('secret-internal-details'); });
    failingApp.use(errorHandler);
    const response = await request(failingApp).get('/failure').expect(500).expect('Content-Type', /json/);
    expect(response.body).toEqual({ error: { code: 'INTERNAL_ERROR', message: 'An internal server error occurred' } });
    expect(response.text).not.toMatch(/secret-internal-details|stack|Error:/);
  });
});

describe('CORS', () => {
  it('allows the configured frontend on an actual request', async () => {
    await request(app).get('/api/health').set('Origin', allowedOrigin)
      .expect(200).expect('Access-Control-Allow-Origin', allowedOrigin);
  });

  it('allows the configured frontend preflight', async () => {
    const response = await request(app).options('/api/health').set('Origin', allowedOrigin)
      .set('Access-Control-Request-Method', 'GET').expect(204)
      .expect('Access-Control-Allow-Origin', allowedOrigin);
    expect(response.headers['access-control-allow-methods']).toContain('GET');
  });

  it.each(['https://other.example', 'http://localhost:3001', 'http://localhost:3000.evil.example', 'null'])
    ('does not grant CORS access to %s', async (origin) => {
      for (const method of ['get', 'options'] as const) {
        const response = await request(app)[method]('/api/health').set('Origin', origin)
          .set('Access-Control-Request-Method', 'GET');
        expect(Object.keys(response.headers).filter(key => key.startsWith('access-control-'))).toEqual([]);
      }
    });

  it('allows requests without Origin without adding CORS headers', async () => {
    const response = await request(app).get('/api/health').expect(200);
    expect(response.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('uses the supplied origin instead of hardcoding localhost', async () => {
    const otherApp = createApp({ corsOrigin: 'https://frontend.example' });
    await request(otherApp).get('/api/health').set('Origin', 'https://frontend.example')
      .expect('Access-Control-Allow-Origin', 'https://frontend.example');
    const response = await request(otherApp).get('/api/health').set('Origin', allowedOrigin);
    expect(response.headers['access-control-allow-origin']).toBeUndefined();
  });
});
