-- Historical timestamps are unknown for rows created before this migration.
ALTER TABLE registrations ADD COLUMN created_at timestamptz;
ALTER TABLE registrations ALTER COLUMN created_at SET DEFAULT now();
ALTER TABLE teams ADD COLUMN created_at timestamptz;
ALTER TABLE teams ALTER COLUMN created_at SET DEFAULT now();
ALTER TABLE memberships ADD COLUMN joined_at timestamptz;
ALTER TABLE memberships ALTER COLUMN joined_at SET DEFAULT now();
ALTER TABLE invitations ADD COLUMN created_at timestamptz, ADD COLUMN responded_at timestamptz;
ALTER TABLE invitations ALTER COLUMN created_at SET DEFAULT now();

CREATE TABLE announcements (
  id uuid PRIMARY KEY,
  event_id uuid NOT NULL REFERENCES events(id),
  author_id uuid NOT NULL REFERENCES users(id),
  text text NOT NULL CHECK (length(btrim(text)) > 0),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX announcements_by_event ON announcements(event_id, created_at);
