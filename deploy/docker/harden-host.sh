#!/usr/bin/env bash
# Harden the server that runs N-Health (Debian/Ubuntu). Safe to run more than once.
#
#   curl -fsSL https://raw.githubusercontent.com/AbuBkrrr/NHealth/main/deploy/docker/harden-host.sh -o harden-host.sh
#   sudo bash harden-host.sh                 # firewall, fail2ban, automatic security updates
#   sudo bash harden-host.sh --keys-only     # also turn off password logins over SSH (only after you have a key!)
#
# What it does:
#  1. Firewall (ufw): only SSH, HTTP (80) and HTTPS (443) are reachable. Docker containers publish nothing
#     (N-Health's database and API are on private Docker networks), so nothing else needs to be open.
#  2. fail2ban: an IP that guesses SSH passwords wrongly 5 times is blocked for an hour.
#  3. unattended-upgrades: Debian/Ubuntu security fixes install themselves every night.
#  4. With --keys-only: SSH accepts keys only (no passwords) and root logs in with a key only. It refuses to do this
#     unless an authorized key exists, so you cannot lock yourself out.
set -Eeuo pipefail
[ "$(id -u)" -eq 0 ] || { echo "Run as root (sudo bash $0)"; exit 1; }
KEYS_ONLY=0; [ "${1:-}" = "--keys-only" ] && KEYS_ONLY=1
ok() { printf '\033[32m✔\033[0m %s\n' "$*"; }
warn() { printf '\033[33m!\033[0m %s\n' "$*"; }

export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq ufw fail2ban unattended-upgrades >/dev/null
ok "Packages: ufw, fail2ban, unattended-upgrades"

# --- 1. firewall -------------------------------------------------------------------
SSH_PORTS=$(sshd -T 2>/dev/null | awk '$1=="port"{print $2}' | sort -u)
[ -n "$SSH_PORTS" ] || SSH_PORTS=22
for p in $SSH_PORTS; do ufw allow "$p/tcp" >/dev/null; done
ufw allow 80/tcp >/dev/null
ufw allow 443/tcp >/dev/null
ufw default deny incoming >/dev/null
ufw default allow outgoing >/dev/null
ufw --force enable >/dev/null
ok "Firewall on: SSH ($SSH_PORTS), 80 and 443 open; everything else closed"
if docker ps --format '{{.Ports}}' 2>/dev/null | grep -q '0.0.0.0'; then
  warn "Some container publishes a port on all addresses (docker ps shows 0.0.0.0:...). Docker bypasses ufw for those - check they should be public."
fi

# --- 2. fail2ban -------------------------------------------------------------------
cat > /etc/fail2ban/jail.d/nhealth-sshd.local <<EOF
[sshd]
enabled = true
port = $(echo $SSH_PORTS | tr ' ' ',')
maxretry = 5
findtime = 10m
bantime = 1h
EOF
systemctl enable --now fail2ban >/dev/null 2>&1 || true
systemctl restart fail2ban >/dev/null 2>&1 || true
ok "fail2ban: 5 wrong SSH logins = 1 hour ban"

# --- 3. automatic security updates --------------------------------------------------
cat > /etc/apt/apt.conf.d/20auto-upgrades <<'EOF'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
APT::Periodic::AutocleanInterval "7";
EOF
systemctl enable --now unattended-upgrades >/dev/null 2>&1 || true
ok "Security updates install automatically every night"

# --- 4. SSH keys only (opt-in) ------------------------------------------------------
if [ "$KEYS_ONLY" = 1 ]; then
  if ! grep -qsE '^(ssh-|ecdsa-|sk-)' /root/.ssh/authorized_keys /home/*/.ssh/authorized_keys 2>/dev/null; then
    warn "No SSH key found in any authorized_keys file - password logins left ON so you are not locked out."
    warn "Add your key first (on your computer: ssh-copy-id root@THIS-SERVER), then run again with --keys-only."
  else
    cat > /etc/ssh/sshd_config.d/10-nhealth-keys-only.conf <<'EOF'
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin prohibit-password
PubkeyAuthentication yes
MaxAuthTries 4
EOF
    if sshd -t; then systemctl reload ssh 2>/dev/null || systemctl reload sshd; ok "SSH: keys only, no passwords"; else rm -f /etc/ssh/sshd_config.d/10-nhealth-keys-only.conf; warn "sshd rejected the change - nothing changed"; fi
    warn "Keep this window open and test a NEW ssh login with your key before closing it."
  fi
else
  warn "SSH still accepts passwords. After adding an SSH key, run: sudo bash $0 --keys-only"
fi
echo
ok "Done. Status: ufw status verbose | fail2ban-client status sshd"
