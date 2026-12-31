-- Deploy the app version that ships with this file BEFORE running it: older
-- versions read public surveys through the first policy.

-- Let anyone list every active survey, with its creator's email
DROP POLICY IF EXISTS "Anyone can view active surveys" ON surveys;

-- Let owners add people without asking them. Members now join by accepting an invite.
DROP POLICY IF EXISTS "Owners can add members" ON organization_members;
