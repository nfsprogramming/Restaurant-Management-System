#!/bin/sh
# =============================================================================
# Restaurant Management System — PostgreSQL backup job
#
# Runs inside the `backup` service (postgres:17-alpine image, has pg_dump).
#
#   docker compose --profile ops run --rm backup        # single run (manual/drill)
#   host cron:  17 2 * * *  docker compose -p rms-prod --profile ops run --rm backup
#
# Produces : /backups/rms-<UTC timestamp>.dump (+ .sha256, + last_success.json)
# Rotates  : BACKUP_KEEP_DAYS daily + BACKUP_KEEP_WEEKS weekly
# Optional : copies to BACKUP_REMOTE_TARGET (rclone) when configured
# Metrics  : writes backup.prom for the node-exporter textfile collector so
#            Prometheus alerts fire on failed/missing backups.
# Exit code: non-zero on any failure so schedulers notice.
# =============================================================================
set -eu

: "${PGHOST:?PGHOST required}"
: "${PGUSER:?PGUSER required}"
: "${PGDATABASE:?PGDATABASE required}"
: "${BACKUP_KEEP_DAYS:=7}"
: "${BACKUP_KEEP_WEEKS:=4}"
: "${BACKUP_REMOTE_TARGET:=}"
OUT_DIR=/backups
METRIC_DIR=${METRIC_DIR:-/metrics-out}
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
FILE="${OUT_DIR}/${PGDATABASE}-${STAMP}.dump"
EPOCH=$(date -u +%s)

# Last successful backup timestamp survives failed runs (read from manifest).
PREV_OK=0
if [ -f "${OUT_DIR}/last_success.json" ]; then
  PREV_OK=$(sed -n 's/.*"last_success_epoch":\([0-9]*\).*/\1/p' "${OUT_DIR}/last_success.json")
  PREV_OK=${PREV_OK:-0}
fi

# write_metrics <failed:0|1> <last_success_epoch>
write_metrics() {
  mkdir -p "${METRIC_DIR}" 2>/dev/null || return 0
  {
    echo "# TYPE rms_backup_last_run_failed gauge"
    echo "rms_backup_last_run_failed ${1}"
    echo "# TYPE rms_backup_last_success_timestamp_seconds gauge"
    echo "rms_backup_last_success_timestamp_seconds ${2}"
  } > "${METRIC_DIR}/.backup.prom.tmp"
  mv "${METRIC_DIR}/.backup.prom.tmp" "${METRIC_DIR}/backup.prom"
}

fail() {
  echo "[backup] ERROR: $1" >&2
  write_metrics 1 "${PREV_OK}"
  exit 1
}

echo "[backup] starting pg_dump of ${PGDATABASE} at ${STAMP}"

# --format=custom => compressed, restorable with pg_restore
# --no-owner / --no-privileges => restore is performed by the target environment's role
pg_dump --format=custom --no-owner --no-privileges --file="${FILE}" || fail "pg_dump failed"
sha256sum "${FILE}" > "${FILE}.sha256" || fail "checksum generation failed"

SIZE=$(wc -c < "${FILE}" | tr -d ' ')
echo "[backup] wrote ${FILE} (${SIZE} bytes)"

# --- rotation ---------------------------------------------------------------
find "${OUT_DIR}" -name "${PGDATABASE}-*.dump" -type f -mtime +"${BACKUP_KEEP_DAYS}" -delete 2>/dev/null || true
find "${OUT_DIR}" -name "${PGDATABASE}-*.dump.sha256" -type f -mtime +"${BACKUP_KEEP_DAYS}" -delete 2>/dev/null || true
find "${OUT_DIR}" -name "${PGDATABASE}-*.dump" -type f -mtime +"$((BACKUP_KEEP_WEEKS * 7))" -delete 2>/dev/null || true

# --- optional off-box copy (3-2-1) -----------------------------------------
if [ -n "${BACKUP_REMOTE_TARGET}" ]; then
  echo "[backup] copying to ${BACKUP_REMOTE_TARGET}"
  if command -v rclone >/dev/null 2>&1 && [ -n "${BACKUP_REMOTE_CREDENTIALS:-}" ]; then
    printf '%s' "${BACKUP_REMOTE_CREDENTIALS}" > /tmp/rclone.conf
    rclone --config /tmp/rclone.conf copy "${FILE}" "${BACKUP_REMOTE_TARGET}" \
      && rclone --config /tmp/rclone.conf copy "${FILE}.sha256" "${BACKUP_REMOTE_TARGET}" \
      || { rm -f /tmp/rclone.conf; fail "remote copy failed"; }
    rm -f /tmp/rclone.conf
    echo "[backup] remote copy ok"
  else
    fail "remote target configured but rclone/credentials unavailable"
  fi
fi

# --- manifest + metrics -----------------------------------------------------
printf '{"last_success_utc":"%s","last_success_epoch":%s,"file":"%s","size_bytes":%s,"database":"%s"}\n' \
  "${STAMP}" "${EPOCH}" "$(basename "${FILE}")" "${SIZE}" "${PGDATABASE}" \
  > "${OUT_DIR}/last_success.json"

write_metrics 0 "${EPOCH}"
echo "[backup] OK"
