# Team formation and evaluation

## Input and hard constraints

Profiles contain unique IDs, controlled normalized skill/role/interest labels, integer experience years, explicit availability slots and matching opt-in. Incomplete or opted-out profiles are returned unassigned with reasons. Existing accepted memberships, including draft teams, are excluded by the API; confirmed teams are never changed by a run.

Every returned team obeys minimum/maximum size, distinct membership, required-role assignment and (when enabled) a common availability slot. Required roles use bipartite assignment: one participant can fill at most one required role. Mandatory rules cannot be offset by a preference score.

## Baseline

Inputs are sorted by ID. The deterministic allocator tries balanced group counts between ceil(n/max) and floor(n/min). For each group it considers common availability slots in supply order, seeds scarce required roles using backtracking, then fills remaining positions in ID order. It retains the largest valid allocation and tries further valid groups from leftovers.

This is a heuristic, not an exact global optimization solver. An unassigned reason states that the heuristic found no feasible group under current constraints; it does not claim a proof of mathematical infeasibility.

## Weighted strategy

The same constraints and seeding apply. Fill candidates are ranked by their incremental team preference score. A result with fewer assigned participants than baseline falls back to baseline. Up to two passes of pairwise cross-team swaps improve the aggregate score while preserving sizes and hard constraints.

Each criterion is in [0,1]:

| Criterion | Formula |
| --- | --- |
| Skills | Fraction of required skills covered; without required skills, min(1, unique skills/(2*members)) |
| Experience | min(1, (maximum years - minimum years)/5), rewarding a mixture of experience |
| Roles | Full distinct required-role coverage is mandatory for final teams; valid teams score1 |
| Interests | Mean pairwise Jaccard overlap; singleton score1 |
| Availability | Number of common slots / number of slots in the team union |

Score = sum(weight * criterion)/sum(weights). Default weights are skills3, experience1, roles3, interests2, availability1. Weights are finite, nonnegative and cannot all be zero. Tie-breaking uses ID order. Explanations return all criterion values, the weights and assigned roles. The score is a preference measure, not a prediction of project success.

## Proposal lifecycle

Run stores a proposed result without teams. Apply locks the event, verifies a SHA-256 fingerprint of the event and current eligible pool, creates draft teams and in-app invitations in one transaction, then marks applied. Reapplying or applying discarded proposals fails. Membership is created only on acceptance, with the same event lock and database uniqueness. Profile/registration/constraint changes make old results stale. Finalize checks the accepted roster and cancels remaining invitations.

## Versioned data and protocol

`src/dataset.ts` defines synthetic-v1 and a seeded 32-bit linear congruential generator. `docs/datasets/synthetic-v1.json` contains the default60-profile example. No survey respondent data are used.

`npm run benchmark` records30/60/100 profiles over30 seeds for rule-based, weighted and random grouping (270 records). Each record contains runtime, assignments, duplicates, unassigned counts, invalid teams, required-role coverage, skill count and shared availability. Random allocation does not silently filter its violations. Record JSON includes code revision, Node, OS, architecture and CPU.

The initial synthetic generator makes role constraints straightforward. Since role coverage is mandatory, valid baseline/weighted teams can both reach full role coverage; do not describe equal coverage as an improvement. Mean skill count is descriptive, not a complete measure of human skill balance or fairness. Real consented data, manual allocation, organizer effort and usability measures require separate team-led evaluation under DEMO-51/53.
