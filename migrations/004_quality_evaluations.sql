CREATE TABLE quality_evaluations (
  id uuid PRIMARY KEY,
  tenant_id text NOT NULL,
  mission_id text NOT NULL,
  proposal_id uuid NOT NULL REFERENCES review_proposals(id),
  proposal_version integer NOT NULL CHECK (proposal_version > 0),
  source_version integer NOT NULL CHECK (source_version > 0),
  actor text NOT NULL,
  request_id uuid NOT NULL,
  input_hash text NOT NULL,
  evaluation jsonb NOT NULL,
  source_application text NOT NULL,
  workflow text NOT NULL,
  provider text NOT NULL,
  model text NOT NULL,
  simulated boolean NOT NULL,
  preparation_ms double precision NOT NULL CHECK (preparation_ms >= 0),
  estimated_cost_usd numeric NOT NULL CHECK (estimated_cost_usd >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, mission_id) REFERENCES missions(tenant_id, id),
  UNIQUE (tenant_id, actor, request_id),
  UNIQUE (tenant_id, proposal_id, proposal_version, actor)
);
CREATE INDEX quality_evaluations_report ON quality_evaluations(tenant_id, source_application, created_at);
