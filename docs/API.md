# Backend API contract (implementation draft)

Base URL: `http://127.0.0.1:4000/api`. Request/response keys are camelCase. Responses contain the object/array directly, without a data envelope. Dates are ISO 8601 strings. PostgreSQL numeric rubric values are serialized as strings; final normalized leaderboard scores are numbers.

This is the implemented contract for review under DEMO-43/47. It has not been confirmed by Alisher/Elkham. Examples show representative returned fields, not live data.

Protected requests use `Authorization: Bearer <token>`. Role and event permissions are checked against current database records. Public signup creates participants only. Operator role provisioning uses `npm run users:set-role -- email role`; there is no public privilege-escalation endpoint.

## Frontend and Postman handoff

The Next.js frontend reads `NEXT_PUBLIC_API_BASE_URL` in its Axios client. Its `.env.example` uses `http://127.0.0.1:4000/api`. Use that value in the frontend's local environment, then restart Next.js if the value changes.

Set the backend's `CORS_ORIGIN` to the exact origin where Next.js is running. For example, use `http://localhost:3000` when the frontend is open at that address. If you open it at `http://127.0.0.1:3000`, use that origin instead. Restart the backend after changing CORS settings.

Check `GET /api/ready` first. Then create a participant account, sign in, open the profile, and save a change. Reload the page to check persistence. The profile editor preserves the existing availability and matching opt-in fields. To prepare a profile for a matching test, set both fields in `PUT /api/profile` using Postman or Insomnia and use availability labels shared by the test participants.

Import both files from [postman/](../postman/), select the local environment, and check `GET /health` and `GET /ready`. Set `email` and `password` for a local test account. Register or log in to save its bearer token in the selected environment. To switch between participant, organizer and judge, log in with the corresponding account. Set IDs from successful responses before sending dependent requests. The collection includes all 33 operations, with example responses and access requirements. Keep credentials and tokens local to your Postman instance. For Insomnia, import [HackMatch.insomnia.json](../insomnia/HackMatch.insomnia.json); it has the same 33 requests and keeps variables in the base environment.

Event examples use fixed sample dates. Update all four dates together as needed. An organizer creates an event, participants update their profiles and register, and the organizer runs the matching proposal. After applying a proposal, participants accept invitations and the captain finalizes the team. Submissions, rubric, judge assignments and scores follow.

## Endpoint index

| Method | Path | Access |
| --- | --- | --- |
| GET | `/health` | public |
| GET | `/ready` | public |
| POST | `/auth/register` | public |
| POST | `/auth/login` | public |
| GET | `/auth/me` | authenticated |
| GET | `/profile` | participant |
| PUT | `/profile` | participant |
| GET | `/events` | public |
| GET | `/events/:eventId` | public |
| POST | `/events` | organizer |
| PUT | `/events/:eventId` | event owner |
| POST | `/events/:eventId/registrations` | participant |
| GET | `/events/:eventId/registrations/me` | participant |
| GET | `/events/:eventId/registrations` | event owner |
| POST | `/events/:eventId/teams` | registered participant |
| GET | `/events/:eventId/teams` | event owner or registered participant (own/invited teams) |
| POST | `/events/:eventId/teams/:teamId/invitations` | event owner or confirmed captain |
| GET | `/invitations` | participant |
| POST | `/events/:eventId/invitations/:invitationId/respond` | invited participant |
| POST | `/events/:eventId/teams/:teamId/finalize` | event owner or confirmed captain |
| POST | `/events/:eventId/team-moves` | event owner |
| POST | `/events/:eventId/matching` | event owner |
| GET | `/events/:eventId/proposals` | event owner |
| POST | `/events/:eventId/proposals/:proposalId/apply` | event owner |
| POST | `/events/:eventId/proposals/:proposalId/discard` | event owner |
| POST | `/events/:eventId/teams/:teamId/submission` | confirmed ready team member |
| GET | `/events/:eventId/submissions` | event owner |
| GET | `/events/:eventId/rubric` | event owner or assigned judge |
| PUT | `/events/:eventId/rubric` | event owner |
| POST | `/events/:eventId/judge-assignments` | event owner |
| GET | `/judging/assignments` | judge |
| PUT | `/events/:eventId/submissions/:submissionId/evaluation` | assigned judge |
| GET | `/events/:eventId/results` | event owner |

## Validation and errors

Strict request objects reject unknown fields. UUIDs are validated; labels are normalized to lowercase, trimmed, unique and limited to 50 entries. Experience is integer years 0–30. Availability uses explicit shared slot labels agreed per event; profile input has no arbitrary executable content.

Errors: `{"error":{"code":"VALIDATION_ERROR","message":"Request validation failed","details":[{"path":"email","message":"Invalid email address"}]}}`. HTTP 400 validation/reference, 401 missing/invalid auth, 403 role/owner/assignment, 404 missing entity, 409 duplicate/constraint/stale state/deadline, 429 authentication rate limit, 500 safe internal error. Health-only mode returns 503 for readiness.

Event list supports `search`, `limit` (1–100, default50), `offset`. Organizer registrations support `skill` and `role` query filters. Authentication accepts at most100 requests/minute per application instance; production deployment should add an ingress/IP limiter.

## Business rules requiring team review

- Team draft may have fewer than minimum members. Finalize enforces min/max, distinct required roles and shared availability; each member fills at most one required role. Ready teams reject new invitations. Pending invitations do not reserve capacity; concurrent acceptance is serialized by the event row lock. Only accepted memberships count.
- Profile updates cannot invalidate ready teams. Manual moves validate both teams atomically and transfer a moving captain to a remaining member; teams with submissions cannot be changed.
- Matching excludes every existing accepted membership (including draft), requires opt-in and complete skills/roles/interests/availability. Run stores a proposal but creates no team. Apply creates draft teams and in-app invitations; participants must accept. No external email service is used. A changed event/profile/member pool makes a proposal stale.
- Each matching run takes its own `minTeamSize`/`maxTeamSize` within the event limits (`409 CONSTRAINT_MISMATCH` otherwise). Finalize still checks the event limits. Weighted matching preserves the baseline assignment count; explanations are criteria scores, not probabilities of team success.
- Exact registration/submission deadline is accepted; any later instant is rejected using server time. Submission links may be updated until deadline, unless judging assignments already exist.
- Rubric locks once a judge is assigned. Every criterion is required exactly once; scores may be updated by the assigned judge. Per-judge total =100 * sum(value/maxScore*weight)/sum(weight). Final score is the mean of completed judges; rank remains null until every assigned judge has scored. Ties share a dense rank; ID provides stable display ordering. Organizer-only results are not automatically published to participants.

## Examples for every endpoint

### GET /health

Access: public.

Request: `GET {{baseUrl}}/health`

Example HTTP 200:

```json
{
  "status": "ok"
}
```

### GET /ready

Access: public.

Request: `GET {{baseUrl}}/ready`

Example HTTP 200:

```json
{
  "status": "ready"
}
```

### POST /auth/register

Access: public.

Request: `POST {{baseUrl}}/auth/register`

```json
{
  "email": "participant@example.test",
  "password": "{{password}}",
  "fullName": "Demo Participant"
}
```

Example HTTP 201:

```json
{
  "user": {
    "id": "00000000-0000-4000-8000-000000000001",
    "email": "participant@example.test",
    "fullName": "Demo Participant",
    "role": "participant"
  },
  "token": "<access token>"
}
```

### POST /auth/login

Access: public.

Request: `POST {{baseUrl}}/auth/login`

```json
{
  "email": "participant@example.test",
  "password": "{{password}}"
}
```

Example HTTP 200:

```json
{
  "user": {
    "id": "00000000-0000-4000-8000-000000000001",
    "email": "participant@example.test",
    "fullName": "Demo Participant",
    "role": "participant"
  },
  "token": "<access token>"
}
```

### GET /auth/me

Access: authenticated.

Request: `GET {{baseUrl}}/auth/me`

Example HTTP 200:

```json
{
  "id": "00000000-0000-4000-8000-000000000001",
  "email": "participant@example.test",
  "fullName": "Demo Participant",
  "role": "participant"
}
```

### GET /profile

Access: participant.

Request: `GET {{baseUrl}}/profile`

Example HTTP 200:

```json
{
  "userId": "00000000-0000-4000-8000-000000000001",
  "skills": [
    "node",
    "sql"
  ],
  "experience": 2,
  "preferredRoles": [
    "backend",
    "frontend"
  ],
  "interests": [
    "education"
  ],
  "availability": [
    "day-1"
  ],
  "matchingOptIn": true
}
```

### PUT /profile

Access: participant.

Request: `PUT {{baseUrl}}/profile`

```json
{
  "skills": [
    "node",
    "sql"
  ],
  "experience": 2,
  "preferredRoles": [
    "backend",
    "frontend"
  ],
  "interests": [
    "education"
  ],
  "availability": [
    "day-1"
  ],
  "matchingOptIn": true
}
```

Example HTTP 200:

```json
{
  "userId": "00000000-0000-4000-8000-000000000001",
  "skills": [
    "node",
    "sql"
  ],
  "experience": 2,
  "preferredRoles": [
    "backend",
    "frontend"
  ],
  "interests": [
    "education"
  ],
  "availability": [
    "day-1"
  ],
  "matchingOptIn": true
}
```

### GET /events

Access: public.

Request: `GET {{baseUrl}}/events`

Example HTTP 200:

```json
[
  {
    "id": "00000000-0000-4000-8000-000000000001",
    "ownerId": "00000000-0000-4000-8000-000000000001",
    "title": "Student Hackathon",
    "description": "Demo event",
    "rules": "Submit before deadline",
    "startsAt": "2030-01-10T00:00:00Z",
    "endsAt": "2030-01-12T00:00:00Z",
    "registrationDeadline": "2030-01-05T00:00:00Z",
    "submissionDeadline": "2030-01-12T00:00:00Z",
    "timezone": "Asia/Bishkek",
    "minTeamSize": 2,
    "maxTeamSize": 3,
    "requiredRoles": [
      "backend",
      "frontend"
    ],
    "requiredSkills": [
      "node",
      "react"
    ],
    "requireAvailability": true
  }
]
```

### GET /events/:eventId

Access: public.

Request: `GET {{baseUrl}}/events/:eventId`

Example HTTP 200:

```json
{
  "id": "00000000-0000-4000-8000-000000000001",
  "ownerId": "00000000-0000-4000-8000-000000000001",
  "title": "Student Hackathon",
  "description": "Demo event",
  "rules": "Submit before deadline",
  "startsAt": "2030-01-10T00:00:00Z",
  "endsAt": "2030-01-12T00:00:00Z",
  "registrationDeadline": "2030-01-05T00:00:00Z",
  "submissionDeadline": "2030-01-12T00:00:00Z",
  "timezone": "Asia/Bishkek",
  "minTeamSize": 2,
  "maxTeamSize": 3,
  "requiredRoles": [
    "backend",
    "frontend"
  ],
  "requiredSkills": [
    "node",
    "react"
  ],
  "requireAvailability": true
}
```

### POST /events

Access: organizer.

Request: `POST {{baseUrl}}/events`

```json
{
  "title": "Student Hackathon",
  "description": "Demo event",
  "rules": "Submit before deadline",
  "startsAt": "2030-01-10T00:00:00Z",
  "endsAt": "2030-01-12T00:00:00Z",
  "registrationDeadline": "2030-01-05T00:00:00Z",
  "submissionDeadline": "2030-01-12T00:00:00Z",
  "timezone": "Asia/Bishkek",
  "minTeamSize": 2,
  "maxTeamSize": 3,
  "requiredRoles": [
    "backend",
    "frontend"
  ],
  "requiredSkills": [
    "node",
    "react"
  ],
  "requireAvailability": true
}
```

Example HTTP 201:

```json
{
  "id": "00000000-0000-4000-8000-000000000001",
  "ownerId": "00000000-0000-4000-8000-000000000001",
  "title": "Student Hackathon",
  "description": "Demo event",
  "rules": "Submit before deadline",
  "startsAt": "2030-01-10T00:00:00Z",
  "endsAt": "2030-01-12T00:00:00Z",
  "registrationDeadline": "2030-01-05T00:00:00Z",
  "submissionDeadline": "2030-01-12T00:00:00Z",
  "timezone": "Asia/Bishkek",
  "minTeamSize": 2,
  "maxTeamSize": 3,
  "requiredRoles": [
    "backend",
    "frontend"
  ],
  "requiredSkills": [
    "node",
    "react"
  ],
  "requireAvailability": true
}
```

### PUT /events/:eventId

Access: event owner.

Request: `PUT {{baseUrl}}/events/:eventId`

```json
{
  "title": "Student Hackathon",
  "description": "Demo event",
  "rules": "Submit before deadline",
  "startsAt": "2030-01-10T00:00:00Z",
  "endsAt": "2030-01-12T00:00:00Z",
  "registrationDeadline": "2030-01-05T00:00:00Z",
  "submissionDeadline": "2030-01-12T00:00:00Z",
  "timezone": "Asia/Bishkek",
  "minTeamSize": 2,
  "maxTeamSize": 3,
  "requiredRoles": [
    "backend",
    "frontend"
  ],
  "requiredSkills": [
    "node",
    "react"
  ],
  "requireAvailability": true
}
```

Example HTTP 200:

```json
{
  "id": "00000000-0000-4000-8000-000000000001",
  "ownerId": "00000000-0000-4000-8000-000000000001",
  "title": "Student Hackathon",
  "description": "Demo event",
  "rules": "Submit before deadline",
  "startsAt": "2030-01-10T00:00:00Z",
  "endsAt": "2030-01-12T00:00:00Z",
  "registrationDeadline": "2030-01-05T00:00:00Z",
  "submissionDeadline": "2030-01-12T00:00:00Z",
  "timezone": "Asia/Bishkek",
  "minTeamSize": 2,
  "maxTeamSize": 3,
  "requiredRoles": [
    "backend",
    "frontend"
  ],
  "requiredSkills": [
    "node",
    "react"
  ],
  "requireAvailability": true
}
```

### POST /events/:eventId/registrations

Access: participant.

Request: `POST {{baseUrl}}/events/:eventId/registrations`

```json
{}
```

Example HTTP 201:

```json
{
  "eventId": "00000000-0000-4000-8000-000000000001",
  "userId": "00000000-0000-4000-8000-000000000001",
  "status": "registered"
}
```

### GET /events/:eventId/registrations/me

Access: participant.

Request: `GET {{baseUrl}}/events/:eventId/registrations/me`

Example HTTP 200:

```json
{
  "eventId": "00000000-0000-4000-8000-000000000001",
  "userId": "00000000-0000-4000-8000-000000000001",
  "status": "registered"
}
```

### GET /events/:eventId/registrations

Access: event owner.

Request: `GET {{baseUrl}}/events/:eventId/registrations`

Example HTTP 200:

```json
[
  {
    "eventId": "00000000-0000-4000-8000-000000000001",
    "userId": "00000000-0000-4000-8000-000000000001",
    "status": "registered",
    "fullName": "Demo Participant",
    "skills": [
      "node",
      "sql"
    ],
    "experience": 2,
    "preferredRoles": [
      "backend",
      "frontend"
    ],
    "interests": [
      "education"
    ],
    "availability": [
      "day-1"
    ],
    "matchingOptIn": true
  }
]
```

### POST /events/:eventId/teams

Access: registered participant.

Request: `POST {{baseUrl}}/events/:eventId/teams`

```json
{
  "name": "Student Team"
}
```

Example HTTP 201:

```json
{
  "id": "00000000-0000-4000-8000-000000000001",
  "eventId": "00000000-0000-4000-8000-000000000001",
  "captainId": "00000000-0000-4000-8000-000000000001",
  "name": "Student Team",
  "status": "draft"
}
```

### GET /events/:eventId/teams

Access: event owner or registered participant (own/invited teams).

Request: `GET {{baseUrl}}/events/:eventId/teams`

Example HTTP 200:

```json
[
  {
    "id": "00000000-0000-4000-8000-000000000001",
    "eventId": "00000000-0000-4000-8000-000000000001",
    "captainId": "00000000-0000-4000-8000-000000000001",
    "name": "Student Team",
    "status": "draft",
    "members": [
      {
        "userId": "00000000-0000-4000-8000-000000000001",
        "fullName": "Demo Participant",
        "preferredRoles": [
          "backend"
        ]
      }
    ]
  }
]
```

### POST /events/:eventId/teams/:teamId/invitations

Access: event owner or confirmed captain.

Request: `POST {{baseUrl}}/events/:eventId/teams/:teamId/invitations`

```json
{
  "userId": "{{userId}}"
}
```

Example HTTP 201:

```json
{
  "id": "00000000-0000-4000-8000-000000000001",
  "eventId": "00000000-0000-4000-8000-000000000001",
  "teamId": "00000000-0000-4000-8000-000000000001",
  "userId": "00000000-0000-4000-8000-000000000001",
  "status": "pending"
}
```

### GET /invitations

Access: participant.

Request: `GET {{baseUrl}}/invitations`

Example HTTP 200:

```json
[
  {
    "id": "00000000-0000-4000-8000-000000000001",
    "eventId": "00000000-0000-4000-8000-000000000001",
    "teamId": "00000000-0000-4000-8000-000000000001",
    "userId": "00000000-0000-4000-8000-000000000001",
    "status": "pending",
    "teamName": "Student Team"
  }
]
```

### POST /events/:eventId/invitations/:invitationId/respond

Access: invited participant.

Request: `POST {{baseUrl}}/events/:eventId/invitations/:invitationId/respond`

```json
{
  "decision": "accept"
}
```

Example HTTP 200:

```json
{
  "id": "00000000-0000-4000-8000-000000000001",
  "eventId": "00000000-0000-4000-8000-000000000001",
  "teamId": "00000000-0000-4000-8000-000000000001",
  "userId": "00000000-0000-4000-8000-000000000001",
  "status": "accepted"
}
```

### POST /events/:eventId/teams/:teamId/finalize

Access: event owner or confirmed captain.

Request: `POST {{baseUrl}}/events/:eventId/teams/:teamId/finalize`

```json
{}
```

Example HTTP 200:

```json
{
  "id": "00000000-0000-4000-8000-000000000001",
  "eventId": "00000000-0000-4000-8000-000000000001",
  "captainId": "00000000-0000-4000-8000-000000000001",
  "name": "Student Team",
  "status": "ready"
}
```

### POST /events/:eventId/team-moves

Access: event owner.

Request: `POST {{baseUrl}}/events/:eventId/team-moves`

```json
{
  "userId": "{{userId}}",
  "targetTeamId": "{{targetTeamId}}"
}
```

Example HTTP 200:

```json
{
  "moved": true
}
```

### POST /events/:eventId/matching

Access: event owner.

Request: `POST {{baseUrl}}/events/:eventId/matching`

```json
{
  "minTeamSize": 2,
  "maxTeamSize": 3,
  "strategy": "weighted",
  "weights": {
    "skills": 3,
    "experience": 1,
    "roles": 3,
    "interests": 2,
    "availability": 1
  }
}
```

Example HTTP 201:

```json
{
  "id": "00000000-0000-4000-8000-000000000001",
  "status": "proposed",
  "strategy": "weighted",
  "teams": [
    {
      "members": [
        "00000000-0000-4000-8000-000000000001",
        "00000000-0000-4000-8000-000000000002"
      ],
      "roles": {
        "backend": "00000000-0000-4000-8000-000000000001",
        "frontend": "00000000-0000-4000-8000-000000000002"
      },
      "score": 0.8,
      "criteria": {
        "skills": 1,
        "experience": 0.4,
        "roles": 1,
        "interests": 0.5,
        "availability": 1
      }
    }
  ],
  "unassigned": [],
  "warnings": []
}
```

### GET /events/:eventId/proposals

Access: event owner.

Request: `GET {{baseUrl}}/events/:eventId/proposals`

Example HTTP 200:

```json
[
  {
    "id": "00000000-0000-4000-8000-000000000001",
    "status": "proposed",
    "strategy": "weighted",
    "result": {
      "strategy": "weighted",
      "teams": [
        {
          "members": [
            "00000000-0000-4000-8000-000000000001",
            "00000000-0000-4000-8000-000000000002"
          ],
          "roles": {
            "backend": "00000000-0000-4000-8000-000000000001",
            "frontend": "00000000-0000-4000-8000-000000000002"
          },
          "score": 0.8,
          "criteria": {
            "skills": 1,
            "experience": 0.4,
            "roles": 1,
            "interests": 0.5,
            "availability": 1
          }
        }
      ],
      "unassigned": [],
      "warnings": []
    }
  }
]
```

### POST /events/:eventId/proposals/:proposalId/apply

Access: event owner.

Request: `POST {{baseUrl}}/events/:eventId/proposals/:proposalId/apply`

```json
{}
```

Example HTTP 200:

```json
{
  "id": "00000000-0000-4000-8000-000000000001",
  "status": "applied"
}
```

### POST /events/:eventId/proposals/:proposalId/discard

Access: event owner.

Request: `POST {{baseUrl}}/events/:eventId/proposals/:proposalId/discard`

```json
{}
```

Example HTTP 200:

```json
{
  "id": "00000000-0000-4000-8000-000000000001",
  "status": "discarded"
}
```

### POST /events/:eventId/teams/:teamId/submission

Access: confirmed ready team member.

Request: `POST {{baseUrl}}/events/:eventId/teams/:teamId/submission`

```json
{
  "title": "Student Project",
  "repositoryUrl": "https://github.com/example/project",
  "demoUrl": "https://example.test/demo"
}
```

Example HTTP 201:

```json
{
  "id": "00000000-0000-4000-8000-000000000001",
  "eventId": "00000000-0000-4000-8000-000000000001",
  "teamId": "00000000-0000-4000-8000-000000000001",
  "title": "Student Project",
  "repositoryUrl": "https://github.com/example/project",
  "demoUrl": "https://example.test/demo",
  "submittedAt": "2030-01-11T12:00:00Z"
}
```

### GET /events/:eventId/submissions

Access: event owner.

Request: `GET {{baseUrl}}/events/:eventId/submissions`

Example HTTP 200:

```json
[
  {
    "id": "00000000-0000-4000-8000-000000000001",
    "eventId": "00000000-0000-4000-8000-000000000001",
    "teamId": "00000000-0000-4000-8000-000000000001",
    "title": "Student Project",
    "repositoryUrl": "https://github.com/example/project",
    "demoUrl": "https://example.test/demo",
    "submittedAt": "2030-01-11T12:00:00Z"
  }
]
```

### GET /events/:eventId/rubric

Access: event owner or assigned judge.

Request: `GET {{baseUrl}}/events/:eventId/rubric`

Example HTTP 200:

```json
[
  {
    "id": "00000000-0000-4000-8000-000000000001",
    "eventId": "00000000-0000-4000-8000-000000000001",
    "name": "Technical quality",
    "maxScore": "5",
    "weight": "1"
  }
]
```

### PUT /events/:eventId/rubric

Access: event owner.

Request: `PUT {{baseUrl}}/events/:eventId/rubric`

```json
{
  "criteria": [
    {
      "name": "Technical quality",
      "maxScore": 5,
      "weight": 1
    }
  ]
}
```

Example HTTP 200:

```json
[
  {
    "id": "00000000-0000-4000-8000-000000000001",
    "eventId": "00000000-0000-4000-8000-000000000001",
    "name": "Technical quality",
    "maxScore": "5",
    "weight": "1"
  }
]
```

### POST /events/:eventId/judge-assignments

Access: event owner.

Request: `POST {{baseUrl}}/events/:eventId/judge-assignments`

```json
{
  "judgeId": "{{judgeId}}",
  "submissionId": "{{submissionId}}"
}
```

Example HTTP 201:

```json
{
  "eventId": "00000000-0000-4000-8000-000000000001",
  "submissionId": "00000000-0000-4000-8000-000000000001",
  "judgeId": "00000000-0000-4000-8000-000000000001"
}
```

### GET /judging/assignments

Access: judge.

Request: `GET {{baseUrl}}/judging/assignments`

Example HTTP 200:

```json
[
  {
    "id": "00000000-0000-4000-8000-000000000001",
    "eventId": "00000000-0000-4000-8000-000000000001",
    "teamId": "00000000-0000-4000-8000-000000000001",
    "title": "Student Project",
    "repositoryUrl": "https://github.com/example/project",
    "demoUrl": "https://example.test/demo",
    "submittedAt": "2030-01-11T12:00:00Z",
    "judgeId": "00000000-0000-4000-8000-000000000001",
    "eventTitle": "Student Hackathon"
  }
]
```

### PUT /events/:eventId/submissions/:submissionId/evaluation

Access: assigned judge.

Request: `PUT {{baseUrl}}/events/:eventId/submissions/:submissionId/evaluation`

```json
{
  "scores": [
    {
      "criterionId": "{{criterionId}}",
      "value": 4
    }
  ],
  "comment": "Reviewed"
}
```

Example HTTP 200:

```json
{
  "saved": true
}
```

### GET /events/:eventId/results

Access: event owner.

Request: `GET {{baseUrl}}/events/:eventId/results`

Example HTTP 200:

```json
[
  {
    "id": "00000000-0000-4000-8000-000000000001",
    "title": "Student Project",
    "teamId": "00000000-0000-4000-8000-000000000001",
    "assignedJudges": 1,
    "completedJudges": 1,
    "score": 80,
    "rank": 1
  }
]
```
