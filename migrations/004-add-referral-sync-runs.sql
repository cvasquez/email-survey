-- History of AWeber referral syncs
-- Requires 003.

BEGIN;

-- One row per AWeber sync. A sync that spans several requests updates its row.
CREATE TABLE referral_sync_runs (
  id UUID PRIMARY KEY,
  program_id UUID REFERENCES referral_programs(id) ON DELETE CASCADE NOT NULL,
  started_at TIMESTAMP WITH TIME ZONE NOT NULL,
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL,
  trigger TEXT NOT NULL CHECK (trigger IN ('manual', 'scheduled')),
  status TEXT NOT NULL CHECK (status IN ('done', 'partial')),
  subscribers_checked INTEGER NOT NULL DEFAULT 0,
  referrals_found INTEGER NOT NULL DEFAULT 0,
  counts_updated INTEGER NOT NULL DEFAULT 0,
  referrers_not_found INTEGER NOT NULL DEFAULT 0,
  error TEXT
);

CREATE INDEX idx_referral_sync_runs_program ON referral_sync_runs(program_id, started_at DESC);

ALTER TABLE referral_sync_runs ENABLE ROW LEVEL SECURITY;

-- Only written by the service role
CREATE POLICY "Org members can view referral sync runs"
  ON referral_sync_runs FOR SELECT
  TO authenticated
  USING (program_id IN (
    SELECT id FROM referral_programs WHERE organization_id IN (SELECT get_user_org_ids())
  ));

COMMIT;
