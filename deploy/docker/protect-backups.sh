#!/usr/bin/env bash
# N-Health: encrypt the nightly backups, copy them off the server, and test a restore.
# NDPA s.39 (security of processing) - a stolen server or backup disk must not expose patient data,
# and a backup only counts if it can be restored.
#
#   sudo bash protect-backups.sh                      # once: create the backup key, encrypt from now on
#   sudo bash protect-backups.sh --offsite user@host:/path   # also copy each night's backup to another machine (over SSH)
#   sudo bash protect-backups.sh --test-restore KEYFILE      # restore the newest backup into a scratch database and check it
#
# The PRIVATE key is printed once and NOT kept on this server. Save it in a password manager and on paper
# in a safe place. Without it no one - including you - can read the backups.
set -euo pipefail
ETC=/etc/nhealth; D=/var/backups/nhealth; CRON=/etc/cron.daily/nhealth-backup
[ "$(id -u)" = 0 ] || { echo "Run with sudo"; exit 1; }
mkdir -p $ETC $D; chmod 700 $ETC $D
command -v age >/dev/null || { apt-get update -qq && apt-get install -y -qq age; }

install_cron() {
cat > $CRON <<'EOF'
#!/bin/sh
# N-Health nightly backup: database + uploaded files, encrypted with age, 14 days kept in /var/backups/nhealth,
# copied off the server when /etc/nhealth/backup-offsite is set (see deploy/docker/protect-backups.sh).
set -e
D=/var/backups/nhealth; mkdir -p $D; chmod 700 $D; S=$(date +%Y%m%d-%H%M); K=/etc/nhealth/backup.pub
if [ -s $K ]; then
  docker exec nhealth-db pg_dump -Fc -U nhealth nhealth | age -R $K > $D/db-$S.dump.age
  docker cp nhealth-api:/app/apps/backend/uploads - 2>/dev/null | gzip | age -R $K > $D/uploads-$S.tar.gz.age || true
else
  docker exec nhealth-db pg_dump -Fc -U nhealth nhealth > $D/db-$S.dump
  docker cp nhealth-api:/app/apps/backend/uploads - 2>/dev/null | gzip > $D/uploads-$S.tar.gz || true
fi
find $D -type f -mtime +14 -delete
if [ -s /etc/nhealth/backup-offsite ]; then
  rsync -a -e "ssh -i /etc/nhealth/backup-ssh -o StrictHostKeyChecking=accept-new" $D/*-$S.* "$(cat /etc/nhealth/backup-offsite)/" \
    && date -Is > /etc/nhealth/last-offsite || echo "offsite copy failed" >&2
fi
EOF
chmod 755 $CRON
}

case "${1:-}" in
--test-restore)
  KEY="${2:?Give the private key file: --test-restore /root/backup.key}"
  F=$(ls -t $D/db-*.dump.age 2>/dev/null | head -1); [ -n "$F" ] || { echo "No encrypted backup in $D yet"; exit 1; }
  echo "Restoring $F into a scratch database..."
  docker exec nhealth-db dropdb -U nhealth --if-exists nhealth_restore_test
  docker exec nhealth-db createdb -U nhealth nhealth_restore_test
  age -d -i "$KEY" "$F" | docker exec -i nhealth-db pg_restore -U nhealth -d nhealth_restore_test --no-owner
  N=$(docker exec nhealth-db psql -U nhealth -d nhealth_restore_test -tAc 'select count(*) from "User"')
  docker exec nhealth-db dropdb -U nhealth nhealth_restore_test
  echo "$(date -Is) restored $(basename "$F"): $N users" | tee -a $ETC/restore-tests.log
  echo "OK. Now delete the key file from this server: shred -u $KEY"
  ;;
--offsite)
  T="${2:?Give the target: --offsite user@host:/path}"
  [ -f $ETC/backup-ssh ] || ssh-keygen -q -t ed25519 -N '' -C nhealth-backup -f $ETC/backup-ssh
  echo "$T" > $ETC/backup-offsite; install_cron
  echo "Add this line to ~/.ssh/authorized_keys of that user on the other machine, then run: $CRON"
  cat $ETC/backup-ssh.pub
  ;;
"")
  if [ ! -s $ETC/backup.pub ]; then
    T=$(mktemp); age-keygen -o "$T" 2>/dev/null
    age-keygen -y "$T" > $ETC/backup.pub
    echo "=================== SAVE THIS PRIVATE KEY NOW (shown once) ==================="
    cat "$T"
    echo "============================================================================="
    shred -u "$T"
  else
    echo "Backup key already set up ($ETC/backup.pub)."
  fi
  install_cron
  $CRON
  ls $D/*.age >/dev/null 2>&1 && find $D -type f \( -name '*.dump' -o -name '*.tar.gz' \) -delete
  echo "Done. Backups are now encrypted:"; ls -lh $D | tail -5
  ;;
*) sed -n 2,11p "$0"; exit 1 ;;
esac
