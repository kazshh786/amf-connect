#!/usr/bin/env bash
set +x
set -Eeuo pipefail

# Run from the host after preparing the protected environment. No host Node,
# Compose installation, public reverse proxy, or systemd unit is required.
readonly stage_dir=/opt/amf-connect-staging
readonly env_file="$stage_dir/.env.staging"
readonly ca_file="$stage_dir/supabase-ca.crt"
readonly api_name=amf-connect-staging-api
readonly scheduler_name=amf-connect-staging-scheduler
readonly network_name=amf-connect-staging
readonly image="${1:-amf-connect-staging:2083e61}"

die() { printf '%s\n' "$1" >&2; exit 1; }
[[ $# -le 1 ]] || die 'Usage: start.sh [existing-local-image-tag]'
[[ -n "$image" && "$image" != *[[:space:]]* ]] || die 'An existing local image tag is required.'
[[ -d "$stage_dir" && ! -L "$stage_dir" ]] || die 'The staging directory is missing or unsafe.'
[[ -f "$env_file" && ! -L "$env_file" ]] || die 'The protected staging environment file is missing.'
[[ "$(stat -c '%a' "$env_file")" == 600 && "$(stat -c '%h' "$env_file")" == 1 ]] ||
  die 'The environment file must have mode 0600 and no hard links.'
[[ -f "$ca_file" && ! -L "$ca_file" ]] || die 'The Supabase CA certificate is missing.'

docker=(docker)
if (( EUID != 0 )); then docker=(sudo --non-interactive docker); fi
"${docker[@]}" info >/dev/null 2>&1 || die 'Authorized Docker access is unavailable.'
"${docker[@]}" image inspect "$image" >/dev/null 2>&1 || die 'Build the staging image before starting it.'
for name in "$api_name" "$scheduler_name"; do
  if "${docker[@]}" container inspect "$name" >/dev/null 2>&1; then
    die 'A staging container name already exists; nothing has been replaced.'
  fi
done
if "${docker[@]}" network inspect "$network_name" >/dev/null 2>&1; then
  die 'The staging network already exists; nothing has been replaced.'
fi

# Validate with the image's Node runtime; suppress Docker errors so malformed
# environment lines can never be echoed back as diagnostic output.
"${docker[@]}" run --rm --pull never --network none --read-only \
  --memory 128m --memory-swap 128m --cpus 0.5 \
  --cap-drop ALL --security-opt no-new-privileges:true \
  --env-file "$env_file" \
  --mount "type=bind,src=$ca_file,dst=/run/amf/supabase-ca.crt,readonly" \
  --entrypoint node "$image" --input-type=module -e '
    import { readFileSync } from "node:fs";
    import { X509Certificate } from "node:crypto";
    try {
      for (const key of ["DATABASE_URL", "SUPABASE_URL", "SUPABASE_PUBLISHABLE_KEY", "APP_ORIGIN"])
        if (!process.env[key]?.trim()) throw new Error();
      if (Object.hasOwn(process.env, "AMF_DATABASE_PASSWORD")) throw new Error();
      if (process.env.NODE_TLS_REJECT_UNAUTHORIZED === "0") throw new Error();
      const db = new URL(process.env.DATABASE_URL);
      if (db.protocol !== "postgresql:" || db.hostname !== "aws-1-eu-west-2.pooler.supabase.com" ||
          db.port !== "5432" || db.pathname !== "/postgres" ||
          db.username !== "amf_staging_runtime.qasgliawnpetgdxmevch" || !db.password ||
          db.searchParams.get("sslmode") !== "verify-full" ||
          db.searchParams.get("sslrootcert") !== "/run/amf/supabase-ca.crt" || db.hash ||
          [...db.searchParams].length !== 2) throw new Error();
      const auth = new URL(process.env.SUPABASE_URL);
      if (auth.origin !== "https://qasgliawnpetgdxmevch.supabase.co" ||
          auth.pathname !== "/" || auth.search || auth.hash || auth.username || auth.password) throw new Error();
      const origin = new URL(process.env.APP_ORIGIN);
      if (!["http:", "https:"].includes(origin.protocol) || origin.username || origin.password ||
          origin.pathname !== "/" || origin.search || origin.hash) throw new Error();
      new X509Certificate(readFileSync("/run/amf/supabase-ca.crt"));
    } catch { process.exit(1); }
  ' >/dev/null 2>&1 || die 'Staging configuration is missing, unprepared, invalid, or the certificate is unreadable.'

api_id= scheduler_id= network_id= completed=false
cleanup() {
  local status=$?
  trap - EXIT
  if [[ "$completed" != true ]]; then
    [[ -z "$scheduler_id" ]] || "${docker[@]}" rm --force "$scheduler_id" >/dev/null 2>&1 || true
    [[ -z "$api_id" ]] || "${docker[@]}" rm --force "$api_id" >/dev/null 2>&1 || true
    [[ -z "$network_id" ]] || "${docker[@]}" network rm "$network_id" >/dev/null 2>&1 || true
  fi
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

network_id=$("${docker[@]}" network create --label org.almahdifoundation.environment=staging "$network_name")
common=(
  --pull never --restart unless-stopped --init
  --network "$network_id"
  --read-only --tmpfs /tmp:rw,nosuid,nodev,size=128m
  --cap-drop ALL --security-opt no-new-privileges:true
  --env-file "$env_file"
  --env NODE_ENV=production --env AMF_DEMO_MODE=false
  --env ALLOW_LIVE_DELIVERY=false --env ALLOW_ACCOUNT_INVITES=false
  --env REQUIRE_ADMIN_MFA=true --env TRUSTED_PROXY_IPS=none
  --mount "type=bind,src=$ca_file,dst=/run/amf/supabase-ca.crt,readonly"
  --label org.almahdifoundation.environment=staging
  --log-driver json-file --log-opt max-size=10m --log-opt max-file=3
)
api_id=$("${docker[@]}" create "${common[@]}" --name "$api_name" \
  --memory 1g --memory-swap 1g --cpus 1 \
  --env HOST=0.0.0.0 --env PORT=5100 \
  --publish 127.0.0.1:5100:5100 "$image" 2>/dev/null) ||
  die 'The staging API container could not be created.'
"${docker[@]}" start "$api_id" >/dev/null 2>&1 ||
  die 'The staging API could not start; check the local port and configuration.'

"${docker[@]}" exec "$api_id" node --input-type=module -e '
  const deadline = Date.now() + 90000;
  let ready = false;
  while (Date.now() < deadline) {
    try {
      const response = await fetch("http://127.0.0.1:5100/health/ready", { signal: AbortSignal.timeout(3000) });
      await response.body?.cancel();
      if (response.status === 200) { ready = true; break; }
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
  if (!ready) process.exit(1);
  try {
    const response = await fetch("http://127.0.0.1:5100/v1/bootstrap", { signal: AbortSignal.timeout(5000) });
    await response.body?.cancel();
    if (response.status !== 401) process.exit(1);
  } catch { process.exit(1); }
  ' >/dev/null 2>&1 || die 'API readiness or the unauthenticated access check failed; new staging containers will be removed.'

scheduler_id=$("${docker[@]}" create "${common[@]}" --name "$scheduler_name" \
  --memory 256m --memory-swap 256m --cpus 0.5 --no-healthcheck \
  "$image" sh -c '
    trap "exit 0" TERM INT
    while :; do
      node --import tsx scripts/automation.ts
      node --import tsx scripts/deliveries.ts
      sleep 60 &
      wait "$!"
    done
  ' 2>/dev/null) || die 'The staging scheduler could not be created; new staging containers will be removed.'
"${docker[@]}" start "$scheduler_id" >/dev/null 2>&1 ||
  die 'The staging scheduler could not start; new staging containers will be removed.'

completed=true
printf '%s\n' 'Private AMF staging started on loopback port 5100. Invitations and external deliveries remain disabled.'
