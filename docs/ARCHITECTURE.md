# Backend architecture

The Express factory constructs HTTP middleware without a persistent listener. The server entry point loads configuration, requires reachable/migrated PostgreSQL for the business API, and handles shutdown. With no database configured in development, it retains the original health-only skeleton.

`api.ts` validates strict request objects, loads the authenticated database user and enforces role/event permissions. SQL uses bound parameters. Event mutations enter `transaction()` and lock the event row before checking constraints, preventing concurrent invitations/apply/moves from bypassing the same checks. Profile edits lock all registered events in ID order to serialize against proposal creation/application and protect ready-team invariants.

`matching.ts` contains pure, deterministic baseline/weighted strategies and explanations. `proposals` stores the proposed/applied/discarded lifecycle and an input fingerprint. No actual team memberships arise until users accept invitations. `dataset.ts` and operator scripts provide repeatable synthetic data and evaluation.

The [editable ER source](schema.mmd) matches [SQL migration001](../migrations/001_initial.sql). Registrations and memberships have unique user/event keys. Composite foreign keys prevent teams/invitations/submissions/scores referencing the wrong event. Capacity, roles, deadlines and ownership are enforced transactionally in the application; database operator access must remain restricted.

Dependencies and limitations are in README.md; request/response contracts and provisional business rules are in API.md. Coordinating full-system ER exports, sequence/state/deployment diagrams with the shared repository remains DEMO-30/52 team work; this backend diagram is not a claim that those shared reviewed deliverables are already merged.

## Migration operation

`npm run db:migrate` acquires a PostgreSQL advisory transaction lock, creates the migration ledger and applies version001 once. DDL and ledger update share one transaction. Repeat execution is a no-op after successful application. New changes need a new numbered migration and a runner extension, not editing an already deployed001. Automatic destructive rollback is deliberately absent: restore a verified database backup or apply a reviewed forward repair. Never run tests or demo seed against production.
