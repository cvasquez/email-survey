-- Share links in emails: each AWeber subscriber's code, saved in a custom field
-- Requires 005. Run before deploying the app version that ships with this file.

BEGIN;

ALTER TABLE referral_programs
  ADD COLUMN aweber_share_field TEXT NOT NULL DEFAULT 'share_code',
  ADD COLUMN codes_checked_at TIMESTAMP WITH TIME ZONE,
  ADD CONSTRAINT referral_programs_share_field_key
    UNIQUE (organization_id, aweber_list_id, aweber_share_field);

-- A code made by the signup page after share_code was already set. Both work.
ALTER TABLE referrers ADD COLUMN signup_code TEXT UNIQUE;

ALTER TABLE referral_sync_runs ADD COLUMN links_added INTEGER NOT NULL DEFAULT 0;

COMMIT;
