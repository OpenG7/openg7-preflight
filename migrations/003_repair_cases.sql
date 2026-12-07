-- Human-authorized, bounded code preparation. No business authority is granted.
CREATE TABLE repair_cases (
  id uuid PRIMARY KEY,
  tenant_id text NOT NULL,
  source_application text NOT NULL CHECK (source_application = 'funding-platform'),
  incident_hash text NOT NULL,
  document jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, source_application, incident_hash)
);
CREATE INDEX repair_cases_scope ON repair_cases (tenant_id, source_application, updated_at DESC);
CREATE TABLE repair_command_receipts (
  tenant_id text NOT NULL,
  source_application text NOT NULL,
  request_id uuid NOT NULL,
  actor text NOT NULL,
  request_hash text NOT NULL,
  case_id uuid NOT NULL REFERENCES repair_cases(id),
  response jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, source_application, request_id)
);
