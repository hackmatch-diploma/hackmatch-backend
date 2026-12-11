import { writeFile } from 'node:fs/promises';
import { cpus, platform, arch } from 'node:os';
import { execFileSync } from 'node:child_process';
import { syntheticProfiles, DATASET_VERSION } from '../dataset.js';
import { formTeams, validTeam, commonAvailability, type Constraints } from '../matching.js';
import type { Profile } from '../domain.js';
const constraints: Constraints = { min: 3, max: 4, requiredRoles: ['backend', 'frontend'], requiredSkills: ['node', 'react'], requireAvailability: true };
function randomGroups(pool: Profile[], seed: number) {
  let state = seed >>> 0; const shuffled = [...pool];
  for (let i = shuffled.length - 1; i > 0; i--) { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; const j = state % (i + 1); [shuffled[i], shuffled[j]] = [shuffled[j]!, shuffled[i]!]; }
  const count = Math.ceil(pool.length / constraints.max), groups: Profile[][] = [];
  while (shuffled.length) groups.push(shuffled.splice(0, Math.ceil(shuffled.length / (count - groups.length))));
  return groups;
}
const records = [];
for (const count of [30, 60, 100]) for (let seed = 1; seed <= 30; seed++) {
  const pool = syntheticProfiles(count, seed);
  for (const strategy of ['rule-based', 'weighted', 'random'] as const) {
    const started = performance.now();
    const result = strategy === 'random' ? undefined : formTeams(pool, constraints, strategy);
    const groups = result ? result.teams.map(t => t.members.map(id => pool.find(p => p.user_id === id)!)) : randomGroups(pool, seed);
    const milliseconds = performance.now() - started;
    const assigned = groups.flat().map(p => p.user_id);
    const roleCoverage = groups.map(g => new Set(g.flatMap(p => p.preferred_roles).filter(r => constraints.requiredRoles.includes(r))).size / constraints.requiredRoles.length);
    records.push({ strategy, count, seed, milliseconds, assigned: assigned.length, unassigned: count - new Set(assigned).size, duplicates: assigned.length - new Set(assigned).size, invalidTeams: groups.filter(g => !validTeam(g, constraints)).length, meanRoleCoverage: roleCoverage.reduce((a, b) => a + b, 0) / Math.max(1, groups.length), minimumRoleCoverage: roleCoverage.length ? Math.min(...roleCoverage) : 0, meanSkillCount: groups.reduce((sum, g) => sum + new Set(g.flatMap(p => p.skills)).size, 0) / Math.max(1, groups.length), commonAvailabilitySlots: groups.reduce((sum, g) => sum + commonAvailability(g).length, 0) });
  }
}
await writeFile('benchmark-results.json', JSON.stringify({ datasetVersion: DATASET_VERSION, generatedAt: new Date().toISOString(), revision: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(), environment: { node: process.version, os: platform(), arch: arch(), cpu: cpus()[0]?.model }, constraints, notes: ['Synthetic data only; no conclusions about real team performance.', 'Random grouping reports violations rather than hiding invalid teams.', 'Manual allocation and human usability trials are not performed by this script.'], records }, null, 2));
console.log('Recorded ' + records.length + ' runs in benchmark-results.json');
