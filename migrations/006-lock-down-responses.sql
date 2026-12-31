-- Survey responses are written by the server only. The public key could
-- otherwise add or change responses directly, skipping bot checks and dedup.

DROP POLICY IF EXISTS "Anyone can submit responses" ON responses;
DROP POLICY IF EXISTS "allow_anon_insert_responses" ON responses;
DROP POLICY IF EXISTS "allow_anon_update_responses" ON responses;
DROP POLICY IF EXISTS "allow_auth_insert_responses" ON responses;
