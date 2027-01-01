#!/bin/sh
# Applies the migrations to a SCRATCH database and runs the behaviour checks.
# Usage: SCRATCH_DB_URL=postgresql://user@host:5432/pivot_test sh tests/db/run.sh
# Refuses any database whose name does not contain "test" or "scratch", so production cannot be targeted.
set -eu
: "${SCRATCH_DB_URL:?set SCRATCH_DB_URL to a scratch database}"
DB_NAME=$(printf '%s' "$SCRATCH_DB_URL" | sed -E 's#.*/([^/?]+)(\?.*)?$#\1#')
case "$DB_NAME" in
  *test*|*scratch*) ;;
  *) echo "Refusing to run: database '$DB_NAME' is not a test or scratch database." >&2; exit 1 ;;
esac
HERE=$(cd "$(dirname "$0")" && pwd)
ROOT=$(cd "$HERE/../.." && pwd)
PSQL="psql $SCRATCH_DB_URL -v ON_ERROR_STOP=1 -q"
# Needs a fresh database: 0000 is not idempotent (CREATE TABLE), so re-runs must drop the database first.
$PSQL -f "$HERE/stubs.sql"
$PSQL -f "$ROOT/drizzle/migrations/0000_create_inspection_layouts.sql"
$PSQL -f "$ROOT/supabase/migrations/20270102021500_export_log_and_comparison_details.sql"
$PSQL -f "$HERE/export_log_and_diff_details.sql"
