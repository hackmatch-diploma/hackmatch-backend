import type { Profile } from './domain.js';

export interface Constraints {
  min: number; max: number; requiredRoles: string[]; requiredSkills: string[]; requireAvailability: boolean;
}
export interface Weights { skills: number; experience: number; roles: number; interests: number; availability: number }
export const defaultWeights: Weights = { skills: 3, experience: 1, roles: 3, interests: 2, availability: 1 };
export type Strategy = 'rule-based' | 'weighted';
export interface SuggestedTeam {
  members: string[]; roles: Record<string, string>; score: number;
  criteria: Record<keyof Weights, number>;
}
export interface MatchingResult {
  teams: SuggestedTeam[]; unassigned: { userId: string; reason: string }[];
  warnings: string[]; constraints: Constraints; strategy: Strategy; weights: Weights;
}

export function roleAssignment(members: Profile[], required: string[]): Record<string, string> | null {
  const ordered = [...required].sort((a, b) => members.filter(p => p.preferred_roles.includes(a)).length - members.filter(p => p.preferred_roles.includes(b)).length || a.localeCompare(b));
  const assignment: Record<string, string> = {};
  const used = new Set<string>();
  function assign(index: number): boolean {
    const role = ordered[index];
    if (!role) return true;
    for (const person of members) {
      if (used.has(person.user_id) || !person.preferred_roles.includes(role)) continue;
      used.add(person.user_id); assignment[role] = person.user_id;
      if (assign(index + 1)) return true;
      used.delete(person.user_id); delete assignment[role];
    }
    return false;
  }
  return assign(0) ? assignment : null;
}

export function commonAvailability(members: Profile[]) {
  return (members[0]?.availability ?? []).filter(slot => members.every(p => p.availability.includes(slot)));
}

export function validTeam(members: Profile[], constraints: Constraints, final = true) {
  return members.length <= constraints.max && (!final || members.length >= constraints.min)
    && new Set(members.map(p => p.user_id)).size === members.length
    && (!constraints.requireAvailability || members.length === 0 || commonAvailability(members).length > 0)
    && (!final || roleAssignment(members, constraints.requiredRoles) !== null);
}

export function completeProfile(profile: Profile) {
  return profile.skills.length > 0 && profile.preferred_roles.length > 0
    && profile.interests.length > 0 && profile.availability.length > 0;
}

function jaccard(a: string[], b: string[]) {
  const union = new Set([...a, ...b]);
  return union.size ? new Set(a.filter(value => b.includes(value))).size / union.size : 0;
}

export function describeTeam(members: Profile[], constraints: Constraints, weights: Weights): SuggestedTeam {
  const skills = new Set(members.flatMap(p => p.skills));
  let interestSum = 0, pairs = 0;
  for (let i = 0; i < members.length; i++) for (let j = i + 1; j < members.length; j++) {
    interestSum += jaccard(members[i]!.interests, members[j]!.interests); pairs++;
  }
  const experience = members.map(p => p.experience);
  const roleMap = roleAssignment(members, constraints.requiredRoles);
  const unionSlots = new Set(members.flatMap(p => p.availability));
  const criteria: Record<keyof Weights, number> = {
    skills: constraints.requiredSkills.length ? constraints.requiredSkills.filter(s => skills.has(s)).length / constraints.requiredSkills.length : Math.min(1, skills.size / Math.max(1, members.length * 2)),
    experience: experience.length ? Math.min(1, (Math.max(...experience) - Math.min(...experience)) / 5) : 0,
    roles: constraints.requiredRoles.length ? (roleMap ? 1 : new Set(members.flatMap(p => p.preferred_roles).filter(r => constraints.requiredRoles.includes(r))).size / constraints.requiredRoles.length) : 1,
    interests: pairs ? interestSum / pairs : 1,
    availability: unionSlots.size ? commonAvailability(members).length / unionSlots.size : 0,
  };
  const keys = Object.keys(weights) as (keyof Weights)[];
  const total = keys.reduce((sum, key) => sum + weights[key], 0);
  const score = keys.reduce((sum, key) => sum + weights[key] * criteria[key], 0) / total;
  return { members: members.map(p => p.user_id), roles: roleMap ?? {}, score, criteria };
}

function buildGroup(pool: Profile[], size: number, constraints: Constraints, strategy: Strategy, weights: Weights): Profile[] | null {
  const slots = constraints.requireAvailability
    ? [...new Set(pool.flatMap(p => p.availability))].sort((a, b) => pool.filter(p => p.availability.includes(b)).length - pool.filter(p => p.availability.includes(a)).length || a.localeCompare(b))
    : [null];
  for (const slot of slots) {
    const available = pool.filter(p => slot === null || p.availability.includes(slot));
    if (available.length < size) continue;
    const roles = [...constraints.requiredRoles].sort((a, b) => available.filter(p => p.preferred_roles.includes(a)).length - available.filter(p => p.preferred_roles.includes(b)).length || a.localeCompare(b));
    const selected: Profile[] = [];
    // A bipartite assignment avoids giving several required roles to one person.
    function seed(index: number): boolean {
      const role = roles[index];
      if (!role) return true;
      for (const person of available) {
        if (selected.includes(person) || !person.preferred_roles.includes(role)) continue;
        selected.push(person);
        if (selected.length <= size && seed(index + 1)) return true;
        selected.pop();
      }
      return false;
    }
    if (!seed(0)) continue;
    while (selected.length < size) {
      const candidates = available.filter(p => !selected.includes(p));
      if (strategy === 'weighted') candidates.sort((a, b) => describeTeam([...selected, b], constraints, weights).score - describeTeam([...selected, a], constraints, weights).score || a.user_id.localeCompare(b.user_id));
      if (!candidates[0]) break;
      selected.push(candidates[0]);
    }
    if (selected.length === size && validTeam(selected, constraints)) return selected;
  }
  return null;
}

function allocate(pool: Profile[], constraints: Constraints, strategy: Strategy, weights: Weights): Profile[][] {
  let best: Profile[][] = [];
  for (let count = Math.ceil(pool.length / constraints.max); count <= Math.floor(pool.length / constraints.min); count++) {
    const remaining = [...pool];
    const groups: Profile[][] = [];
    for (let i = 0; i < count; i++) {
      const size = Math.min(constraints.max, Math.ceil(remaining.length / (count - i)));
      const group = buildGroup(remaining, size, constraints, strategy, weights);
      if (!group) break;
      groups.push(group);
      for (const person of group) remaining.splice(remaining.indexOf(person), 1);
    }
    if (groups.flat().length > best.flat().length) best = groups;
    if (!remaining.length) return groups;
  }
  const remaining = pool.filter(p => !best.flat().includes(p));
  while (remaining.length >= constraints.min) {
    let group: Profile[] | null = null;
    for (let size = Math.min(constraints.max, remaining.length); size >= constraints.min && !group; size--) group = buildGroup(remaining, size, constraints, strategy, weights);
    if (!group) break;
    best.push(group);
    for (const person of group) remaining.splice(remaining.indexOf(person), 1);
  }
  return best;
}

export function formTeams(profiles: Profile[], constraints: Constraints, strategy: Strategy, weights = defaultWeights): MatchingResult {
  if (!Number.isInteger(constraints.min) || !Number.isInteger(constraints.max) || constraints.min < 1 || constraints.max > 20 || constraints.min > constraints.max) throw new Error('Invalid team size constraints');
  if (Object.values(weights).some(w => !Number.isFinite(w) || w < 0) || Object.values(weights).reduce((a, b) => a + b, 0) <= 0) throw new Error('Invalid matching weights');
  if (new Set(profiles.map(p => p.user_id)).size !== profiles.length) throw new Error('Duplicate input profiles');
  const ordered = [...profiles].sort((a, b) => a.user_id.localeCompare(b.user_id));
  const pool = ordered.filter(p => p.matching_opt_in && completeProfile(p));
  const baseline = allocate(pool, constraints, 'rule-based', weights);
  let groups = strategy === 'weighted' ? allocate(pool, constraints, strategy, weights) : baseline;
  if (groups.flat().length < baseline.flat().length) groups = baseline;
  if (strategy === 'weighted') {
    for (let pass = 0; pass < 2; pass++) for (let i = 0; i < groups.length; i++) for (let j = i + 1; j < groups.length; j++) {
      const a = groups[i]!, b = groups[j]!;
      for (let x = 0; x < a.length; x++) for (let y = 0; y < b.length; y++) {
        const before = describeTeam(a, constraints, weights).score + describeTeam(b, constraints, weights).score;
        [a[x], b[y]] = [b[y]!, a[x]!];
        if (!validTeam(a, constraints) || !validTeam(b, constraints) || describeTeam(a, constraints, weights).score + describeTeam(b, constraints, weights).score <= before + 1e-9) [a[x], b[y]] = [b[y]!, a[x]!];
      }
    }
  }
  const assigned = new Set(groups.flatMap(g => g.map(p => p.user_id)));
  const unassigned = ordered.filter(p => !assigned.has(p.user_id)).map(p => ({ userId: p.user_id, reason: !p.matching_opt_in ? 'Matching not opted in' : !completeProfile(p) ? 'Incomplete profile: skills, roles, interests and availability required' : 'No feasible group found by deterministic heuristic under current size, role and availability constraints' }));
  return { teams: groups.map(g => describeTeam(g, constraints, weights)), unassigned, warnings: unassigned.length ? ['Some participants remain unassigned; no mandatory constraint was relaxed.'] : [], constraints, strategy, weights };
}
