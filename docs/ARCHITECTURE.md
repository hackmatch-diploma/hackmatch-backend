# Backend architecture

The Express factory constructs HTTP middleware without a persistent listener. The server entry point loads configuration, requires reachable/migrated PostgreSQL for the business API, and handles shutdown. With no database configured in development, it retains the original health-only skeleton.

`api.ts` validates strict request objects, loads the authenticated database user and enforces role/event permissions. SQL uses bound parameters. Event mutations enter `transaction()` and lock the event row before checking constraints, preventing concurrent invitations/apply/moves from bypassing the same checks. Profile edits lock all registered events in ID order to serialize against proposal creation/application and protect ready-team invariants.

`matching.ts` contains pure, deterministic baseline/weighted strategies and explanations. `proposals` stores the proposed/applied/discarded lifecycle and an input fingerprint. No actual team memberships arise until users accept invitations. `dataset.ts` and operator scripts provide repeatable synthetic data and evaluation.

The [editable ER source](schema.mmd) matches [SQL migration001](../migrations/001_initial.sql). Registrations and memberships have unique user/event keys. Composite foreign keys prevent teams/invitations/submissions/scores referencing the wrong event. Capacity, roles, deadlines and ownership are enforced transactionally in the application; database operator access must remain restricted.

Dependencies and limitations are in README.md; request/response contracts and provisional business rules are in API.md. Coordinating full-system ER exports, sequence/state/deployment diagrams with the shared repository remains DEMO-30/52 team work; this backend diagram is not a claim that those shared reviewed deliverables are already merged.

## Migration operation

`npm run db:migrate` acquires a PostgreSQL advisory transaction lock, creates the migration ledger and applies version001 once. DDL and ledger update share one transaction. Repeat execution is a no-op after successful application. New changes need a new numbered migration and a runner extension, not editing an already deployed001. Automatic destructive rollback is deliberately absent: restore a verified database backup or apply a reviewed forward repair. Never run tests or demo seed against production.

## Team ER diagram reconciliation (DEMO-30)

| Team diagram | Implemented schema and remaining decisions |
| --- | --- |
| Users and profiles | User role is a constrained text value. Profile experience is an integer from 0 to 30. The API and matching use a JSONB array of skill names. The separate `profile_skills` table and per-skill level require an agreed scale and API contract. |
| Events | `owner_id` means `organizer_id`; `starts_at` and `ends_at` carry time zone information. Deadlines determine current availability. A manually managed event status requires agreed states and transition rules. |
| Registrations, memberships, teams | Registrations and memberships use the composite identity `(event_id, user_id)`, enforcing one of each per event. Migration 002 adds registration and team creation timestamps and a membership join timestamp. |
| Invitations | Same four states. Migration 002 adds creation and direct response timestamps. A cancellation without a recipient response leaves `responded_at` null. |
| Matching proposals | `proposals.result` corresponds to `matching_proposals.result_json`. The API uses `rule-based` and `weighted`, and checks a fingerprint before applying the proposal. |
| Submissions | `repository_url` maps to `repo_url`. Unique team ID and an event-scoped foreign key protect the one-submission-per-team relationship. |
| Rubric, assignments and scores | Assignments and scores use composite keys. The `evaluations` row binds the judge to an assignment and groups the criterion scores. Migration 003 requires the evaluation and all its scores to share the event. The rubric also stores the maximum score. |
| Announcements | Migration 002 adds the table and foreign keys. HTTP operations, visibility and publishing rules need a team decision. |

New rows receive database timestamps. Migration 002 leaves historical timestamps null when their true values are unknown. The API uses the existing camelCase convention for metadata in responses.

The API checks deadlines, team capacity and readiness, organizer ownership, judge assignments, and rubric score bounds. A proposed captain can join after accepting an invitation. Multiple proposals can be applied over time to form teams from currently eligible participants.
