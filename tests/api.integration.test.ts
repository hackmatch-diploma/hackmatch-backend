import request from 'supertest';
import jwt from 'jsonwebtoken';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { migrate } from '../src/db.js';
import type { Role } from '../src/domain.js';
import { testDatabase } from './helpers/postgres.js';

let fixture: Awaited<ReturnType<typeof testDatabase>>;
let app: ReturnType<typeof createApp>;
let clock = new Date('2030-01-01T00:00:00Z');
const secret = 'integration-secret-used-only-in-tests-at-least-32-characters';
type Account = { id: string; token: string; email: string };
let counter = 0;
async function account(role: Role = 'participant'): Promise<Account> {
  const email = 'person' + (++counter) + '@example.test';
  const response = await request(app).post('/api/auth/register').send({ email, password: 'Valid-test-password', fullName: 'Test Person ' + counter }).expect(201);
  const id = response.body.user.id as string;
  if (role !== 'participant') await fixture.db.query('UPDATE users SET role=$2 WHERE id=$1', [id, role]);
  return { id, token: response.body.token as string, email };
}
const auth = (a: Account) => 'Bearer ' + a.token;
async function event(owner: Account, min = 2, max = 3) {
  return (await request(app).post('/api/events').set('Authorization', auth(owner)).send({ title: 'Test Hackathon', startsAt: '2030-01-10T00:00:00Z', endsAt: '2030-01-12T00:00:00Z', registrationDeadline: '2030-01-05T00:00:00Z', submissionDeadline: '2030-01-12T00:00:00Z', minTeamSize: min, maxTeamSize: max, requiredRoles: ['backend', 'frontend'], requiredSkills: ['node'], timezone: 'Asia/Bishkek' }).expect(201)).body.id as string;
}
async function participant(eventId: string) {
  const person = await account();
  await request(app).put('/api/profile').set('Authorization', auth(person)).send({ skills: ['node'], experience: 2, preferredRoles: ['backend', 'frontend'], interests: ['education'], availability: ['day-1'], matchingOptIn: true }).expect(200);
  await request(app).post('/api/events/' + eventId + '/registrations').set('Authorization', auth(person)).expect(201);
  return person;
}
async function team(eventId: string, people: Account[]) {
  const captain = people[0]!;
  const id = (await request(app).post('/api/events/' + eventId + '/teams').set('Authorization', auth(captain)).send({ name: 'Team ' + captain.id }).expect(201)).body.id as string;
  for (const person of people.slice(1)) {
    const invite = (await request(app).post('/api/events/' + eventId + '/teams/' + id + '/invitations').set('Authorization', auth(captain)).send({ userId: person.id }).expect(201)).body.id as string;
    await request(app).post('/api/events/' + eventId + '/invitations/' + invite + '/respond').set('Authorization', auth(person)).send({ decision: 'accept' }).expect(200);
  }
  return id;
}

beforeAll(async () => {
  fixture = await testDatabase();
  app = createApp({ corsOrigin: 'http://localhost:3000' }, { db: fixture.db, secret, now: () => clock });
});
afterAll(async () => { await fixture?.close(); });

describe('PostgreSQL-backed API', () => {
  it('applies migrations twice safely and validates database readiness', async () => {
    await migrate(fixture.db);
    expect((await fixture.db.query('SELECT version FROM schema_migrations ORDER BY version')).rows).toEqual([{ version: 1 }, { version: 2 }, { version: 3 }]);
    expect((await fixture.db.query('SELECT count(*) FROM announcements')).rows[0].count).toBe('0');
    await request(app).get('/api/ready').expect(200);
    expect((await fixture.db.query('SELECT version() AS version')).rows[0].version).toMatch(/PostgreSQL/);
  });

  it('protects roles, hashes passwords, and handles login/duplicate accounts/token failures', async () => {
    const person = await account();
    const stored = (await fixture.db.query('SELECT password_hash FROM users WHERE id=$1', [person.id])).rows[0].password_hash;
    expect(stored).toMatch(/^scrypt:/); expect(stored).not.toContain('Valid-test-password');
    await request(app).post('/api/auth/register').send({ email: person.email.toUpperCase(), password: 'Valid-test-password', fullName: 'Duplicate Person' }).expect(409);
    await request(app).post('/api/auth/register').send({ email: 'admin@example.test', password: 'Valid-test-password', fullName: 'Escalation', role: 'organizer' }).expect(400);
    await request(app).post('/api/auth/login').send({ email: person.email, password: 'wrong' }).expect(401);
    const logged = await request(app).post('/api/auth/login').send({ email: person.email, password: 'Valid-test-password' }).expect(200);
    expect(logged.body.user).not.toHaveProperty('passwordHash');
    await request(app).get('/api/auth/me').expect(401);
    await request(app).get('/api/auth/me').set('Authorization', 'Bearer broken').expect(401);
    const expired = jwt.sign({ role: 'participant' }, secret, { subject: person.id, issuer: 'hackmatch', audience: 'hackmatch-api', expiresIn: -1 });
    await request(app).get('/api/auth/me').set('Authorization', 'Bearer ' + expired).expect(401);
    await request(app).post('/api/events').set('Authorization', auth(person)).send({}).expect(403);
    const me = await request(app).get('/api/auth/me').set('Authorization', auth(person)).expect(200);
    expect(me.body.role).toBe('participant');
  });

  it('persists profiles across application instances and enforces event owner/registration uniqueness', async () => {
    const owner = await account('organizer'), other = await account('organizer');
    const eventId = await event(owner), person = await participant(eventId);
    const restarted = createApp({ corsOrigin: 'http://localhost:3000' }, { db: fixture.db, secret });
    const profile = await request(restarted).get('/api/profile').set('Authorization', auth(person)).expect(200);
    expect(profile.body.skills).toEqual(['node']);
    const duplicates = await Promise.all([1, 2].map(() => request(app).post('/api/events/' + eventId + '/registrations').set('Authorization', auth(person))));
    expect(duplicates.map(r => r.status)).toEqual([409, 409]);
    await request(app).get('/api/events/' + eventId + '/registrations').set('Authorization', auth(other)).expect(403);
    const list = await request(app).get('/api/events/' + eventId + '/registrations?skill=node&role=backend').set('Authorization', auth(owner)).expect(200);
    expect(list.body).toHaveLength(1);
    await request(app).get('/api/events/' + eventId).expect(200);
    const late = await account(); clock = new Date('2030-01-06T00:00:00Z');
    await request(app).post('/api/events/' + eventId + '/registrations').set('Authorization', auth(late)).expect(409);
    clock = new Date('2030-01-01T00:00:00Z');
  });

  it('serializes concurrent invitation acceptance without overfilling a team', async () => {
    const owner = await account('organizer'), eventId = await event(owner, 2, 2);
    const captain = await participant(eventId), a = await participant(eventId), b = await participant(eventId);
    const teamId = await team(eventId, [captain]);
    const invites: string[] = [];
    for (const person of [a, b]) invites.push((await request(app).post('/api/events/' + eventId + '/teams/' + teamId + '/invitations').set('Authorization', auth(captain)).send({ userId: person.id }).expect(201)).body.id as string);
    await request(app).post('/api/events/' + eventId + '/invitations/' + invites[0] + '/respond').set('Authorization', auth(b)).send({ decision: 'accept' }).expect(403);
    const responses = await Promise.all([a, b].map((person, i) => request(app).post('/api/events/' + eventId + '/invitations/' + invites[i] + '/respond').set('Authorization', auth(person)).send({ decision: 'accept' })));
    expect(responses.map(r => r.status).sort()).toEqual([200, 409]);
    expect((await fixture.db.query('SELECT count(*)::int AS count FROM memberships WHERE team_id=$1', [teamId])).rows[0].count).toBe(2);
    const winner = responses[0]!.status === 200 ? a : b;
    await request(app).post('/api/events/' + eventId + '/teams').set('Authorization', auth(winner)).send({ name: 'Duplicate membership' }).expect(409);
    expect((await fixture.db.query('SELECT count(*)::int AS count FROM teams WHERE event_id=$1', [eventId])).rows[0].count).toBe(1);
    await request(app).post('/api/events/' + eventId + '/teams/' + teamId + '/finalize').set('Authorization', auth(captain)).expect(200);
  });

  it('creates proposals without teams, applies once atomically, and preserves confirmed teams on re-run', async () => {
    const owner = await account('organizer'), other = await account('organizer'), eventId = await event(owner);
    const people = await Promise.all([1, 2, 3].map(() => participant(eventId)));
    const body = { minTeamSize: 2, maxTeamSize: 3, strategy: 'weighted' };
    await request(app).post('/api/events/' + eventId + '/matching').set('Authorization', auth(people[0]!)).send(body).expect(403);
    await request(app).post('/api/events/' + eventId + '/matching').set('Authorization', auth(other)).send(body).expect(403);
    const proposal = (await request(app).post('/api/events/' + eventId + '/matching').set('Authorization', auth(owner)).send(body).expect(201)).body;
    expect(proposal.teams).toHaveLength(1); expect(proposal.unassigned).toEqual([]);
    expect((await fixture.db.query('SELECT count(*)::int AS count FROM teams WHERE event_id=$1', [eventId])).rows[0].count).toBe(0);
    const applied = await Promise.all([1, 2].map(() => request(app).post('/api/events/' + eventId + '/proposals/' + proposal.id + '/apply').set('Authorization', auth(owner))));
    expect(applied.map(r => r.status).sort()).toEqual([200, 409]);
    let teamId = '';
    for (const person of people) {
      const invitations = (await request(app).get('/api/invitations').set('Authorization', auth(person)).expect(200)).body;
      const invite = invitations.find((i: { eventId: string }) => i.eventId === eventId);
      expect(invite.explanation.criteria).toHaveProperty('skills');
      teamId = invite.teamId;
      await request(app).post('/api/events/' + eventId + '/invitations/' + invite.id + '/respond').set('Authorization', auth(person)).send({ decision: 'accept' }).expect(200);
    }
    await request(app).post('/api/events/' + eventId + '/teams/' + teamId + '/finalize').set('Authorization', auth(owner)).expect(200);
    const rerun = await request(app).post('/api/events/' + eventId + '/matching').set('Authorization', auth(owner)).send(body).expect(201);
    expect(rerun.body.teams).toEqual([]);
    expect((await fixture.db.query('SELECT count(*)::int AS count FROM memberships WHERE event_id=$1', [eventId])).rows[0].count).toBe(3);
    await request(app).post('/api/events/' + eventId + '/proposals/' + rerun.body.id + '/discard').set('Authorization', auth(owner)).expect(200);
    await request(app).post('/api/events/' + eventId + '/proposals/' + rerun.body.id + '/apply').set('Authorization', auth(owner)).expect(409);
  });

  it('forms teams with the size chosen for the run, within the event limits', async () => {
    const owner = await account('organizer'), eventId = await event(owner, 2, 4);
    await Promise.all([1, 2, 3, 4].map(() => participant(eventId)));
    const run = (minTeamSize: number, maxTeamSize: number) => request(app).post('/api/events/' + eventId + '/matching').set('Authorization', auth(owner)).send({ minTeamSize, maxTeamSize, strategy: 'weighted' });
    for (const [min, max] of [[1, 4], [2, 5]] as const) expect((await run(min, max).expect(409)).body.error.code).toBe('CONSTRAINT_MISMATCH');
    await run(3, 2).expect(400);
    const proposal = (await run(2, 2).expect(201)).body;
    expect(proposal.constraints).toMatchObject({ min: 2, max: 2 });
    expect(proposal.teams.map((t: { members: string[] }) => t.members.length)).toEqual([2, 2]);
    await request(app).post('/api/events/' + eventId + '/proposals/' + proposal.id + '/apply').set('Authorization', auth(owner)).expect(200);
  });

  it('rejects stale proposals and reports opted-out/incomplete profiles', async () => {
    const owner = await account('organizer'), eventId = await event(owner);
    const a = await participant(eventId); await participant(eventId);
    const body = { minTeamSize: 2, maxTeamSize: 3, strategy: 'rule-based' };
    const proposal = (await request(app).post('/api/events/' + eventId + '/matching').set('Authorization', auth(owner)).send(body).expect(201)).body;
    await request(app).put('/api/profile').set('Authorization', auth(a)).send({ skills: [], experience: 0, preferredRoles: [], interests: [], availability: [], matchingOptIn: false }).expect(200);
    await request(app).post('/api/events/' + eventId + '/proposals/' + proposal.id + '/apply').set('Authorization', auth(owner)).expect(409);
    expect((await fixture.db.query('SELECT count(*)::int AS count FROM teams WHERE event_id=$1', [eventId])).rows[0].count).toBe(0);
    const result = await request(app).post('/api/events/' + eventId + '/matching').set('Authorization', auth(owner)).send(body).expect(201);
    expect(result.body.teams).toEqual([]); expect(result.body.unassigned).toHaveLength(2); expect(result.body.warnings.length).toBeGreaterThan(0);
  });

  it('supports valid organizer moves and rolls back invalid moves for both teams', async () => {
    const owner = await account('organizer'), eventId = await event(owner, 2, 3);
    const people = [];
    for (let i = 0; i < 5; i++) people.push(await participant(eventId));
    const from = await team(eventId, people.slice(0, 3)), to = await team(eventId, people.slice(3));
    const move = (person: Account, targetTeamId: string) => request(app).post('/api/events/' + eventId + '/team-moves').set('Authorization', auth(owner)).send({ userId: person.id, targetTeamId });
    await move(people[2]!, to).expect(200);
    await move(people[1]!, to).expect(409);
    expect((await fixture.db.query('SELECT team_id FROM memberships WHERE user_id=$1 AND event_id=$2', [people[1]!.id, eventId])).rows[0].team_id).toBe(from);
    await move(people[0]!, to).expect(409);
  });

  it('declines an invitation without changing membership and rejects a repeat response', async () => {
    const owner = await account('organizer'), eventId = await event(owner), captain = await participant(eventId), person = await participant(eventId);
    const teamId = await team(eventId, [captain]);
    const inviteId = (await request(app).post('/api/events/' + eventId + '/teams/' + teamId + '/invitations').set('Authorization', auth(captain)).send({ userId: person.id }).expect(201)).body.id as string;
    const answer = () => request(app).post('/api/events/' + eventId + '/invitations/' + inviteId + '/respond').set('Authorization', auth(person)).send({ decision: 'decline' });
    await answer().expect(200); await answer().expect(409);
    expect((await fixture.db.query('SELECT count(*)::int AS count FROM memberships WHERE team_id=$1', [teamId])).rows[0].count).toBe(1);
    const otherEvent = await event(owner);
    await request(app).post('/api/events/' + otherEvent + '/teams/' + teamId + '/invitations').set('Authorization', auth(captain)).send({ userId: person.id }).expect(404);
  });

  it('rolls back all teams and invitations when a stored proposal fails validation mid-apply', async () => {
    const owner = await account('organizer'), eventId = await event(owner);
    await participant(eventId); await participant(eventId);
    const proposal = (await request(app).post('/api/events/' + eventId + '/matching').set('Authorization', auth(owner)).send({ minTeamSize: 2, maxTeamSize: 3, strategy: 'rule-based' }).expect(201)).body;
    const raw = (await fixture.db.query('SELECT result FROM proposals WHERE id=$1', [proposal.id])).rows[0].result as { teams: { members: string[] }[] };
    raw.teams.push({ members: [] });
    await fixture.db.query('UPDATE proposals SET result=$2 WHERE id=$1', [proposal.id, JSON.stringify(raw)]);
    await request(app).post('/api/events/' + eventId + '/proposals/' + proposal.id + '/apply').set('Authorization', auth(owner)).expect(409);
    expect((await fixture.db.query('SELECT count(*)::int AS count FROM teams WHERE event_id=$1', [eventId])).rows[0].count).toBe(0);
    expect((await fixture.db.query('SELECT status FROM proposals WHERE id=$1', [proposal.id])).rows[0].status).toBe('proposed');
  });

  it('seeds 30 synthetic participants with one script and safely supports a repeat run', async () => {
    const command = fileURLToPath(new URL('../src/scripts/seed.ts', import.meta.url));
    const run = promisify(execFile);
    const env = { ...process.env, DATABASE_URL: fixture.db.options.connectionString, PGOPTIONS: fixture.db.options.options, NODE_ENV: 'test', SEED_PASSWORD: 'Private-test-seed-password' };
    for (let i = 0; i < 2; i++) {
      const output = await run(process.execPath, ['--import', import.meta.resolve('tsx'), command, '30'], { env, windowsHide: true });
      expect(output.stdout).toMatch(/30 synthetic participant profiles/);
    }
    expect((await fixture.db.query("SELECT count(*)::int AS count FROM users WHERE email LIKE 'participant%@example.test'")).rows[0].count).toBe(30);
    expect((await fixture.db.query("SELECT count(*)::int AS count FROM registrations WHERE event_id='00000000-0000-4000-9000-000000000001'")).rows[0].count).toBe(30);
  });

  it('enforces deadlines and authorized judging, then returns correct complete and pending results', async () => {
    const owner = await account('organizer'), eventId = await event(owner);
    const a = await participant(eventId), b = await participant(eventId), outsider = await account(), judge = await account('judge'), otherJudge = await account('judge');
    const teamId = await team(eventId, [a, b]);
    await request(app).post('/api/events/' + eventId + '/teams/' + teamId + '/finalize').set('Authorization', auth(a)).expect(200);
    const body = { title: 'Project', repositoryUrl: 'https://github.com/example/project', demoUrl: 'https://example.test/demo' };
    const submit = (who: Account) => request(app).post('/api/events/' + eventId + '/teams/' + teamId + '/submission').set('Authorization', auth(who)).send(body);
    await submit(outsider).expect(403);
    clock = new Date('2030-01-12T00:00:00.001Z'); await submit(a).expect(409);
    clock = new Date('2030-01-12T00:00:00Z');
    const submissionId = (await submit(a).expect(201)).body.id as string;
    clock = new Date('2030-01-01T00:00:00Z');
    const rubric = (await request(app).put('/api/events/' + eventId + '/rubric').set('Authorization', auth(owner)).send({ criteria: [{ name: 'Technical', maxScore: 5, weight: 2 }, { name: 'Design', maxScore: 5, weight: 1 }] }).expect(200)).body as { id: string; name: string }[];
    const evaluation = { scores: rubric.map(c => ({ criterionId: c.id, value: c.name === 'Technical' ? 5 : 2 })), comment: 'Reviewed' };
    const evaluate = (who: Account, scores = evaluation) => request(app).put('/api/events/' + eventId + '/submissions/' + submissionId + '/evaluation').set('Authorization', auth(who)).send(scores);
    await evaluate(judge).expect(403);
    for (const j of [judge, otherJudge]) await request(app).post('/api/events/' + eventId + '/judge-assignments').set('Authorization', auth(owner)).send({ judgeId: j.id, submissionId }).expect(201);
    await request(app).get('/api/judging/assignments').set('Authorization', auth(judge)).expect(200);
    await evaluate(a).expect(403);
    await evaluate(judge, { scores: [{ criterionId: rubric[0]!.id, value: 100 }], comment: '' }).expect(400);
    await evaluate(judge).expect(200);
    const results = () => request(app).get('/api/events/' + eventId + '/results').set('Authorization', auth(owner));
    const pending = (await results().expect(200)).body[0];
    expect(pending.rank).toBeNull(); expect(pending.completedJudges).toBe(1);
    await evaluate(otherJudge).expect(200);
    const completed = (await results().expect(200)).body[0];
    expect(completed.score).toBeCloseTo(80); expect(completed.rank).toBe(1);
    const otherEventId = await event(owner);
    const foreignCriterion = (await fixture.db.query(
      'INSERT INTO rubric_criteria(id,event_id,name,max_score,weight) VALUES(gen_random_uuid(),$1,$2,5,1) RETURNING id',
      [otherEventId, 'Other event score'],
    )).rows[0].id;
    await expect(fixture.db.query(
      'UPDATE scores SET event_id=$2,criterion_id=$3 WHERE submission_id=$1 AND criterion_id=$4',
      [submissionId, otherEventId, foreignCriterion, rubric[0]!.id],
    )).rejects.toMatchObject({ code: '23503', constraint: 'scores_evaluation_event_fkey' });
    await submit(a).expect(409);
    await request(app).get('/api/events/' + eventId + '/results').set('Authorization', auth(a)).expect(403);
  });
});
