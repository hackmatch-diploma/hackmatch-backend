import { z } from 'zod';
import { usingDatabase, fail } from './common.js';
usingDatabase(async db => {
  const email = z.string().email().parse(process.argv[2]?.toLowerCase());
  const role = z.enum(['participant', 'organizer', 'judge']).parse(process.argv[3]);
  const result = await db.query('UPDATE users SET role=$2 WHERE email=$1 RETURNING id,role', [email, role]);
  if (!result.rowCount) throw new Error('Register this account before assigning its role');
  console.log('Account role updated. Existing tokens use the current database role on each request.');
}).catch(fail);
