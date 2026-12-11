export type Role = 'participant' | 'organizer' | 'judge';
export interface User { id: string; email: string; full_name: string; role: Role }
export interface Profile {
  user_id: string; skills: string[]; experience: number; preferred_roles: string[];
  interests: string[]; availability: string[]; matching_opt_in: boolean;
}
export interface Event {
  id: string; owner_id: string; title: string; description: string; rules: string;
  starts_at: Date; ends_at: Date; registration_deadline: Date; submission_deadline: Date;
  timezone: string; min_team_size: number; max_team_size: number;
  required_roles: string[]; required_skills: string[]; require_availability: boolean;
}
export interface Team { id: string; event_id: string; captain_id: string; name: string; status: 'draft' | 'ready' }
export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) { super(message); }
}
export function ensure(condition: unknown, status: number, code: string, message: string, details?: unknown): asserts condition {
  if (!condition) throw new ApiError(status, code, message, details);
}
export function camelCase(value: unknown): unknown {
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(camelCase);
  if (typeof value === 'object' && value !== null) return Object.fromEntries(Object.entries(value).map(([key, item]) => [key.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase()), camelCase(item)]));
  return value;
}
