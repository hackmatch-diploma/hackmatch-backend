import { describe, expect, it } from 'vitest';
import { defaultWeights, formTeams, roleAssignment, validTeam, type Constraints } from '../src/matching.js';
import type { Profile } from '../src/domain.js';
const constraints: Constraints = { min: 3, max: 4, requiredRoles: ['backend', 'frontend'], requiredSkills: ['node', 'react'], requireAvailability: true };
function profiles(count: number): Profile[] {
  return Array.from({ length: count }, (_, i) => ({ user_id: String(i).padStart(3, '0'), skills: [i % 2 ? 'node' : 'react'], experience: i % 8, preferred_roles: [i % 2 ? 'backend' : 'frontend'], interests: ['education'], availability: ['day-1'], matching_opt_in: true }));
}
describe('matching constraints and explanations', () => {
  it.each(['rule-based', 'weighted'] as const)('forms valid teams for feasible and odd pools: %s', strategy => {
    for (const count of [3, 4, 6, 7, 8, 10, 30, 60, 100]) {
      const pool = profiles(count), result = formTeams(pool, constraints, strategy);
      expect(result.unassigned).toEqual([]);
      expect(new Set(result.teams.flatMap(t => t.members)).size).toBe(count);
      for (const team of result.teams) {
        expect(validTeam(team.members.map(id => pool.find(p => p.user_id === id)!), constraints)).toBe(true);
        expect(Object.keys(team.criteria)).toEqual(['skills', 'experience', 'roles', 'interests', 'availability']);
        expect(team.score).toBeGreaterThanOrEqual(0); expect(team.score).toBeLessThanOrEqual(1);
      }
    }
  });
  it('is repeatable regardless of input order and preserves baseline assignment count', () => {
    const pool = profiles(31);
    const baseline = formTeams(pool, constraints, 'rule-based'), weighted = formTeams(pool, constraints, 'weighted');
    expect(weighted).toEqual(formTeams([...pool].reverse(), constraints, 'weighted'));
    expect(weighted.teams.flatMap(t => t.members).length).toBeGreaterThanOrEqual(baseline.teams.flatMap(t => t.members).length);
  });
  it('warns instead of making invalid teams when roles are missing', () => {
    const pool = profiles(12).map(p => ({ ...p, preferred_roles: ['backend'] }));
    const result = formTeams(pool, constraints, 'weighted');
    expect(result.teams).toEqual([]); expect(result.unassigned).toHaveLength(12); expect(result.warnings.length).toBeGreaterThan(0);
  });
  it('leaves insufficient/opted-out/incomplete participants explicitly unassigned', () => {
    expect(formTeams(profiles(2), constraints, 'rule-based').unassigned).toHaveLength(2);
    const pool = profiles(5); pool[0]!.matching_opt_in = false; pool[1]!.skills = [];
    const result = formTeams(pool, constraints, 'rule-based');
    expect(result.unassigned.find(p => p.userId === '000')?.reason).toMatch(/not opted/);
    expect(result.unassigned.find(p => p.userId === '001')?.reason).toMatch(/Incomplete/);
  });
  it('does not satisfy two required roles with one member', () => {
    const pool = profiles(3); pool[0]!.preferred_roles = ['backend', 'frontend']; pool[1]!.preferred_roles = ['design']; pool[2]!.preferred_roles = ['design'];
    expect(roleAssignment(pool, ['backend', 'frontend'])).toBeNull();
  });
  it('does not relax mandatory availability when weights are large', () => {
    const pool = profiles(3).map((p, i) => ({ ...p, availability: [String(i)] }));
    expect(formTeams(pool, constraints, 'weighted', { ...defaultWeights, skills: 100 }).teams).toEqual([]);
  });
  it('rejects duplicate input profiles and invalid settings', () => {
    expect(() => formTeams([profiles(1)[0]!, profiles(1)[0]!], constraints, 'weighted')).toThrow(/Duplicate/);
    expect(() => formTeams(profiles(4), { ...constraints, min: 5 }, 'weighted')).toThrow(/Invalid/);
    expect(() => formTeams(profiles(4), constraints, 'weighted', { skills: 0, roles: 0, experience: 0, interests: 0, availability: 0 })).toThrow(/weights/);
  });
});
