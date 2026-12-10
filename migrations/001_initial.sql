CREATE TABLE users (
  id uuid PRIMARY KEY, email text NOT NULL UNIQUE CHECK(email=lower(email)),
  full_name text NOT NULL, password_hash text NOT NULL,
  role text NOT NULL CHECK(role IN ('participant','organizer','judge')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE profiles (
  user_id uuid PRIMARY KEY REFERENCES users(id), skills jsonb NOT NULL DEFAULT '[]',
  experience integer NOT NULL DEFAULT 0 CHECK(experience BETWEEN 0 AND 30),
  preferred_roles jsonb NOT NULL DEFAULT '[]', interests jsonb NOT NULL DEFAULT '[]',
  availability jsonb NOT NULL DEFAULT '[]', matching_opt_in boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE events (
  id uuid PRIMARY KEY, owner_id uuid NOT NULL REFERENCES users(id), title text NOT NULL,
  description text NOT NULL DEFAULT '', rules text NOT NULL DEFAULT '',
  starts_at timestamptz NOT NULL, ends_at timestamptz NOT NULL,
  registration_deadline timestamptz NOT NULL, submission_deadline timestamptz NOT NULL,
  timezone text NOT NULL DEFAULT 'UTC', min_team_size integer NOT NULL CHECK(min_team_size BETWEEN 1 AND 20),
  max_team_size integer NOT NULL CHECK(max_team_size BETWEEN 1 AND 20),
  required_roles jsonb NOT NULL DEFAULT '[]', required_skills jsonb NOT NULL DEFAULT '[]',
  require_availability boolean NOT NULL DEFAULT true,
  CHECK(min_team_size<=max_team_size), CHECK(starts_at<ends_at),
  CHECK(registration_deadline<=starts_at), CHECK(submission_deadline>=starts_at AND submission_deadline<=ends_at)
);
CREATE TABLE registrations (
  event_id uuid NOT NULL REFERENCES events(id), user_id uuid NOT NULL REFERENCES users(id),
  status text NOT NULL DEFAULT 'registered' CHECK(status IN ('registered','withdrawn')),
  PRIMARY KEY(event_id,user_id)
);
CREATE TABLE teams (
  id uuid PRIMARY KEY, event_id uuid NOT NULL REFERENCES events(id), name text NOT NULL,
  captain_id uuid NOT NULL REFERENCES users(id), status text NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','ready')),
  explanation jsonb NOT NULL DEFAULT '{}',
  UNIQUE(id,event_id)
);
CREATE TABLE memberships (
  event_id uuid NOT NULL, user_id uuid NOT NULL, team_id uuid NOT NULL,
  PRIMARY KEY(event_id,user_id),
  FOREIGN KEY(event_id,user_id) REFERENCES registrations(event_id,user_id),
  FOREIGN KEY(team_id,event_id) REFERENCES teams(id,event_id)
);
CREATE INDEX members_by_team ON memberships(team_id);
CREATE TABLE invitations (
  id uuid PRIMARY KEY, event_id uuid NOT NULL, team_id uuid NOT NULL, user_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','accepted','declined','cancelled')),
  FOREIGN KEY(event_id,user_id) REFERENCES registrations(event_id,user_id),
  FOREIGN KEY(team_id,event_id) REFERENCES teams(id,event_id)
);
CREATE UNIQUE INDEX pending_invitation_unique ON invitations(team_id,user_id) WHERE status='pending';
CREATE TABLE proposals (
  id uuid PRIMARY KEY, event_id uuid NOT NULL REFERENCES events(id),
  status text NOT NULL DEFAULT 'proposed' CHECK(status IN ('proposed','applied','discarded')),
  strategy text NOT NULL CHECK(strategy IN ('rule-based','weighted')),
  result jsonb NOT NULL, fingerprint text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE submissions (
  id uuid PRIMARY KEY, event_id uuid NOT NULL, team_id uuid NOT NULL UNIQUE, title text NOT NULL,
  repository_url text NOT NULL, demo_url text NOT NULL, submitted_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY(team_id,event_id) REFERENCES teams(id,event_id), UNIQUE(id,event_id)
);
CREATE TABLE rubric_criteria (
  id uuid PRIMARY KEY, event_id uuid NOT NULL REFERENCES events(id), name text NOT NULL,
  max_score numeric NOT NULL CHECK(max_score>0), weight numeric NOT NULL CHECK(weight>0), UNIQUE(id,event_id)
);
CREATE TABLE judge_assignments (
  event_id uuid NOT NULL, submission_id uuid NOT NULL, judge_id uuid NOT NULL REFERENCES users(id),
  PRIMARY KEY(submission_id,judge_id), UNIQUE(event_id,submission_id,judge_id),
  FOREIGN KEY(submission_id,event_id) REFERENCES submissions(id,event_id)
);
CREATE TABLE evaluations (
  event_id uuid NOT NULL, submission_id uuid NOT NULL, judge_id uuid NOT NULL,
  comment text NOT NULL DEFAULT '', submitted_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(submission_id,judge_id),
  FOREIGN KEY(event_id,submission_id,judge_id) REFERENCES judge_assignments(event_id,submission_id,judge_id)
);
CREATE TABLE scores (
  event_id uuid NOT NULL, submission_id uuid NOT NULL, judge_id uuid NOT NULL, criterion_id uuid NOT NULL,
  value numeric NOT NULL CHECK(value>=0), PRIMARY KEY(submission_id,judge_id,criterion_id),
  FOREIGN KEY(submission_id,judge_id) REFERENCES evaluations(submission_id,judge_id),
  FOREIGN KEY(criterion_id,event_id) REFERENCES rubric_criteria(id,event_id)
);
CREATE TABLE audit_log (
  id uuid PRIMARY KEY, actor_id uuid NOT NULL REFERENCES users(id), event_id uuid REFERENCES events(id),
  action text NOT NULL, details jsonb NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL DEFAULT now()
);
