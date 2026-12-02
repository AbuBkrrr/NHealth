/**
 * Home-care services a nurse can be booked for. Fresh graduates awaiting their NMCN licence ("GRADUATE" tier) may only
 * offer the non-clinical SUPPORT services: caregiving, observation, education and training. Clinical services
 * (injections, wound dressing, IV, medication) need a licensed nurse.
 */
export const SUPPORT_SERVICES = [
  'Elderly care & companionship', 'Post-discharge home support', 'Mother & newborn support (non-clinical)', 'Respite care',
  'Vital signs check', 'Elderly wellness check-in', 'Chronic disease adherence support', 'Home-care training for family',
  'First aid / CPR training', 'Health talk / education',
];
export const CLINICAL_SERVICES = ['Home nursing visit', 'Wound dressing', 'Injection / IV therapy', 'Post-surgery care', 'Catheter / NG tube care', 'Medication administration'];
export const isSupportService = (s: string) => SUPPORT_SERVICES.some((x) => x.toLowerCase() === String(s || '').trim().toLowerCase());
export const GRADUATE_LIMIT = 'Health support workers (graduates awaiting their licence) can only offer non-clinical support: ' + SUPPORT_SERVICES.join(', ') + '.';
