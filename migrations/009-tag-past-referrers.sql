-- The AWeber sync adds the "first-referral" tag the first time it writes a
-- referrer's count. This makes the next sync write existing counts again, so
-- people who already have referrals get the tag too.
-- Requires 003. Run AFTER deploying the app version that ships with this file.

UPDATE referrers r SET synced_count = 0
FROM referral_programs p
WHERE p.id = r.program_id
  AND p.provider = 'aweber'
  AND r.conversion_count > 0;
