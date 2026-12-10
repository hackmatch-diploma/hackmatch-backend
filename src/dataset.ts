import type { Profile } from './domain.js';
export const DATASET_VERSION = 'synthetic-v1';
export function syntheticProfiles(count: number, seed = 42): Profile[] {
  if (!Number.isInteger(count) || count < 1 || count > 1000) throw new Error('Invalid dataset size');
  let state = seed >>> 0;
  const random = () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 4294967296; };
  return Array.from({ length: count }, (_, i) => ({
    user_id: '00000000-0000-4000-8000-' + String(i + 1).padStart(12, '0'),
    skills: [i % 2 ? 'node' : 'react', ['sql', 'design', 'testing'][Math.floor(random() * 3)]!],
    experience: Math.floor(random() * 8), preferred_roles: [i % 2 ? 'backend' : 'frontend'],
    interests: [random() < 0.5 ? 'education' : 'health', 'web'],
    availability: ['day-1', ...(random() < 0.5 ? ['day-2'] : [])], matching_opt_in: true,
  }));
}
