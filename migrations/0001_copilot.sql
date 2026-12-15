-- Only hashed identities and request IDs plus token counts for pending reports.
-- One atomic conditional insert reserves an invocation against the deployment budget.
CREATE TABLE IF NOT EXISTS copilot_calls (
  event_id TEXT PRIMARY KEY,
  account TEXT NOT NULL,
  day TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('running','report','settled','unknown','failed')),
  finished_at INTEGER,
  usage_json TEXT
);
CREATE INDEX IF NOT EXISTS copilot_calls_day ON copilot_calls(day);
CREATE INDEX IF NOT EXISTS copilot_calls_account ON copilot_calls(account, finished_at);
CREATE UNIQUE INDEX IF NOT EXISTS copilot_calls_in_flight
  ON copilot_calls(account) WHERE finished_at IS NULL;
