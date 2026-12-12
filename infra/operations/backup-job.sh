#!/usr/bin/env bash
source "$(dirname "${BASH_SOURCE[0]}")/common.sh"
staging_only
lock_operations
private_dir "${AR_MAP_BACKUP_ROOT:?set encrypted backup directory}"
private_dir "${AR_MAP_DENIAL_ROOT:?set independent protected ledger directory}"
[[ "$AR_MAP_BACKUP_ROOT" != "$AR_MAP_DENIAL_ROOT" && "$AR_MAP_BACKUP_ROOT/" != "$AR_MAP_DENIAL_ROOT/"* && "$AR_MAP_DENIAL_ROOT/" != "$AR_MAP_BACKUP_ROOT/"* ]] || die 'SEPARATE_STORAGE_REQUIRED'
[[ "$(stat -c %d "$AR_MAP_BACKUP_ROOT")" != "$(stat -c %d "$AR_MAP_DENIAL_ROOT")" ]] || die 'INDEPENDENT_FILESYSTEM_REQUIRED'
[[ "${AR_MAP_BACKUP_STORAGE_VERIFIED:-}" == YES ]] || die 'VERIFY_ENCRYPTION_AND_RETENTION'
[[ "${PGDATABASE:-}" == *_staging && "${PGSSLMODE:-}" == verify-full && -n "${PGHOST:-}" && -n "${RECOVERY_DATABASE_URL:-}" ]] || die 'STAGING_TLS_DATABASE_REQUIRED'
# Verify ledger and dump target are configured for the same database; never print URLs.
node --input-type=module -e '
try {
 const u=new URL(process.env.RECOVERY_DATABASE_URL);
 if(!["postgres:","postgresql:"].includes(u.protocol)||u.hostname!==process.env.PGHOST||decodeURIComponent(u.pathname.slice(1))!==process.env.PGDATABASE||(u.port||"5432")!==(process.env.PGPORT||"5432")||u.search||u.hash)throw Error();
}catch{console.error("BACKUP_LEDGER_DATABASE_MISMATCH");process.exit(1)}'
stamp="$(date -u +%Y%m%dT%H%M%SZ)-$(cat /proc/sys/kernel/random/uuid)"
work="$(mktemp -d "$AR_MAP_BACKUP_ROOT/.incomplete-$stamp-XXXXXX")"
ledger_work="$(mktemp -d "$AR_MAP_DENIAL_ROOT/.incomplete-$stamp-XXXXXX")"
cleanup(){ rm -rf -- "$work" "$ledger_work"; }
trap cleanup EXIT
# Backup is never a proof of the latest denial state. Export independently after dump.
bash "$repo_root/server/deploy/backup.sh" "$work/archive"
(cd "$work/archive"; sha256sum -c SHA256SUMS >/dev/null)
pg_restore --list < "$work/archive/database.dump" >/dev/null
node "$repo_root/server/deploy/denial-ledger.mjs" export "$ledger_work/denials.json"
(cd "$ledger_work"; sha256sum denials.json > SHA256SUMS)
chmod 600 "$ledger_work/SHA256SUMS"
# Flush files and directories before publishing. Same-filesystem atomic rename.
sync -f "$ledger_work"
mv -T -- "$ledger_work" "$AR_MAP_DENIAL_ROOT/$stamp"
sync -f "$AR_MAP_DENIAL_ROOT"
printf '%s\n' "$stamp" > "$work/archive/DENIAL_SNAPSHOT_ID"
printf '%s\n' 'staging' > "$work/archive/ENVIRONMENT"
sync -f "$work"
mv -T -- "$work/archive" "$AR_MAP_BACKUP_ROOT/$stamp"
sync -f "$AR_MAP_BACKUP_ROOT"
echo 'STAGING_BACKUP_COMPLETE'
# No automatic deletion or recovery release. A later denial snapshot is mandatory.
