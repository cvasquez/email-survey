-- Email Survey Tool Database Schema
-- Run this in your Supabase SQL Editor
-- For existing installations, run migrations/001-add-organizations.sql instead

-- ============================================================
-- Organizations
-- ============================================================

CREATE TABLE organizations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at TIMESTAMP WITH TIME ZONE DEFAULT now(),
  name TEXT NOT NULL,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL
);

ALTER TABLE organizations ENABLE ROW LEVEL SECURITY;

CREATE TABLE organization_members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at TIMESTAMP WITH TIME ZONE DEFAULT now(),
  organization_id UUID REFERENCES organizations(id) ON DELETE CASCADE NOT NULL,
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE NOT NULL,
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('owner', 'member')),
  invited_email TEXT,
  UNIQUE (organization_id, user_id)
);

CREATE INDEX idx_org_members_org_id ON organization_members(organization_id);
CREATE INDEX idx_org_members_user_id ON organization_members(user_id);

ALTER TABLE organization_members ENABLE ROW LEVEL SECURITY;

CREATE TABLE organization_invites (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at TIMESTAMP WITH TIME ZONE DEFAULT now(),
  organization_id UUID REFERENCES organizations(id) ON DELETE CASCADE NOT NULL,
  email TEXT NOT NULL,
  invited_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('owner', 'member')),
  UNIQUE (organization_id, email)
);

CREATE INDEX idx_org_invites_email ON organization_invites(email);
CREATE INDEX idx_org_invites_org_id ON organization_invites(organization_id);

ALTER TABLE organization_invites ENABLE ROW LEVEL SECURITY;

-- ============================================================
-- Surveys
-- ============================================================

CREATE TABLE surveys (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at TIMESTAMP WITH TIME ZONE DEFAULT now(),
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT now(),
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE NOT NULL,
  organization_id UUID REFERENCES organizations(id) ON DELETE CASCADE NOT NULL,
  title TEXT NOT NULL,
  require_name BOOLEAN DEFAULT false,
  unique_link_id TEXT UNIQUE NOT NULL,
  is_active BOOLEAN DEFAULT true,
  created_by_email TEXT
);

CREATE INDEX idx_surveys_user_id ON surveys(user_id);
CREATE INDEX idx_surveys_unique_link_id ON surveys(unique_link_id);
CREATE INDEX idx_surveys_organization_id ON surveys(organization_id);

-- ============================================================
-- Responses
-- ============================================================

CREATE TABLE responses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at TIMESTAMP WITH TIME ZONE DEFAULT now(),
  survey_id UUID REFERENCES surveys(id) ON DELETE CASCADE NOT NULL,
  answer_value TEXT NOT NULL,
  free_response TEXT,
  respondent_name TEXT,
  hash_md5 TEXT,
  ip_address TEXT,
  user_agent TEXT,
  location TEXT
);

CREATE INDEX idx_responses_survey_id ON responses(survey_id);
CREATE INDEX idx_responses_hash_md5 ON responses(hash_md5) WHERE hash_md5 IS NOT NULL;
CREATE INDEX idx_responses_created_at ON responses(created_at);

-- ============================================================
-- Enable Row Level Security
-- ============================================================

ALTER TABLE surveys ENABLE ROW LEVEL SECURITY;
ALTER TABLE responses ENABLE ROW LEVEL SECURITY;

-- ============================================================
-- Helper functions (SECURITY DEFINER to avoid RLS recursion)
-- ============================================================

CREATE OR REPLACE FUNCTION get_user_org_ids()
RETURNS SETOF UUID
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
  SELECT organization_id FROM organization_members WHERE user_id = auth.uid()
$$;

CREATE OR REPLACE FUNCTION get_user_owner_org_ids()
RETURNS SETOF UUID
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
  SELECT organization_id FROM organization_members WHERE user_id = auth.uid() AND role = 'owner'
$$;

-- ============================================================
-- RLS: Organizations
-- ============================================================

CREATE POLICY "Members can view their organizations"
  ON organizations FOR SELECT
  TO authenticated
  USING (id IN (SELECT get_user_org_ids()));

CREATE POLICY "Authenticated users can create organizations"
  ON organizations FOR INSERT
  TO authenticated
  WITH CHECK (true);

CREATE POLICY "Owners can update their organizations"
  ON organizations FOR UPDATE
  TO authenticated
  USING (id IN (SELECT get_user_owner_org_ids()));

CREATE POLICY "Owners can delete their organizations"
  ON organizations FOR DELETE
  TO authenticated
  USING (id IN (SELECT get_user_owner_org_ids()));

-- ============================================================
-- RLS: Organization Members
-- ============================================================

CREATE POLICY "Members can view org members"
  ON organization_members FOR SELECT
  TO authenticated
  USING (organization_id IN (SELECT get_user_org_ids()));

-- No INSERT policy: people join by accepting an invite, through the server

CREATE POLICY "Owners or self can remove members"
  ON organization_members FOR DELETE
  TO authenticated
  USING (
    organization_id IN (SELECT get_user_owner_org_ids())
    OR user_id = auth.uid()
  );

-- ============================================================
-- RLS: Organization Invites
-- ============================================================

CREATE POLICY "Members can view org invites"
  ON organization_invites FOR SELECT
  TO authenticated
  USING (organization_id IN (SELECT get_user_org_ids()));

CREATE POLICY "Owners can create invites"
  ON organization_invites FOR INSERT
  TO authenticated
  WITH CHECK (organization_id IN (SELECT get_user_owner_org_ids()));

CREATE POLICY "Owners can delete invites"
  ON organization_invites FOR DELETE
  TO authenticated
  USING (organization_id IN (SELECT get_user_owner_org_ids()));

-- ============================================================
-- RLS: Surveys (org-based access)
-- ============================================================

-- No public SELECT policy: the server returns single surveys by link ID

CREATE POLICY "Org members can view surveys"
  ON surveys FOR SELECT
  TO authenticated
  USING (organization_id IN (SELECT get_user_org_ids()));

CREATE POLICY "Org members can create surveys"
  ON surveys FOR INSERT
  TO authenticated
  WITH CHECK (organization_id IN (SELECT get_user_org_ids()));

CREATE POLICY "Org members can update surveys"
  ON surveys FOR UPDATE
  TO authenticated
  USING (organization_id IN (SELECT get_user_org_ids()));

CREATE POLICY "Org members can delete surveys"
  ON surveys FOR DELETE
  TO authenticated
  USING (organization_id IN (SELECT get_user_org_ids()));

-- ============================================================
-- RLS: Responses
-- ============================================================

-- No INSERT or UPDATE policies: public submissions go through the server

CREATE POLICY "Org members can view responses"
  ON responses FOR SELECT
  TO authenticated
  USING (
    survey_id IN (
      SELECT id FROM surveys WHERE organization_id IN (SELECT get_user_org_ids())
    )
  );

-- ============================================================
-- Triggers
-- ============================================================

CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ language 'plpgsql';

CREATE TRIGGER update_surveys_updated_at
  BEFORE UPDATE ON surveys
  FOR EACH ROW
  EXECUTE FUNCTION update_updated_at_column();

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
  -- Where each subscriber's share code is saved (AWeber programs only)
  aweber_share_field TEXT NOT NULL DEFAULT 'share_code',
  -- When every subscriber was last checked for a share code
  codes_checked_at TIMESTAMP WITH TIME ZONE,
  last_synced_at TIMESTAMP WITH TIME ZONE,
  sync_locked_at TIMESTAMP WITH TIME ZONE,
  sync_state JSONB,
  sync_error TEXT,
  CHECK (
    provider <> 'aweber'
    OR (aweber_list_id IS NOT NULL AND aweber_ref_field IS NOT NULL AND aweber_count_field IS NOT NULL)
  ),
  -- Two programs writing different counts to one field would overwrite each other
  UNIQUE (organization_id, aweber_list_id, aweber_count_field),
  CONSTRAINT referral_programs_share_field_key
    UNIQUE (organization_id, aweber_list_id, aweber_share_field)
);

CREATE TABLE referrers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
  program_id UUID REFERENCES referral_programs(id) ON DELETE CASCADE NOT NULL,
  external_id TEXT NOT NULL,
  share_code TEXT UNIQUE NOT NULL,
  -- A code made by the signup page after share_code was already set. Both work.
  signup_code TEXT UNIQUE,
  click_count INTEGER NOT NULL DEFAULT 0,
  conversion_count INTEGER NOT NULL DEFAULT 0,
  -- The count last written to AWeber
  synced_count INTEGER NOT NULL DEFAULT 0,
  needs_sync BOOLEAN GENERATED ALWAYS AS (conversion_count <> synced_count) STORED,
  -- Filled in by the AWeber sync
  email TEXT,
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
  links_added INTEGER NOT NULL DEFAULT 0,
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
