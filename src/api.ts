import { createHash, randomUUID } from 'node:crypto';
import { Router, type Request, type RequestHandler } from 'express';
import { z } from 'zod';
import { authenticate, hashPassword, requireRole, signToken, verifyPassword } from './auth.js';
import { transaction, type Database, type Sql } from './db.js';
import { camelCase, ensure, type Event, type Profile, type Team, type User } from './domain.js';
import { defaultWeights, formTeams, validTeam, type Constraints, type MatchingResult } from './matching.js';

const labels = z.array(z.string().trim().min(1).max(80).transform(s => s.toLowerCase())).max(50).refine(v => new Set(v).size === v.length, 'Duplicate labels are not allowed');
const uuid = z.string().uuid();
const date = z.string().datetime({ offset: true });
const password = z.string().min(10).max(128);
const email = z.string().trim().toLowerCase().email().max(254);
const registerBody = z.object({ email, password, fullName: z.string().trim().min(2).max(120), role: z.literal('participant').optional() }).strict();
const loginBody = z.object({ email, password: z.string().min(1).max(128) }).strict();
const profileBody = z.object({ skills: labels, experience: z.number().int().min(0).max(30), preferredRoles: labels, interests: labels, availability: labels, matchingOptIn: z.boolean() }).strict();
const eventBody = z.object({
  title: z.string().trim().min(2).max(150), description: z.string().max(10000).default(''), rules: z.string().max(10000).default(''),
  startsAt: date, endsAt: date, registrationDeadline: date, submissionDeadline: date,
  timezone: z.string().max(80).default('UTC').refine(s => { try { new Intl.DateTimeFormat('en', { timeZone: s }); return true; } catch { return false; } }, 'Invalid IANA timezone'),
  minTeamSize: z.number().int().min(1).max(20), maxTeamSize: z.number().int().min(1).max(20),
  requiredRoles: labels.default([]), requiredSkills: labels.default([]), requireAvailability: z.boolean().default(true),
}).strict().refine(v => v.minTeamSize <= v.maxTeamSize && v.requiredRoles.length <= v.maxTeamSize, 'Invalid team size or required roles')
  .refine(v => Date.parse(v.startsAt) < Date.parse(v.endsAt) && Date.parse(v.registrationDeadline) <= Date.parse(v.startsAt) && Date.parse(v.submissionDeadline) >= Date.parse(v.startsAt) && Date.parse(v.submissionDeadline) <= Date.parse(v.endsAt), 'Invalid event dates/deadlines');
const weightsBody = z.object({ skills: z.number().min(0).max(100), experience: z.number().min(0).max(100), roles: z.number().min(0).max(100), interests: z.number().min(0).max(100), availability: z.number().min(0).max(100) }).strict().refine(v => Object.values(v).reduce((a, b) => a + b, 0) > 0, 'At least one weight must be positive');
const matchingBody = z.object({ minTeamSize: z.number().int().min(1).max(20), maxTeamSize: z.number().int().min(1).max(20), strategy: z.enum(['rule-based', 'weighted']), weights: weightsBody.optional() }).strict().refine(v => v.minTeamSize <= v.maxTeamSize, 'Minimum exceeds maximum');
const httpUrl = z.string().url().max(2048).refine(s => { const u = new URL(s); return ['http:', 'https:'].includes(u.protocol) && !u.username && !u.password; }, 'Expected an HTTP(S) URL without credentials');
const submissionBody = z.object({ title: z.string().trim().min(2).max(150), repositoryUrl: httpUrl, demoUrl: httpUrl }).strict();
const rubricBody = z.object({ criteria: z.array(z.object({ name: z.string().trim().min(1).max(120), maxScore: z.number().positive().max(1000), weight: z.number().positive().max(100) }).strict()).min(1).max(20) }).strict();
const evaluationBody = z.object({ scores: z.array(z.object({ criterionId: uuid, value: z.number().min(0).max(1000) }).strict()).min(1).max(20), comment: z.string().max(5000).default('') }).strict();

function id(req: Request, name: string) { return uuid.parse(req.params[name]); }
function constraints(event: Event): Constraints { return { min: event.min_team_size, max: event.max_team_size, requiredRoles: event.required_roles, requiredSkills: event.required_skills, requireAvailability: event.require_availability }; }
async function getEvent(tx: Sql, eventId: string, lock = false) {
  const event = (await tx.query<Event>('SELECT * FROM events WHERE id=$1' + (lock ? ' FOR UPDATE' : ''), [eventId])).rows[0];
  ensure(event, 404, 'EVENT_NOT_FOUND', 'Event not found');
  return event;
}
async function getTeam(tx: Sql, eventId: string, teamId: string) {
  const team = (await tx.query<Team>('SELECT * FROM teams WHERE id=$1 AND event_id=$2', [teamId, eventId])).rows[0];
  ensure(team, 404, 'TEAM_NOT_FOUND', 'Team not found in this event');
  return team;
}
async function members(tx: Sql, teamId: string) {
  return (await tx.query<Profile>('SELECT p.* FROM profiles p JOIN memberships m ON m.user_id=p.user_id WHERE m.team_id=$1 ORDER BY p.user_id', [teamId])).rows;
}
async function registered(tx: Sql, eventId: string, userId: string) {
  ensure((await tx.query("SELECT 1 FROM registrations WHERE event_id=$1 AND user_id=$2 AND status='registered'", [eventId, userId])).rowCount, 409, 'NOT_REGISTERED', 'Participant must be registered for this event');
}
async function audit(tx: Sql, req: Request, eventId: string, action: string, details: object) {
  await tx.query('INSERT INTO audit_log(id,actor_id,event_id,action,details) VALUES($1,$2,$3,$4,$5)', [randomUUID(), req.user!.id, eventId, action, JSON.stringify(details)]);
}
async function availableProfiles(tx: Sql, eventId: string) {
  return (await tx.query<Profile>(`SELECT p.* FROM profiles p JOIN registrations r ON p.user_id=r.user_id WHERE r.event_id=$1 AND r.status='registered' AND NOT EXISTS(SELECT 1 FROM memberships m WHERE m.event_id=$1 AND m.user_id=p.user_id) ORDER BY p.user_id`, [eventId])).rows;
}
function fingerprint(event: Event, profiles: Profile[]) {
  return createHash('sha256').update(JSON.stringify({ event, profiles })).digest('hex');
}

export function createApi(db: Database, secret: string, now = () => new Date()) {
  const api = Router();
  let failedLoginWindow = Date.now();
  let loginAttempts = 0;
  const loginLimit: RequestHandler = (_req, res, next) => {
    if (Date.now() - failedLoginWindow > 60000) { loginAttempts = 0; failedLoginWindow = Date.now(); }
    if (++loginAttempts > 100) { res.setHeader('Retry-After', '60'); res.status(429).json({ error: { code: 'RATE_LIMITED', message: 'Too many authentication attempts; retry later' } }); return; }
    next();
  };
  const send = (res: import('express').Response, data: unknown, status = 200) => res.status(status).json(camelCase(data));
  const action = async <T>(req: Request, owner: boolean, fn: (tx: Sql, event: Event) => Promise<T>) => transaction(db, async tx => {
    const event = await getEvent(tx, id(req, 'eventId'), true);
    if (owner) ensure(req.user!.role === 'organizer' && event.owner_id === req.user!.id, 403, 'FORBIDDEN', 'Only the event organizer may perform this action');
    return fn(tx, event);
  });

  api.post('/auth/register', loginLimit, async (req, res) => {
    const body = registerBody.parse(req.body);
    const hash = await hashPassword(body.password);
    const user = await transaction(db, async tx => {
      const user = (await tx.query<User>("INSERT INTO users(id,email,full_name,password_hash,role) VALUES($1,$2,$3,$4,'participant') RETURNING id,email,full_name,role", [randomUUID(), body.email, body.fullName, hash])).rows[0]!;
      await tx.query('INSERT INTO profiles(user_id) VALUES($1)', [user.id]);
      return user;
    });
    send(res, { user, token: signToken(user, secret) }, 201);
  });
  api.post('/auth/login', loginLimit, async (req, res) => {
    const body = loginBody.parse(req.body);
    const record = (await db.query<User & { password_hash: string }>('SELECT * FROM users WHERE email=$1', [body.email])).rows[0];
    ensure(record && await verifyPassword(body.password, record.password_hash), 401, 'INVALID_CREDENTIALS', 'Email or password is incorrect');
    const user: User = { id: record.id, email: record.email, full_name: record.full_name, role: record.role };
    send(res, { user, token: signToken(user, secret) });
  });
  api.get('/events', async (req, res) => {
    const query = z.object({ search: z.string().max(150).optional(), limit: z.coerce.number().int().min(1).max(100).default(50), offset: z.coerce.number().int().min(0).default(0) }).parse(req.query);
    send(res, (await db.query<Event>('SELECT * FROM events WHERE title ILIKE $1 ORDER BY starts_at,id LIMIT $2 OFFSET $3', ['%' + (query.search ?? '') + '%', query.limit, query.offset])).rows);
  });
  api.get('/events/:eventId', async (req, res) => send(res, await getEvent(db, id(req, 'eventId'))));
  api.use(authenticate(db, secret));
  api.get('/auth/me', (req, res) => send(res, req.user));
  api.get('/profile', requireRole('participant'), async (req, res) => send(res, (await db.query<Profile>('SELECT * FROM profiles WHERE user_id=$1', [req.user!.id])).rows[0]));
  api.put('/profile', requireRole('participant'), async (req, res) => {
    const b = profileBody.parse(req.body);
    const profile = await transaction(db, async tx => {
      // Serialize profile changes with proposal run/apply for all registered events.
      await tx.query('SELECT e.id FROM events e JOIN registrations r ON r.event_id=e.id WHERE r.user_id=$1 ORDER BY e.id FOR UPDATE OF e', [req.user!.id]);
      const result = (await tx.query<Profile>('UPDATE profiles SET skills=$2,experience=$3,preferred_roles=$4,interests=$5,availability=$6,matching_opt_in=$7,updated_at=now() WHERE user_id=$1 RETURNING *', [req.user!.id, JSON.stringify(b.skills), b.experience, JSON.stringify(b.preferredRoles), JSON.stringify(b.interests), JSON.stringify(b.availability), b.matchingOptIn])).rows[0];
      const readyTeams = (await tx.query<Team>("SELECT t.* FROM teams t JOIN memberships m ON m.team_id=t.id WHERE m.user_id=$1 AND t.status='ready'", [req.user!.id])).rows;
      for (const team of readyTeams) ensure(validTeam(await members(tx, team.id), constraints(await getEvent(tx, team.event_id))), 409, 'PROFILE_TEAM_CONFLICT', 'Profile changes would invalidate a ready team');
      await tx.query("UPDATE teams SET explanation='{}' WHERE id IN (SELECT team_id FROM memberships WHERE user_id=$1 UNION SELECT team_id FROM invitations WHERE user_id=$1 AND status='pending')", [req.user!.id]);
      return result;
    });
    send(res, profile);
  });
  api.post('/events', requireRole('organizer'), async (req, res) => {
    const b = eventBody.parse(req.body);
    const event = (await db.query<Event>('INSERT INTO events(id,owner_id,title,description,rules,starts_at,ends_at,registration_deadline,submission_deadline,timezone,min_team_size,max_team_size,required_roles,required_skills,require_availability) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING *', [randomUUID(), req.user!.id, b.title, b.description, b.rules, b.startsAt, b.endsAt, b.registrationDeadline, b.submissionDeadline, b.timezone, b.minTeamSize, b.maxTeamSize, JSON.stringify(b.requiredRoles), JSON.stringify(b.requiredSkills), b.requireAvailability])).rows[0];
    send(res, event, 201);
  });
  api.put('/events/:eventId', requireRole('organizer'), async (req, res) => {
    const b = eventBody.parse(req.body);
    send(res, await action(req, true, async (tx, event) => {
      const nextConstraints: Constraints = { min: b.minTeamSize, max: b.maxTeamSize, requiredRoles: b.requiredRoles, requiredSkills: b.requiredSkills, requireAvailability: b.requireAvailability };
      for (const team of (await tx.query<Team>('SELECT * FROM teams WHERE event_id=$1', [event.id])).rows) ensure(validTeam(await members(tx, team.id), nextConstraints, team.status === 'ready'), 409, 'INVALID_EXISTING_TEAM', 'New constraints invalidate an existing team');
      return (await tx.query<Event>('UPDATE events SET title=$2,description=$3,rules=$4,starts_at=$5,ends_at=$6,registration_deadline=$7,submission_deadline=$8,timezone=$9,min_team_size=$10,max_team_size=$11,required_roles=$12,required_skills=$13,require_availability=$14 WHERE id=$1 RETURNING *', [event.id, b.title, b.description, b.rules, b.startsAt, b.endsAt, b.registrationDeadline, b.submissionDeadline, b.timezone, b.minTeamSize, b.maxTeamSize, JSON.stringify(b.requiredRoles), JSON.stringify(b.requiredSkills), b.requireAvailability])).rows[0];
    }));
  });
  api.post('/events/:eventId/registrations', requireRole('participant'), async (req, res) => {
    send(res, await action(req, false, async (tx, event) => {
      ensure(now() <= event.registration_deadline, 409, 'REGISTRATION_CLOSED', 'Registration deadline has passed');
      return (await tx.query('INSERT INTO registrations(event_id,user_id) VALUES($1,$2) RETURNING *', [event.id, req.user!.id])).rows[0];
    }), 201);
  });
  api.get('/events/:eventId/registrations/me', requireRole('participant'), async (req, res) => {
    const registration = (await db.query('SELECT * FROM registrations WHERE event_id=$1 AND user_id=$2', [id(req, 'eventId'), req.user!.id])).rows[0];
    ensure(registration, 404, 'REGISTRATION_NOT_FOUND', 'Registration not found'); send(res, registration);
  });
  api.get('/events/:eventId/registrations', requireRole('organizer'), async (req, res) => {
    const filters = z.object({ skill: z.string().max(80).optional(), role: z.string().max(80).optional() }).parse(req.query);
    send(res, await action(req, true, async (tx, e) => (await tx.query('SELECT r.*,u.full_name,p.skills,p.experience,p.preferred_roles,p.interests,p.availability,p.matching_opt_in FROM registrations r JOIN users u ON u.id=r.user_id JOIN profiles p ON p.user_id=r.user_id WHERE r.event_id=$1 AND ($2::text IS NULL OR p.skills ? $2) AND ($3::text IS NULL OR p.preferred_roles ? $3) ORDER BY r.user_id', [e.id, filters.skill?.toLowerCase() ?? null, filters.role?.toLowerCase() ?? null])).rows));
  });
  api.post('/events/:eventId/teams', requireRole('participant'), async (req, res) => {
    const b = z.object({ name: z.string().trim().min(2).max(100) }).strict().parse(req.body);
    send(res, await action(req, false, async (tx, e) => {
      await registered(tx, e.id, req.user!.id);
      const team = (await tx.query<Team>('INSERT INTO teams(id,event_id,captain_id,name) VALUES($1,$2,$3,$4) RETURNING *', [randomUUID(), e.id, req.user!.id, b.name])).rows[0]!;
      await tx.query('INSERT INTO memberships(event_id,user_id,team_id) VALUES($1,$2,$3)', [e.id, req.user!.id, team.id]);
      await audit(tx, req, e.id, 'team.created', { teamId: team.id }); return team;
    }), 201);
  });
  api.get('/events/:eventId/teams', async (req, res) => {
    send(res, await action(req, false, async (tx, e) => {
      if (req.user!.id !== e.owner_id) await registered(tx, e.id, req.user!.id);
      return (await tx.query('SELECT t.*,COALESCE(jsonb_agg(jsonb_build_object(\'user_id\',u.id,\'full_name\',u.full_name,\'preferred_roles\',p.preferred_roles)) FILTER(WHERE u.id IS NOT NULL),\'[]\') AS members FROM teams t LEFT JOIN memberships m ON m.team_id=t.id LEFT JOIN users u ON u.id=m.user_id LEFT JOIN profiles p ON p.user_id=u.id WHERE t.event_id=$1 AND ($2::boolean OR EXISTS(SELECT 1 FROM memberships own WHERE own.team_id=t.id AND own.user_id=$3) OR EXISTS(SELECT 1 FROM invitations inv WHERE inv.team_id=t.id AND inv.user_id=$3 AND inv.status=\'pending\')) GROUP BY t.id ORDER BY t.id', [e.id, req.user!.id === e.owner_id, req.user!.id])).rows;
    }));
  });
  api.post('/events/:eventId/teams/:teamId/invitations', async (req, res) => {
    const b = z.object({ userId: uuid }).strict().parse(req.body);
    send(res, await action(req, false, async (tx, e) => {
      const team = await getTeam(tx, e.id, id(req, 'teamId'));
      ensure(req.user!.id === e.owner_id || (req.user!.id === team.captain_id && (await tx.query('SELECT 1 FROM memberships WHERE team_id=$1 AND user_id=$2', [team.id, req.user!.id])).rowCount), 403, 'FORBIDDEN', 'Only organizer or confirmed captain may invite');
      ensure(team.status === 'draft', 409, 'TEAM_FINALIZED', 'Ready team cannot accept new invitations');
      await registered(tx, e.id, b.userId);
      ensure(!(await tx.query('SELECT 1 FROM memberships WHERE event_id=$1 AND user_id=$2', [e.id, b.userId])).rowCount, 409, 'ALREADY_IN_TEAM', 'Participant already belongs to a team');
      ensure((await members(tx, team.id)).length < e.max_team_size, 409, 'TEAM_FULL', 'Team has reached its maximum size');
      return (await tx.query('INSERT INTO invitations(id,event_id,team_id,user_id) VALUES($1,$2,$3,$4) RETURNING *', [randomUUID(), e.id, team.id, b.userId])).rows[0];
    }), 201);
  });
  api.get('/invitations', requireRole('participant'), async (req, res) => send(res, (await db.query('SELECT i.*,t.name AS team_name,t.explanation FROM invitations i JOIN teams t ON t.id=i.team_id WHERE i.user_id=$1 ORDER BY i.id', [req.user!.id])).rows));
  api.post('/events/:eventId/invitations/:invitationId/respond', requireRole('participant'), async (req, res) => {
    const b = z.object({ decision: z.enum(['accept', 'decline']) }).strict().parse(req.body);
    send(res, await action(req, false, async (tx, e) => {
      const invite = (await tx.query<{ id: string; team_id: string; user_id: string; status: string }>('SELECT * FROM invitations WHERE id=$1 AND event_id=$2', [id(req, 'invitationId'), e.id])).rows[0];
      ensure(invite, 404, 'INVITATION_NOT_FOUND', 'Invitation not found');
      ensure(invite.user_id === req.user!.id, 403, 'FORBIDDEN', 'Invitation belongs to another participant');
      ensure(invite.status === 'pending', 409, 'INVITATION_RESOLVED', 'Invitation has already been answered');
      if (b.decision === 'accept') {
        const team = await getTeam(tx, e.id, invite.team_id);
        ensure(team.status === 'draft', 409, 'TEAM_FINALIZED', 'Team is already ready');
        await registered(tx, e.id, req.user!.id);
        const profile = (await tx.query<Profile>('SELECT * FROM profiles WHERE user_id=$1', [req.user!.id])).rows[0]!;
        ensure(validTeam([...await members(tx, team.id), profile], constraints(e), false), 409, 'INVALID_TEAM', 'Team capacity or availability constraint would be broken');
        await tx.query('INSERT INTO memberships(event_id,user_id,team_id) VALUES($1,$2,$3)', [e.id, req.user!.id, team.id]);
        await tx.query("UPDATE invitations SET status='cancelled' WHERE event_id=$1 AND user_id=$2 AND id<>$3 AND status='pending'", [e.id, req.user!.id, invite.id]);
      }
      const result = (await tx.query("UPDATE invitations SET status=$2,responded_at=now() WHERE id=$1 RETURNING *", [invite.id, b.decision === 'accept' ? 'accepted' : 'declined'])).rows[0];
      await audit(tx, req, e.id, 'invitation.' + b.decision, { invitationId: invite.id }); return result;
    }));
  });
  api.post('/events/:eventId/teams/:teamId/finalize', async (req, res) => send(res, await action(req, false, async (tx, e) => {
    const team = await getTeam(tx, e.id, id(req, 'teamId'));
    ensure(req.user!.id === e.owner_id || (req.user!.id === team.captain_id && (await tx.query('SELECT 1 FROM memberships WHERE team_id=$1 AND user_id=$2', [team.id, req.user!.id])).rowCount), 403, 'FORBIDDEN', 'Only organizer or confirmed captain can finalize');
    const roster = await members(tx, team.id);
    ensure(validTeam(roster, constraints(e)), 409, 'INVALID_TEAM', 'Minimum/maximum size, required roles or availability constraint is not satisfied');
    if (!roster.some(p => p.user_id === team.captain_id)) await tx.query('UPDATE teams SET captain_id=$2 WHERE id=$1', [team.id, roster[0]!.user_id]);
    await tx.query("UPDATE invitations SET status='cancelled' WHERE team_id=$1 AND status='pending'", [team.id]);
    await audit(tx, req, e.id, 'team.finalized', { teamId: team.id });
    return (await tx.query("UPDATE teams SET status='ready' WHERE id=$1 RETURNING *", [team.id])).rows[0];
  })));
  api.post('/events/:eventId/team-moves', requireRole('organizer'), async (req, res) => {
    const b = z.object({ userId: uuid, targetTeamId: uuid }).strict().parse(req.body);
    send(res, await action(req, true, async (tx, e) => {
      const membership = (await tx.query<{ team_id: string }>('SELECT team_id FROM memberships WHERE event_id=$1 AND user_id=$2', [e.id, b.userId])).rows[0];
      ensure(membership && membership.team_id !== b.targetTeamId, 409, 'INVALID_MOVE', 'Participant must belong to a different team');
      const source = await getTeam(tx, e.id, membership.team_id), target = await getTeam(tx, e.id, b.targetTeamId);
      ensure(!(await tx.query('SELECT 1 FROM submissions WHERE team_id IN ($1,$2)', [source.id, target.id])).rowCount, 409, 'SUBMITTED_TEAM', 'Cannot move participants after submission');
      const from = await members(tx, source.id), to = await members(tx, target.id), person = from.find(p => p.user_id === b.userId)!;
      ensure(validTeam(from.filter(p => p.user_id !== b.userId), constraints(e)) && validTeam([...to, person], constraints(e)), 409, 'INVALID_MOVE', 'Move would break source or target team constraints');
      await tx.query('UPDATE memberships SET team_id=$3,joined_at=now() WHERE event_id=$1 AND user_id=$2', [e.id, b.userId, target.id]);
      await tx.query("UPDATE teams SET explanation='{}' WHERE id IN ($1,$2)", [source.id, target.id]);
      if (source.captain_id === b.userId) await tx.query('UPDATE teams SET captain_id=$2 WHERE id=$1', [source.id, from.find(p => p.user_id !== b.userId)!.user_id]);
      await audit(tx, req, e.id, 'team.member_moved', b); return { moved: true };
    }));
  });
  api.post('/events/:eventId/matching', requireRole('organizer'), async (req, res) => {
    const b = matchingBody.parse(req.body);
    send(res, await action(req, true, async (tx, e) => {
      ensure(b.minTeamSize >= e.min_team_size && b.maxTeamSize <= e.max_team_size, 409, 'CONSTRAINT_MISMATCH', 'Team size must be within the event limits');
      const profiles = await availableProfiles(tx, e.id);
      const result = formTeams(profiles, { ...constraints(e), min: b.minTeamSize, max: b.maxTeamSize }, b.strategy, b.weights ?? defaultWeights);
      const proposalId = randomUUID();
      await tx.query('INSERT INTO proposals(id,event_id,strategy,result,fingerprint) VALUES($1,$2,$3,$4,$5)', [proposalId, e.id, b.strategy, JSON.stringify(result), fingerprint(e, profiles)]);
      await audit(tx, req, e.id, 'matching.proposed', { proposalId }); return { id: proposalId, status: 'proposed', ...result };
    }), 201);
  });
  api.get('/events/:eventId/proposals', requireRole('organizer'), async (req, res) => send(res, await action(req, true, async (tx, e) => (await tx.query('SELECT id,event_id,status,strategy,result,created_at FROM proposals WHERE event_id=$1 ORDER BY created_at,id', [e.id])).rows)));
  api.post('/events/:eventId/proposals/:proposalId/:operation', requireRole('organizer'), async (req, res) => {
    const operation = z.enum(['apply', 'discard']).parse(req.params.operation);
    send(res, await action(req, true, async (tx, e) => {
      const proposal = (await tx.query<{ id: string; status: string; result: MatchingResult; fingerprint: string }>('SELECT * FROM proposals WHERE id=$1 AND event_id=$2', [id(req, 'proposalId'), e.id])).rows[0];
      ensure(proposal, 404, 'PROPOSAL_NOT_FOUND', 'Proposal not found');
      ensure(proposal.status === 'proposed', 409, 'PROPOSAL_RESOLVED', 'Only proposed proposals can be applied or discarded');
      if (operation === 'apply') {
        const profiles = await availableProfiles(tx, e.id);
        ensure(proposal.fingerprint === fingerprint(e, profiles), 409, 'STALE_PROPOSAL', 'Profiles, event constraints or team memberships changed; run matching again');
        for (const [index, suggested] of proposal.result.teams.entries()) {
          const teamProfiles = suggested.members.map(userId => profiles.find(p => p.user_id === userId)!);
          ensure(teamProfiles.every(Boolean) && validTeam(teamProfiles, constraints(e)), 409, 'INVALID_PROPOSAL', 'Proposed team is no longer valid');
          const teamId = randomUUID();
          await tx.query('INSERT INTO teams(id,event_id,captain_id,name,explanation) VALUES($1,$2,$3,$4,$5)', [teamId, e.id, suggested.members[0], 'Suggested team ' + (index + 1), JSON.stringify({ criteria: suggested.criteria, score: suggested.score, weights: proposal.result.weights, strategy: proposal.result.strategy })]);
          for (const userId of suggested.members) await tx.query('INSERT INTO invitations(id,event_id,team_id,user_id) VALUES($1,$2,$3,$4)', [randomUUID(), e.id, teamId, userId]);
        }
      }
      await audit(tx, req, e.id, 'proposal.' + operation, { proposalId: proposal.id });
      return (await tx.query('UPDATE proposals SET status=$2 WHERE id=$1 RETURNING id,status', [proposal.id, operation === 'apply' ? 'applied' : 'discarded'])).rows[0];
    }));
  });
  api.post('/events/:eventId/teams/:teamId/submission', requireRole('participant'), async (req, res) => {
    const b = submissionBody.parse(req.body);
    send(res, await action(req, false, async (tx, e) => {
      const team = await getTeam(tx, e.id, id(req, 'teamId'));
      ensure((await tx.query('SELECT 1 FROM memberships WHERE team_id=$1 AND user_id=$2', [team.id, req.user!.id])).rowCount, 403, 'FORBIDDEN', 'Only a team member can submit');
      ensure(team.status === 'ready' && validTeam(await members(tx, team.id), constraints(e)), 409, 'TEAM_NOT_READY', 'Finalize a valid team before submitting');
      ensure(now() <= e.submission_deadline, 409, 'SUBMISSION_CLOSED', 'Submission deadline has passed');
      const result = (await tx.query('INSERT INTO submissions(id,event_id,team_id,title,repository_url,demo_url,submitted_at) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(team_id) DO UPDATE SET title=excluded.title,repository_url=excluded.repository_url,demo_url=excluded.demo_url,submitted_at=excluded.submitted_at RETURNING *', [randomUUID(), e.id, team.id, b.title, b.repositoryUrl, b.demoUrl, now()])).rows[0];
      ensure(!(await tx.query('SELECT 1 FROM judge_assignments WHERE submission_id=$1', [result.id])).rowCount, 409, 'JUDGING_STARTED', 'Submissions assigned for judging cannot be edited');
      await audit(tx, req, e.id, 'submission.saved', { teamId: team.id }); return result;
    }), 201);
  });
  api.get('/events/:eventId/submissions', requireRole('organizer'), async (req, res) => send(res, await action(req, true, async (tx, e) => (await tx.query('SELECT * FROM submissions WHERE event_id=$1 ORDER BY submitted_at,id', [e.id])).rows)));
  api.get('/events/:eventId/rubric', async (req, res) => {
    const eventId = id(req, 'eventId');
    const e = await getEvent(db, eventId);
    ensure(req.user!.id === e.owner_id || (await db.query('SELECT 1 FROM judge_assignments WHERE event_id=$1 AND judge_id=$2', [eventId, req.user!.id])).rowCount, 403, 'FORBIDDEN', 'Only organizer or assigned judge can view this rubric');
    send(res, (await db.query('SELECT * FROM rubric_criteria WHERE event_id=$1 ORDER BY id', [eventId])).rows);
  });
  api.put('/events/:eventId/rubric', requireRole('organizer'), async (req, res) => {
    const b = rubricBody.parse(req.body);
    ensure(new Set(b.criteria.map(c => c.name.toLowerCase())).size === b.criteria.length, 400, 'DUPLICATE_CRITERIA', 'Criterion names must be unique');
    send(res, await action(req, true, async (tx, e) => {
      ensure(!(await tx.query('SELECT 1 FROM judge_assignments WHERE event_id=$1', [e.id])).rowCount, 409, 'RUBRIC_LOCKED', 'Rubric is locked after the first judge assignment');
      await tx.query('DELETE FROM rubric_criteria WHERE event_id=$1', [e.id]);
      for (const c of b.criteria) await tx.query('INSERT INTO rubric_criteria(id,event_id,name,max_score,weight) VALUES($1,$2,$3,$4,$5)', [randomUUID(), e.id, c.name, c.maxScore, c.weight]);
      return (await tx.query('SELECT * FROM rubric_criteria WHERE event_id=$1 ORDER BY id', [e.id])).rows;
    }));
  });
  api.post('/events/:eventId/judge-assignments', requireRole('organizer'), async (req, res) => {
    const b = z.object({ judgeId: uuid, submissionId: uuid }).strict().parse(req.body);
    send(res, await action(req, true, async (tx, e) => {
      ensure((await tx.query("SELECT 1 FROM users WHERE id=$1 AND role='judge'", [b.judgeId])).rowCount, 400, 'NOT_A_JUDGE', 'Selected account is not a judge');
      ensure((await tx.query('SELECT 1 FROM submissions WHERE id=$1 AND event_id=$2', [b.submissionId, e.id])).rowCount, 404, 'SUBMISSION_NOT_FOUND', 'Submission not found in event');
      ensure((await tx.query('SELECT 1 FROM rubric_criteria WHERE event_id=$1', [e.id])).rowCount, 409, 'RUBRIC_REQUIRED', 'Create rubric before assigning judges');
      return (await tx.query('INSERT INTO judge_assignments(event_id,submission_id,judge_id) VALUES($1,$2,$3) RETURNING *', [e.id, b.submissionId, b.judgeId])).rows[0];
    }), 201);
  });
  api.get('/judging/assignments', requireRole('judge'), async (req, res) => send(res, (await db.query('SELECT s.*,a.judge_id,e.title AS event_title FROM judge_assignments a JOIN submissions s ON s.id=a.submission_id JOIN events e ON e.id=a.event_id WHERE a.judge_id=$1 ORDER BY s.id', [req.user!.id])).rows));
  api.put('/events/:eventId/submissions/:submissionId/evaluation', requireRole('judge'), async (req, res) => {
    const b = evaluationBody.parse(req.body);
    send(res, await action(req, false, async (tx, e) => {
      const submissionId = id(req, 'submissionId');
      ensure((await tx.query('SELECT 1 FROM judge_assignments WHERE event_id=$1 AND submission_id=$2 AND judge_id=$3', [e.id, submissionId, req.user!.id])).rowCount, 403, 'FORBIDDEN', 'Judge is not assigned to this submission');
      const criteria = (await tx.query<{ id: string; max_score: string }>('SELECT * FROM rubric_criteria WHERE event_id=$1', [e.id])).rows;
      ensure(new Set(b.scores.map(s => s.criterionId)).size === b.scores.length && b.scores.length === criteria.length && b.scores.every(s => criteria.some(c => c.id === s.criterionId && s.value <= Number(c.max_score))), 400, 'INVALID_SCORES', 'Provide every rubric criterion exactly once, within its score range');
      await tx.query('INSERT INTO evaluations(event_id,submission_id,judge_id,comment) VALUES($1,$2,$3,$4) ON CONFLICT(submission_id,judge_id) DO UPDATE SET comment=excluded.comment,submitted_at=now()', [e.id, submissionId, req.user!.id, b.comment]);
      await tx.query('DELETE FROM scores WHERE submission_id=$1 AND judge_id=$2', [submissionId, req.user!.id]);
      for (const score of b.scores) await tx.query('INSERT INTO scores(event_id,submission_id,judge_id,criterion_id,value) VALUES($1,$2,$3,$4,$5)', [e.id, submissionId, req.user!.id, score.criterionId, score.value]);
      await audit(tx, req, e.id, 'evaluation.saved', { submissionId }); return { saved: true };
    }));
  });
  api.get('/events/:eventId/results', requireRole('organizer'), async (req, res) => send(res, await action(req, true, async (tx, e) => {
    return (await tx.query(`WITH totals AS (
      SELECT s.submission_id,s.judge_id,100*sum(s.value/c.max_score*c.weight)/sum(c.weight) AS total
      FROM scores s JOIN rubric_criteria c ON c.id=s.criterion_id WHERE s.event_id=$1 GROUP BY s.submission_id,s.judge_id
    ), aggregated AS (
      SELECT sub.id,sub.title,sub.team_id,(SELECT count(*)::int FROM judge_assignments a WHERE a.submission_id=sub.id) AS assigned_judges,
      count(t.judge_id)::int AS completed_judges,avg(t.total)::float8 AS score
      FROM submissions sub LEFT JOIN totals t ON t.submission_id=sub.id WHERE sub.event_id=$1 GROUP BY sub.id
    ) SELECT *,CASE WHEN assigned_judges>0 AND completed_judges=assigned_judges THEN dense_rank() OVER(ORDER BY CASE WHEN assigned_judges>0 AND completed_judges=assigned_judges THEN score END DESC NULLS LAST) END::int AS rank
    FROM aggregated ORDER BY rank NULLS LAST,id`, [e.id])).rows;
  })));
  return api;
}
