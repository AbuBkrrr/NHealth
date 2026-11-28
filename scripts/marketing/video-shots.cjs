// Captures real N-Health screens (local app + demo data) for the videos.
const { chromium } = require('playwright');
const OUT = '/home/user/NHealth/marketing/video/shots/';
const API = 'http://127.0.0.1:4000/api', WEB = 'http://127.0.0.1:5173';
const login = async (email, role) => { const r = await fetch(API + '/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: 'password123', ...(role ? { role } : {}) }) }); return r.json(); };
const shots = {
  patient: ['patient.mx0affie@test.io', null, [
    ['home', '/patient/home'], ['emergency', '/patient/emergency'], ['donations', '/patient/donations'], ['providers', '/patient/providers'],
    ['appointments', '/patient/appointments'], ['pharmacy', '/patient/pharmacy'], ['orders', '/patient/orders'], ['labs', '/patient/labs'],
    ['insurance', '/patient/insurance'], ['records', '/patient/records'], ['find', '/patient/find'], ['wallet', '/patient/wallet'],
    ['support', '/support'], ['settings', '/settings'], ['notifications', '/notifications'], ['institutions', '/patient/institutions'],
    ['jobs', '/jobs'], ['book', '/book/a5f32724-e71c-4eff-ab78-0c80620382cb'], ['kyc', '/kyc'], ['donations_organ', '/patient/donations?tab=organ'], ['donations_fund', '/patient/donations?tab=fund'], ['tfa', '/settings', '#tfa'], ['tfa_app', '/settings', '#tfa', '#tf-app'],
  ]],
  doctor: ['doctor.mx0affie@test.io', 'PROVIDER', [['doctor_home', '/doctor/home'], ['doctor_requests', '/doctor/requests'], ['doctor_schedule', '/doctor/schedule']]],
  pharmacy: ['pharmacy.mx0affie@test.io', 'PROVIDER', [['pharmacy_home', '/pharmacy/home'], ['pharmacy_pos', '/pharmacy/pos'], ['pharmacy_inventory', '/pharmacy/inventory']]],
  institution: ['institution.mx0affie@test.io', 'PROVIDER', [['inst_home', '/institution/home'], ['inst_er', '/institution/er']]],
  ambulance: ['ambulance.mx0affie@test.io', 'PROVIDER', [['amb_home', '/ambulance/home']]],
  lab: ['lab.mx0affie@test.io', 'PROVIDER', [['lab_home', '/lab/home']]],
};
(async () => {
  const br = await chromium.launch();
  for (const [who, [email, role, list]] of Object.entries(shots)) {
    const s = await login(email, role);
    if (!s.token) { console.log('login failed', who, JSON.stringify(s).slice(0, 120)); continue; }
    const ctx = await br.newContext({ viewport: { width: 412, height: 892 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, geolocation: { latitude: 6.5244, longitude: 3.3792 }, permissions: ['geolocation'] });
    await ctx.addInitScript(([t, u]) => { localStorage.setItem('nh_token', t); localStorage.setItem('nh_user', JSON.stringify(u)); sessionStorage.setItem('nh_install_later', '1'); localStorage.setItem('nh_install_dismissed', '1'); }, [s.token, s.user]);
    const pg = await ctx.newPage();
    for (const [name, path, ...clicks] of list) {
      await pg.goto(WEB + '/#' + path); await pg.waitForTimeout(3500);
      for (const c of clicks) { await pg.click(c).catch((e) => console.log('click fail', c)); await pg.waitForTimeout(1500); }
      await pg.evaluate(() => { document.querySelector('#install-banner')?.remove(); document.querySelector('#help-fab')?.remove(); document.querySelector('.toast')?.remove(); document.querySelectorAll('.toast,#toast').forEach((x) => x.remove()); });
      await pg.screenshot({ path: OUT + name + '.png' });
      await pg.screenshot({ path: OUT + name + '_full.png', fullPage: true });
      console.log('ok', name);
    }
    await ctx.close();
  }
  await br.close();
})().catch((e) => { console.error(e); process.exit(1); });
