-- Migration 026: Drop unused ai_usage table.
-- The prototype scopes AI assistance to deterministic cards and bounded phrasing
-- without metering usage or billing in the application database.

DROP TABLE IF EXISTS finos.ai_usage CASCADE;
