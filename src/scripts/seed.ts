import { randomUUID } from 'node:crypto';
import { hashPassword } from '../auth.js';
import { transaction, migrate } from '../db.js';
import { syntheticProfiles } from '../dataset.js';
import { usingDatabase, fail } from './common.js';
usingDatabase(async db => {
  if (process.env.NODE_ENV === 'production') throw new Error('Demo seeding is disabled in production');
  const count = Number(process.argv[2] ?? 60);
  if (!Number.isInteger(count) || count < 30 || count > 100) throw new Error('Seed count must be between 30 and 100');
  const password = process.env.SEED_PASSWORD;
  if (!password || password.length < 10 || password.length > 128) throw new Error('Set a private SEED_PASSWORD (10–128 characters)');
  await migrate(db);
  const hash = await hashPassword(password);
  const eventId = '00000000-0000-4000-9000-000000000001';
  await transaction(db, async tx => {
    const owner = (await tx.query("INSERT INTO users(id,email,full_name,password_hash,role) VALUES($1,'organizer@example.test','Demo Organizer',$2,'organizer') ON CONFLICT(email) DO UPDATE SET password_hash=excluded.password_hash RETURNING id", [randomUUID(), hash])).rows[0].id as string;
    await tx.query("INSERT INTO users(id,email,full_name,password_hash,role) VALUES($1,'judge@example.test','Demo Judge',$2,'judge') ON CONFLICT(email) DO UPDATE SET password_hash=excluded.password_hash", [randomUUID(), hash]);
    const start = new Date(Date.now() + 14 * 86400000), end = new Date(Date.now() + 16 * 86400000), registration = new Date(Date.now() + 7 * 86400000);
    await tx.query("INSERT INTO events(id,owner_id,title,starts_at,ends_at,registration_deadline,submission_deadline,min_team_size,max_team_size,required_roles,required_skills) VALUES($1,$2,'Demo Student Hackathon',$3,$4,$5,$4,3,4,'[\"backend\",\"frontend\"]','[\"node\",\"react\"]') ON CONFLICT(id) DO NOTHING", [eventId, owner, start, end, registration]);
    for (const [index, profile] of syntheticProfiles(count).entries()) {
      const email = 'participant' + String(index + 1).padStart(3, '0') + '@example.test';
      const user = (await tx.query("INSERT INTO users(id,email,full_name,password_hash,role) VALUES($1,$2,$3,$4,'participant') ON CONFLICT(email) DO UPDATE SET password_hash=excluded.password_hash RETURNING id", [profile.user_id, email, 'Demo Participant ' + (index + 1), hash])).rows[0].id as string;
      await tx.query('INSERT INTO profiles(user_id,skills,experience,preferred_roles,interests,availability,matching_opt_in) VALUES($1,$2,$3,$4,$5,$6,true) ON CONFLICT(user_id) DO NOTHING', [user, JSON.stringify(profile.skills), profile.experience, JSON.stringify(profile.preferred_roles), JSON.stringify(profile.interests), JSON.stringify(profile.availability)]);
      await tx.query('INSERT INTO registrations(event_id,user_id) VALUES($1,$2) ON CONFLICT DO NOTHING', [eventId, user]);
    }
  });
  console.log('Seed complete: demo event ' + eventId + ', ' + count + ' synthetic participant profiles, organizer and judge. No existing teams or submissions deleted.');
}).catch(fail);
