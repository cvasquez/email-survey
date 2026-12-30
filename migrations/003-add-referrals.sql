-- Referral tracking: programs, referrers, events, AWeber connection
-- Requires 001 and 002.

BEGIN;

-- ============================================================
-- Referrals
-- ============================================================

-- OAuth tokens for an org's AWeber account. RLS is enabled with no policies on
-- purpose: only the service role may read these rows.
CREATE TABLE aweber_connections (
  organization_id UUID PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT now(),
  account_id TEXT NOT NULL,
  access_token TEXT NOT NULL,
  refresh_token TEXT NOT NULL,
  expires_at TIMESTAMP WITH TIME ZONE NOT NULL
);

CREATE TABLE referral_programs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
  organization_id UUID REFERENCES organizations(id) ON DELETE CASCADE NOT NULL,
  name TEXT NOT NULL,
  link_id TEXT UNIQUE NOT NULL,
  destination_url TEXT NOT NULL,
  is_active BOOLEAN DEFAULT true NOT NULL,
  -- 'pixel': conversions reported by the thank-you page snippet (any ESP)
  -- 'aweber': conversions read from the AWeber list, counts written back to it
  provider TEXT NOT NULL DEFAULT 'pixel' CHECK (provider IN ('pixel', 'aweber')),
  aweber_list_id TEXT,
  aweber_ref_field TEXT,
  aweber_count_field TEXT,
  last_synced_at TIMESTAMP WITH TIME ZONE,
  sync_locked_at TIMESTAMP WITH TIME ZONE,
  sync_state JSONB,
  sync_error TEXT,
  CHECK (
    provider <> 'aweber'
    OR (aweber_list_id IS NOT NULL AND aweber_ref_field IS NOT NULL AND aweber_count_field IS NOT NULL)
  ),
  -- Two programs writing different counts to one field would overwrite each other
  UNIQUE (organization_id, aweber_list_id, aweber_count_field)
);

CREATE TABLE referrers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
  program_id UUID REFERENCES referral_programs(id) ON DELETE CASCADE NOT NULL,
  external_id TEXT NOT NULL,
  share_code TEXT UNIQUE NOT NULL,
  click_count INTEGER NOT NULL DEFAULT 0,
  conversion_count INTEGER NOT NULL DEFAULT 0,
  -- The count last written to AWeber
  synced_count INTEGER NOT NULL DEFAULT 0,
  needs_sync BOOLEAN GENERATED ALWAYS AS (conversion_count <> synced_count) STORED,
  aweber_subscriber_link TEXT,
  aweber_lookup_failed_at TIMESTAMP WITH TIME ZONE,
  UNIQUE (program_id, external_id)
);

CREATE INDEX idx_referrers_leaderboard ON referrers(program_id, conversion_count DESC, click_count DESC);
CREATE INDEX idx_referrers_needs_sync ON referrers(program_id) WHERE needs_sync;

CREATE TABLE referral_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
  program_id UUID REFERENCES referral_programs(id) ON DELETE CASCADE NOT NULL,
  referrer_id UUID REFERENCES referrers(id) ON DELETE CASCADE NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('click', 'conversion')),
  -- Who signed up. NULL for clicks and for anonymous conversions.
  referred_id TEXT,
  ip_address TEXT,
  user_agent TEXT,
  is_suspected_bot BOOLEAN NOT NULL DEFAULT false,
  -- A person can be referred once per program (NULLs are distinct)
  UNIQUE (program_id, referred_id)
);

CREATE INDEX idx_referral_events_referrer ON referral_events(referrer_id);
CREATE INDEX idx_referral_events_ip ON referral_events(program_id, ip_address, created_at) WHERE type = 'conversion';

CREATE OR REPLACE FUNCTION count_referral_event()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT NEW.is_suspected_bot THEN
    UPDATE referrers SET
      click_count = click_count + (NEW.type = 'click')::int,
      conversion_count = conversion_count + (NEW.type = 'conversion')::int
    WHERE id = NEW.referrer_id;
  END IF;
  RETURN NULL;
END;
$$;

CREATE TRIGGER count_referral_event_trigger
  AFTER INSERT ON referral_events
  FOR EACH ROW
  EXECUTE FUNCTION count_referral_event();

-- Take the sync lock on a program; returns no row if another run holds it.
-- (PostgREST can't do this: it re-applies "or" filters to the updated rows.)
CREATE OR REPLACE FUNCTION claim_referral_sync(p_program_id UUID)
RETURNS SETOF referral_programs
LANGUAGE sql
SET search_path = public
AS $$
  UPDATE referral_programs SET sync_locked_at = now()
  WHERE id = p_program_id
    AND provider = 'aweber'
    AND (sync_locked_at IS NULL OR sync_locked_at < now() - interval '2 minutes')
  RETURNING *
$$;

REVOKE EXECUTE ON FUNCTION claim_referral_sync(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION claim_referral_sync(UUID) TO service_role;

ALTER TABLE aweber_connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE referral_programs ENABLE ROW LEVEL SECURITY;
ALTER TABLE referrers ENABLE ROW LEVEL SECURITY;
ALTER TABLE referral_events ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Org members can view referral programs"
  ON referral_programs FOR SELECT
  TO authenticated
  USING (organization_id IN (SELECT get_user_org_ids()));

CREATE POLICY "Org members can create referral programs"
  ON referral_programs FOR INSERT
  TO authenticated
  WITH CHECK (organization_id IN (SELECT get_user_org_ids()));

CREATE POLICY "Org members can update referral programs"
  ON referral_programs FOR UPDATE
  TO authenticated
  USING (organization_id IN (SELECT get_user_org_ids()));

CREATE POLICY "Org members can delete referral programs"
  ON referral_programs FOR DELETE
  TO authenticated
  USING (organization_id IN (SELECT get_user_org_ids()));

-- Referrers and events are only written by the service role
CREATE POLICY "Org members can view referrers"
  ON referrers FOR SELECT
  TO authenticated
  USING (program_id IN (
    SELECT id FROM referral_programs WHERE organization_id IN (SELECT get_user_org_ids())
  ));

CREATE POLICY "Org members can view referral events"
  ON referral_events FOR SELECT
  TO authenticated
  USING (program_id IN (
    SELECT id FROM referral_programs WHERE organization_id IN (SELECT get_user_org_ids())
  ));

COMMIT;
