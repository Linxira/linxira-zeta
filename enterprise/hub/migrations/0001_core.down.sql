-- Reverse of 0001_core.up.sql. Intended for development only.

DROP TABLE IF EXISTS team_usage_counters;
DROP TABLE IF EXISTS org_usage_counters;
DROP TABLE IF EXISTS request_ledger;
DROP TABLE IF EXISTS usage_events;
DROP TABLE IF EXISTS audit_events;
DROP TABLE IF EXISTS api_keys;
DROP TABLE IF EXISTS team_quotas;
DROP TABLE IF EXISTS org_quotas;
DROP TABLE IF EXISTS team_entitlements;
DROP TABLE IF EXISTS org_entitlements;
DROP TABLE IF EXISTS principals;
DROP TABLE IF EXISTS teams;
DROP TABLE IF EXISTS orgs;

DROP FUNCTION IF EXISTS zeta_hub_reject_audit_mutation();
DROP FUNCTION IF EXISTS zeta_hub_org_quota_covers_teams();
DROP FUNCTION IF EXISTS zeta_hub_team_quota_within_org();
DROP FUNCTION IF EXISTS zeta_hub_org_grant_removable();
DROP FUNCTION IF EXISTS zeta_hub_team_entitlement_covered();
