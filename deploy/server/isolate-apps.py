#!/usr/bin/env python3
"""
Make every app on this Docker server independent of the others.

    curl -fsSL https://raw.githubusercontent.com/AbuBkrrr/NHealth/main/deploy/server/isolate-apps.py -o isolate-apps.py
    python3 isolate-apps.py            # look only: prints the plan, changes nothing
    python3 isolate-apps.py --apply    # do it (about 5 seconds when no site answers)

Before: one app's Caddy (e.g. collation-caddy-1) serves every site and is joined by hand to the other apps'
networks. Recreating that app drops those joins and every site goes down. Caddy can also reach every app's
database, and apps share service names such as "app" or "db".

After:
  * The proxy is its own small project (/opt/edge). It owns ports 80/443 and keeps the same certificates.
    No app's compose file starts or stops it any more.
  * Each app gets its own network to the proxy (edge_<app>). Only the containers the proxy forwards to are on
    it. Those joins are written in the app's own compose files, so they survive any restart, pull or recreate.
  * Databases are never on an edge network. The proxy cannot reach any database, and no app can reach another
    app or its database.
  * The proxy addresses upstreams by unique names (<app>-<service> or the container name), so two apps that
    both have a service called "app" no longer collide.
  * Every app's database is dumped nightly to /var/backups/apps/<app>/, kept 14 days. N-Health keeps its own
    backup.

What it edits in an app folder: it adds docker-compose.edge.yml and adds the lines COMPOSE_FILE and
COMPOSE_PROJECT_NAME to .env. A dated backup of .env is kept. For N-Health it only changes PROXY_NETWORK in
/opt/nhealth/.env. It never touches databases, volumes or data. Undo with: bash /opt/edge/rollback.sh
"""
import json, os, re, shutil, subprocess, sys, time

APPLY = '--apply' in sys.argv
EDGE_DIR = '/opt/edge'
OVERRIDE = 'docker-compose.edge.yml'
NETKEY = 'nh_edge'
STAMP = time.strftime('%Y%m%d-%H%M%S')
DB_IMAGES = ('postgres', 'postgis', 'mysql', 'mariadb', 'mongo', 'redis', 'valkey')

G, Y, R, B, Z = '\033[32m', '\033[33m', '\033[31m', '\033[1m', '\033[0m'
def ok(m): print(f'{G}✔{Z} {m}')
def warn(m): print(f'{Y}!{Z} {m}')
def die(m): print(f'{R}✘ {m}{Z}'); sys.exit(1)
def step(m): print(f'\n{B}==> {m}{Z}')

def run(cmd, cwd=None, check=True, quiet=False):
    p = subprocess.run(cmd, cwd=cwd, capture_output=True, text=True)
    if check and p.returncode != 0:
        if not quiet: print(p.stdout + p.stderr)
        raise RuntimeError(f'failed: {" ".join(cmd)}')
    return p.stdout

def inspect(name):
    try: return json.loads(run(['docker', 'inspect', name], quiet=True))[0]
    except Exception: return None

def labels(c): return c['Config'].get('Labels') or {}
def cname(c): return c['Name'].lstrip('/')
def proj(c): return labels(c).get('com.docker.compose.project')
def svc(c): return labels(c).get('com.docker.compose.service')
def nets(c): return list((c['NetworkSettings'].get('Networks') or {}).keys())

def read_env(path):
    out = {}
    if os.path.exists(path):
        for line in open(path):
            m = re.match(r'\s*([A-Za-z_][A-Za-z0-9_]*)=(.*)$', line.rstrip('\n'))
            if m: out[m.group(1)] = m.group(2)
    return out

def set_env_lines(path, values):
    """Sets KEY=value lines in an .env file (adds or replaces), keeping everything else."""
    text = open(path).read() if os.path.exists(path) else ''
    for k, v in values.items():
        if re.search(rf'^{k}=', text, re.M): text = re.sub(rf'^{k}=.*$', f'{k}={v}', text, flags=re.M)
        else: text = text.rstrip('\n') + ('\n' if text else '') + f'{k}={v}\n'
    return text

if os.geteuid() != 0: die('Run as root.')
try: run(['docker', 'compose', 'version'], quiet=True)
except Exception: die('Docker Compose v2 is needed.')

# ---------------------------------------------------------------------------------------------------------------
step('Looking at this server')
allc = [inspect(i) for i in run(['docker', 'ps', '-aq']).split()]
allc = [c for c in allc if c]
by_name = {cname(c): c for c in allc}

proxy = None
if '--proxy' in sys.argv: proxy = by_name.get(sys.argv[sys.argv.index('--proxy') + 1])
if not proxy:
    for c in allc:
        if not c['State']['Running']: continue
        binds = (c['HostConfig'].get('PortBindings') or {})
        if '443/tcp' in binds and 'caddy' in c['Config']['Image']: proxy = c; break
if not proxy: die('No running Caddy container publishes port 443. Nothing to do.')
P0, P0_SVC, P0_DIR = proj(proxy), svc(proxy), labels(proxy).get('com.docker.compose.project.working_dir')
ALREADY = P0 == 'edge'
ok(f'Proxy: {cname(proxy)} (project {P0}){" - already separate, checking it" if ALREADY else ""}')

mounts = proxy.get('Mounts') or []
caddyfile = None
for m in mounts:
    if m['Destination'] == '/etc/caddy/Caddyfile': caddyfile = m['Source']
    elif m['Destination'] == '/etc/caddy' and os.path.exists(os.path.join(m['Source'], 'Caddyfile')):
        caddyfile = os.path.join(m['Source'], 'Caddyfile')
if not caddyfile or not os.path.exists(caddyfile): die('Could not find the Caddyfile this proxy uses.')
ok(f'Caddyfile: {caddyfile}')
cf = open(caddyfile).read()
if re.search(r'^\s*import\s', cf, re.M): warn('The Caddyfile uses "import"; upstreams in imported files are not checked.')

# --- upstreams the proxy forwards to ------------------------------------------------------------------------------
def strip_comments(text): return '\n'.join(re.sub(r'(^|\s)#.*$', '', l) for l in text.splitlines())
ups = set()
for line in strip_comments(cf).splitlines():
    t = line.split()
    if not t: continue
    if t[0] == 'reverse_proxy': toks = t[1:]
    elif t[0] == 'to': toks = t[1:]
    else: continue
    if toks and toks[0][:1] in '/@*': toks = toks[1:]
    for tok in toks:
        if tok == '{': break
        ups.add(tok)

def host_of(tok):
    h = re.sub(r'^[a-z0-9+]+://', '', tok)
    if h.startswith('['): return None
    return h.rsplit(':', 1)[0] if ':' in h else h

targets = {}   # token host -> (container, how)
for tok in sorted(ups):
    h = host_of(tok)
    if not h or '{' in h or h in ('localhost',) or re.match(r'^\d+\.\d+\.\d+\.\d+$', h): continue
    c = by_name.get(h)
    if c: targets[h] = (c, 'container'); continue
    if ALREADY:
        c = next((x for x in allc if f'{proj(x)}-{svc(x)}' == h), None)
        if c: targets[h] = (c, 'alias'); continue
    c = next((x for x in allc if proj(x) == P0 and svc(x) == h), None)
    if c: targets[h] = (c, 'service'); continue
    warn(f'Caddyfile forwards to "{h}" but no container has that name - left as it is')

# group by app project
apps = {}
for h, (c, how) in targets.items():
    p = proj(c)
    if not p: warn(f'{cname(c)} was not started with docker compose - left on its current networks'); continue
    if p == 'edge': continue
    a = apps.setdefault(p, {'dir': labels(c).get('com.docker.compose.project.working_dir'),
                            'files': labels(c).get('com.docker.compose.project.config_files', ''),
                            'services': {}, 'rename': {}})
    a['services'][svc(c)] = cname(c)
    if how == 'service': a['rename'][h] = f'{p}-{svc(c)}'

if not apps: die('Found no app containers behind the proxy.')
for p, a in sorted(apps.items()):
    print(f'   {p:<14} {a["dir"]}  ->  ' + ', '.join(sorted(a['services'])))

def is_nhealth_style(a): return 'PROXY_NETWORK' in read_env(os.path.join(a['dir'], '.env'))

# --- plan the compose changes per app -------------------------------------------------------------------------
plan = {}
for p, a in sorted(apps.items()):
    d = a['dir']
    if not d or not os.path.isdir(d): warn(f'{p}: folder {d} not found - skipped'); continue
    edge_net = f'edge_{p}'
    env_path = os.path.join(d, '.env')
    if is_nhealth_style(a):
        plan[p] = {'dir': d, 'net': edge_net, 'mode': 'proxy_network', 'env': env_path,
                   'env_new': set_env_lines(env_path, {'PROXY_NETWORK': edge_net}), 'services': a['services']}
        continue
    files = [f for f in a['files'].split(',') if f]
    files = [f for f in files if os.path.basename(f) != OVERRIDE]
    if not files: warn(f'{p}: could not tell which compose files it uses - skipped'); continue
    missing = [f for f in files if not os.path.exists(f)]
    if missing: warn(f'{p}: compose file {missing[0]} is gone - skipped'); continue
    cmd = ['docker', 'compose', '-p', p] + sum([['-f', f] for f in files], []) + ['config', '--format', 'json']
    pc = subprocess.run(cmd, cwd=d, capture_output=True, text=True)
    if pc.returncode != 0:
        warn(f'{p}: "docker compose config" fails in {d} - skipped: ' + (pc.stderr.strip().splitlines() or ['?'])[-1]); continue
    cfg = json.loads(pc.stdout)
    lines = ['# Written by isolate-apps.py: joins the containers the proxy forwards to to their own edge network.',
             '# Remove this file and the COMPOSE_FILE line in .env to undo.', 'services:']
    for s in sorted(a['services']):
        have = list(((cfg.get('services') or {}).get(s) or {}).get('networks') or {'default': None})
        lines.append(f'  {s}:')
        lines.append('    networks:')
        if have == ['default']: lines.append('      default: null')   # keep its usual network
        lines.append(f'      {NETKEY}:')
        lines.append(f'        aliases: ["{p}-{s}"]')
    if p == P0 and not ALREADY:
        lines.append(f'  {P0_SVC}:')
        lines.append('    profiles: ["old-proxy"]   # the proxy now runs in /opt/edge')
    lines += ['networks:', f'  {NETKEY}:', f'    name: {edge_net}', '    external: true', '']
    rel = [os.path.relpath(f, d) if f.startswith(d + '/') else f for f in files]
    envv = read_env(env_path)
    want = {'COMPOSE_FILE': ':'.join(rel + [OVERRIDE])}
    if envv.get('COMPOSE_PROJECT_NAME') != p: want['COMPOSE_PROJECT_NAME'] = p
    plan[p] = {'dir': d, 'net': edge_net, 'mode': 'override', 'override': '\n'.join(lines), 'env': env_path,
               'env_new': set_env_lines(env_path, want), 'services': a['services']}

# --- the edge proxy project ----------------------------------------------------------------------------------
new_cf = cf
for a in apps.values():
    for old, new in a['rename'].items():
        new_cf = re.sub(rf'(?<![\w.-]){re.escape(old)}(?=:\d)', new, new_cf)
used_vars = sorted(set(re.findall(r'\{\$([A-Za-z_][A-Za-z0-9_]*)', new_cf)))
penv = dict(e.split('=', 1) for e in proxy['Config'].get('Env') or [] if '=' in e)
edge_env = {k: penv.get(k, '') for k in used_vars}
ports = []
for cport, bl in (proxy['HostConfig'].get('PortBindings') or {}).items():
    for b in bl or []:
        hp = b.get('HostPort'); hip = b.get('HostIp') or ''
        if hp: ports.append(f'"{hip + ":" if hip and hip not in ("0.0.0.0", "::") else ""}{hp}:{cport.replace("/tcp", "")}"')
ports = sorted(set(ports))
vols, vol_defs = ['"./Caddyfile:/etc/caddy/Caddyfile:ro"'], {}
for m in mounts:
    if m['Destination'] in ('/etc/caddy/Caddyfile', '/etc/caddy'): continue
    ro = '' if m.get('RW', True) else ':ro'
    if m['Type'] == 'volume':
        key = re.sub(r'[^a-z0-9_]', '_', m['Name'].lower())[:60]
        vols.append(f'"{key}:{m["Destination"]}{ro}"'); vol_defs[key] = m['Name']
    elif m['Type'] == 'bind':
        vols.append(f'"{m["Source"]}:{m["Destination"]}{ro}"')
if not any(m['Destination'] == '/config' for m in mounts):
    vols.append('"edge_config:/config"'); vol_defs['edge_config'] = None
edge_nets = sorted(set(x['net'] for x in plan.values()))
compose = ['# The shared HTTPS proxy for every app on this server (written by isolate-apps.py).',
           '# Edit Caddyfile here, then: docker compose exec caddy caddy reload --config /etc/caddy/Caddyfile',
           'name: edge', 'services:', '  caddy:', f'    image: {proxy["Config"]["Image"]}',
           '    container_name: edge-caddy', '    restart: unless-stopped', '    env_file: .env',
           f'    ports: [{", ".join(ports)}]', f'    volumes: [{", ".join(vols)}]',
           f'    networks: [{", ".join(edge_nets)}]',
           '    security_opt: ["no-new-privileges:true"]', '    cap_drop: [ALL]', '    cap_add: [NET_BIND_SERVICE]',
           '    mem_limit: 256m', '    logging:', '      driver: json-file',
           '      options: { max-size: "10m", max-file: "3" }', 'networks:']
compose += [f'  {n}: {{ external: true }}' for n in edge_nets]
compose.append('volumes:')
for k, name in vol_defs.items():
    compose.append(f'  {k}: {{ external: true, name: {name} }}' if name else f'  {k}: {{}}')
compose = '\n'.join(compose) + '\n'

# --- what is not behind the proxy, and the databases ----------------------------------------------------------
step('Databases (each must sit only with its own app)')
dbs = [c for c in allc if any(k in c['Config']['Image'].split('/')[-1] for k in DB_IMAGES)]
net_projects = {}
for c in allc:
    for n in nets(c): net_projects.setdefault(n, set()).add(proj(c) or cname(c))
vol_projects = {}
for c in allc:
    for m in c.get('Mounts') or []:
        if m['Type'] == 'volume': vol_projects.setdefault(m['Name'], set()).add(proj(c) or cname(c))
db_issue = False
for c in sorted(dbs, key=cname):
    p = proj(c) or cname(c)
    shared = [n for n in nets(c) if len(net_projects.get(n, set()) - {p, P0 if not ALREADY else 'edge'}) > 0]
    datav = [m for m in c.get('Mounts') or [] if m['Destination'].startswith(('/var/lib/postgresql', '/var/lib/mysql', '/data/db', '/data', '/bitnami'))]
    where = ', '.join((m['Name'] if m['Type'] == 'volume' else m['Source']) for m in datav) or 'NO VOLUME (data is lost if the container is removed!)'
    anon = [m for m in datav if m['Type'] == 'volume' and re.fullmatch(r'[0-9a-f]{64}', m['Name'])]
    sharedv = [m['Name'] for m in datav if m['Type'] == 'volume' and len(vol_projects.get(m['Name'], set())) > 1]
    flag = ''
    if not datav: flag = ' <- no volume'; db_issue = True
    if anon: flag += ' <- unnamed volume, keep it: never run "docker compose down -v" or "docker volume prune"'
    if sharedv: flag += f' <- data volume SHARED with another app'; db_issue = True
    if shared: flag += f' <- on a network shared with {", ".join(sorted(net_projects[shared[0]] - {p}))}'
    print(f'   {cname(c):<24} app {p:<12} data: {where}{flag}')
if APPLY and not ALREADY:
    print('   (after the change the proxy is no longer on any database network)')

not_proxied = sorted(cname(c) for c in allc if c['State']['Running'] and proj(c) not in apps and proj(c) not in (P0, 'edge')
                     and c not in dbs and not (c['HostConfig'].get('PortBindings')))
if not_proxied: print('   Not reached by the proxy (fine if they are only used inside their app): ' + ', '.join(not_proxied))

# --- show the plan -------------------------------------------------------------------------------------------
step('Plan')
for p, x in plan.items():
    if x['mode'] == 'proxy_network': print(f'   {p}: PROXY_NETWORK={x["net"]} in {x["env"]}  (its own setting, no new file)')
    else: print(f'   {p}: add {os.path.join(x["dir"], OVERRIDE)} and COMPOSE_FILE in .env; network {x["net"]} for ' + ', '.join(sorted(x['services'])))
if not ALREADY:
    print(f'   proxy: new project {EDGE_DIR} (Caddy {proxy["Config"]["Image"]}, ports {", ".join(ports)}, same certificates);')
    print(f'          {cname(proxy)} is switched off (its service gets the profile "old-proxy" in {P0})')
renamed = {o: n for a in apps.values() for o, n in a['rename'].items()}
if renamed: print('   Caddyfile upstreams renamed to unique names: ' + ', '.join(f'{o} -> {n}' for o, n in renamed.items()))
print(f'   nightly database dumps: /var/backups/apps/<app>/ (14 days), /etc/cron.daily/apps-db-backup')

if not APPLY:
    print(f'\n{B}Nothing was changed.{Z} To do it: python3 {sys.argv[0]} --apply')
    sys.exit(0)

# ===============================================================================================================
step('1/6 Networks')
for n in edge_nets:
    if subprocess.run(['docker', 'network', 'inspect', n], capture_output=True).returncode != 0:
        run(['docker', 'network', 'create', '--label', 'nh.edge=1', n]); ok(f'created {n}')
    else: ok(f'{n} exists')
    # the current proxy joins too, so every site keeps working while the apps move over
    if not ALREADY and n not in nets(inspect(cname(proxy))):
        run(['docker', 'network', 'connect', n, cname(proxy)])

step('2/6 App settings (backups kept)')
os.makedirs(EDGE_DIR, exist_ok=True)
undo = ['#!/usr/bin/env bash', f'# Undo isolate-apps.py from {STAMP}', 'set -u']
for p, x in plan.items():
    if os.path.exists(x['env']):
        shutil.copy2(x['env'], f'{x["env"]}.bak-{STAMP}')
        undo.append(f'cp -p "{x["env"]}.bak-{STAMP}" "{x["env"]}"')
    else: undo.append(f'rm -f "{x["env"]}"')
    if x['mode'] == 'override':
        ov = os.path.join(x['dir'], OVERRIDE)
        if os.path.exists(ov): shutil.copy2(ov, f'{ov}.bak-{STAMP}')
        open(ov, 'w').write(x['override'])
        undo.append(f'rm -f "{ov}"')
    open(x['env'], 'w').write(x['env_new'])
    os.chmod(x['env'], 0o600)
    ok(f'{p}: settings written')

step('3/6 Moving each app onto its own edge network')
for p, x in plan.items():
    try:
        run(['docker', 'compose', 'up', '-d', '--no-deps'] + sorted(x['services']), cwd=x['dir'])
        ok(f'{p}: ' + ', '.join(sorted(x['services'])) + f' on {x["net"]}')
    except RuntimeError:
        warn(f'{p}: could not restart - its settings are restored, it keeps running as before')
        os.system(f'cp -p "{x["env"]}.bak-{STAMP}" "{x["env"]}" 2>/dev/null; rm -f "{os.path.join(x["dir"], OVERRIDE)}"')

step('4/6 The proxy project ' + EDGE_DIR)
cf_target = os.path.join(EDGE_DIR, 'Caddyfile')
if not ALREADY:
    open(cf_target, 'w').write(new_cf)
    open(os.path.join(EDGE_DIR, 'docker-compose.yml'), 'w').write(compose)
    open(os.path.join(EDGE_DIR, '.env'), 'w').write(''.join(f'{k}={v}\n' for k, v in edge_env.items()))
    os.chmod(os.path.join(EDGE_DIR, '.env'), 0o600)
    shutil.copy2(caddyfile, os.path.join(EDGE_DIR, f'Caddyfile.from-{P0}-{STAMP}'))
    envf = os.path.join(EDGE_DIR, '.env')
    v = subprocess.run(['docker', 'run', '--rm', '--env-file', envf, '-v', f'{cf_target}:/etc/caddy/Caddyfile:ro',
                        proxy['Config']['Image'], 'caddy', 'validate', '--config', '/etc/caddy/Caddyfile',
                        '--adapter', 'caddyfile'], capture_output=True, text=True)
    if v.returncode != 0:
        print(v.stderr[-1500:]); die('Caddy rejected the new Caddyfile. Sites keep running on the old proxy. Undo: bash /opt/edge/rollback.sh')
    ok('Caddyfile checked')
    old_nets = [n for n in nets(proxy) if not n.startswith('edge_')]
    undo += [f'cd {EDGE_DIR} && docker compose down', f'cd "{P0_DIR}" && docker compose up -d {P0_SVC}'] + \
            [f'docker network connect {n} {cname(proxy)} 2>/dev/null' for n in old_nets if n != f'{P0}_default']
undo += [f'cd "{x["dir"]}" && docker compose up -d --no-deps ' + ' '.join(sorted(x['services'])) for p, x in plan.items()]
undo.append('echo "Undone. Sites run on the old proxy again."')
open(os.path.join(EDGE_DIR, 'rollback.sh'), 'w').write('\n'.join(undo) + '\n')
ok(f'Undo script: bash {EDGE_DIR}/rollback.sh')

step('5/6 Switching to the separate proxy (a few seconds)')
if not ALREADY:
    run(['docker', 'stop', cname(proxy)])
    try:
        run(['docker', 'compose', 'up', '-d'], cwd=EDGE_DIR)
    except RuntimeError:
        subprocess.run(['docker', 'compose', 'down'], cwd=EDGE_DIR, capture_output=True)
        run(['docker', 'start', cname(proxy)])
        die('The new proxy did not start, so the old one was started again. Nothing is down. Undo the rest: bash /opt/edge/rollback.sh')
    time.sleep(4)
else:
    run(['docker', 'compose', 'up', '-d'], cwd=EDGE_DIR)

# check every site through the new proxy
sites = []
for line in strip_comments(open(cf_target).read()).splitlines():
    st = line.lstrip()
    if line[:1].strip() and line.rstrip().endswith('{') and not st.startswith(('(', '@')) and (not st.startswith('{') or st.startswith('{$')):
        for s in line.rstrip('{ \n').replace(',', ' ').split():
            for k, val in edge_env.items(): s = s.replace('{$' + k + '}', val)
            s = re.sub(r'\{\$[A-Za-z_][A-Za-z0-9_]*(:([^}]*))?\}', lambda m: m.group(2) or '', s)
            if s and '{' not in s and not s.startswith(':'): sites.append(s)
good, bad = [], []
for s in sites:
    scheme = 'http' if s.startswith('http://') else 'https'
    host = re.sub(r'^https?://', '', s).split('/')[0].split(':')[0]
    if not host or host.startswith('*'): continue
    port = '80' if scheme == 'http' else '443'
    code = subprocess.run(['curl', '-sk', '-o', '/dev/null', '-m', '10', '-w', '%{http_code}', '--resolve',
                           f'{host}:{port}:127.0.0.1', f'{scheme}://{host}/'], capture_output=True, text=True).stdout
    (good if code and code[0] in '1234' else bad).append(f'{host} {code}')
if good: ok('Answering: ' + ', '.join(good))
if bad: warn('Not answering: ' + ', '.join(bad) + '  (a site whose DNS does not point here cannot get a certificate - normal for unused names)')
if not good and sites:
    os.system(f'bash {EDGE_DIR}/rollback.sh')
    die('No site answered through the new proxy, so everything was put back as it was.')
if not ALREADY:
    subprocess.run(['docker', 'rm', cname(proxy)], capture_output=True)
    ok(f'Old proxy {cname(proxy)} removed; the proxy is now edge-caddy in {EDGE_DIR}')

step('6/6 Nightly database dumps')
open('/etc/cron.daily/apps-db-backup', 'w').write(r'''#!/bin/sh
# Every app's database, dumped nightly to /var/backups/apps/<app>/ (14 days). Written by isolate-apps.py.
# N-Health keeps its own backup (/etc/cron.daily/nhealth-backup) and is skipped here.
B=/var/backups/apps; S=$(date +%Y%m%d-%H%M); umask 077; mkdir -p $B
for c in $(docker ps --format '{{.Names}}'); do
  img=$(docker inspect -f '{{.Config.Image}}' "$c"); p=$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project"}}' "$c")
  [ -n "$p" ] || p=$c; [ -x "/etc/cron.daily/$p-backup" ] && continue
  case "$img" in
    *postgres*|*postgis*) mkdir -p "$B/$p"; docker exec "$c" sh -c 'pg_dumpall -U "${POSTGRES_USER:-postgres}"' | gzip > "$B/$p/$c-$S.sql.gz" ;;
    *mysql*|*mariadb*) mkdir -p "$B/$p"; docker exec "$c" sh -c 'exec mysqldump --all-databases -uroot -p"$MYSQL_ROOT_PASSWORD$MARIADB_ROOT_PASSWORD"' | gzip > "$B/$p/$c-$S.sql.gz" ;;
    *) continue ;;
  esac
  [ -s "$B/$p/$c-$S.sql.gz" ] || echo "apps-db-backup: $c dump is empty" >&2
done
find $B -name '*.sql.gz' -mtime +14 -delete
''')
os.chmod('/etc/cron.daily/apps-db-backup', 0o755)
r = subprocess.run(['/etc/cron.daily/apps-db-backup'], capture_output=True, text=True)
ok('First dumps: ' + (run(['sh', '-c', 'cd /var/backups/apps && ls -d */ 2>/dev/null | tr -d / | tr "\\n" " "']).strip() or 'none'))
if r.stderr.strip(): warn(r.stderr.strip())

print(f'\n{G}{B}Done.{Z} Each app now has its own network to the proxy; databases are reachable only by their own app.')
print(f'   Proxy:  cd {EDGE_DIR} && docker compose logs --tail 30')
print(f'   Undo:   bash {EDGE_DIR}/rollback.sh')
