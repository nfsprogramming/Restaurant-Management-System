#!/bin/sh
# =============================================================================
# Alertmanager entrypoint — renders ${VAR:-default} placeholders from the
# container environment, then starts Alertmanager.
#
# Rationale: prom/alertmanager (v0.27/v0.28) has NO --config.expand-env flag,
# but the shipped alertmanager.yml intentionally keeps webhook URLs outside
# the file (secret store -> container env). This script does the substitution
# with plain sed so no credentials ever live in the repo.
# =============================================================================
set -eu

escape_sed() {
  printf '%s' "$1" | sed -e 's/[\\&|]/\\&/g'
}

alert_url="$(escape_sed "${ALERT_WEBHOOK_URL:-http://alert-sink.invalid/}")"
critical_url="$(escape_sed "${CRITICAL_WEBHOOK_URL:-http://alert-sink.invalid/}")"

sed \
  -e "s|\${ALERT_WEBHOOK_URL:-http://alert-sink.invalid/}|${alert_url}|g" \
  -e "s|\${CRITICAL_WEBHOOK_URL:-http://alert-sink.invalid/}|${critical_url}|g" \
  /etc/alertmanager/alertmanager.yml > /tmp/alertmanager.yml

exec /bin/alertmanager --config.file=/tmp/alertmanager.yml "$@"
