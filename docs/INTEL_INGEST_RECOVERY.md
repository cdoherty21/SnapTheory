# Recover sportsbook/warehouse ingestion

Migration `supabase/intel/017_ingest_dimensions.sql` repairs the exhausted `intel.sports_id_seq` without changing retained IDs, foreign keys, historical odds, or RPC permissions. The old upsert consumed an identity even when the reference code already existed. New ingestion only allocates identity values for new sport, league and book codes. Same-provider collectors serialize, and an older capture cannot overwrite newer saved market metadata or quotes.

## Before applying

1. Use a scratch database first. Apply `001_core.sql`, `002_functions.sql`, and `003_seed.sql` with the standard Supabase roles and Vault available.
2. In the scratch database only, run `select setval('intel.sports_id_seq',32767,true)` to reproduce production exhaustion. Apply `017_ingest_dimensions.sql`, then run `tests/dimension_identity_test.sql` and `tests/ingest_test.sql` from `supabase/intel/`.
3. Review `pg_sequences`, the highest existing ID, and current function privileges. On December 11 the live sports counter was 32,767 with 22 existing sports; no migration was applied by this repair.

## After an approved rollout

Apply during a normal low-traffic window. The migration stops if it cannot lock safely or if no ID is available above the highest retained sport. Verify the deployed RPC definition and roles, then verify ordinary scheduled sportsbook captures and archive output. Do not replay historical odds with a new timestamp or reset any other sequence to hide an ingest error.
