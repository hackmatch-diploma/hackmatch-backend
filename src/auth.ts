import { randomBytes, scrypt as derive, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import jwt from 'jsonwebtoken';
import type { RequestHandler } from 'express';
import type { Database } from './db.js';
import { ApiError, ensure, type Role, type User } from './domain.js';
const scrypt = promisify(derive);
declare global { namespace Express { interface Request { user?: User } } }
export async function hashPassword(password: string) {
  const salt = randomBytes(16).toString('hex');
  return 'scrypt:' + salt + ':' + ((await scrypt(password, salt, 64)) as Buffer).toString('hex');
}
export async function verifyPassword(password: string, stored: string) {
  const [, salt, encoded] = stored.split(':');
  if (!salt || !encoded) return false;
  const actual = await scrypt(password, salt, 64) as Buffer;
  const expected = Buffer.from(encoded, 'hex');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
export function signToken(user: User, secret: string) {
  return jwt.sign({ role: user.role }, secret, { subject: user.id, expiresIn: '2h', algorithm: 'HS256', issuer: 'hackmatch', audience: 'hackmatch-api' });
}
export function authenticate(db: Database, secret: string): RequestHandler {
  return async (req, _res, next) => {
    const token = req.headers.authorization?.match(/^Bearer (.+)$/)?.[1];
    ensure(token, 401, 'UNAUTHENTICATED', 'Bearer token required');
    let subject: string;
    try {
      const claims = jwt.verify(token, secret, { algorithms: ['HS256'], issuer: 'hackmatch', audience: 'hackmatch-api' });
      if (typeof claims === 'string' || !claims.sub) throw new Error('Invalid subject');
      subject = claims.sub;
    } catch { throw new ApiError(401, 'INVALID_TOKEN', 'Token is invalid or expired'); }
    const result = await db.query<User>('SELECT id,email,full_name,role FROM users WHERE id=$1', [subject]);
    ensure(result.rows[0], 401, 'INVALID_TOKEN', 'User no longer exists');
    req.user = result.rows[0];
    next();
  };
}
export function requireRole(...roles: Role[]): RequestHandler {
  return (req, _res, next) => { ensure(req.user && roles.includes(req.user.role), 403, 'FORBIDDEN', 'Role not allowed'); next(); };
}
