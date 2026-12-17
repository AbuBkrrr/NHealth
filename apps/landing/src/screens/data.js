// Reference lists used across screens.
export const SPECIALTIES = {
  DOCTOR: ['General Practice', 'Family Medicine', 'Internal Medicine', 'Cardiology', 'Paediatrics', 'Obstetrics & Gynaecology', 'General Surgery', 'Orthopaedics', 'Neurology', 'Psychiatry', 'Dermatology', 'Ophthalmology', 'ENT', 'Urology', 'Nephrology', 'Oncology', 'Endocrinology', 'Gastroenterology', 'Pulmonology', 'Haematology', 'Infectious Disease', 'Radiology', 'Anaesthesiology', 'Emergency Medicine', 'Public Health'],
  NURSE: ['General Nursing', 'Midwifery', 'Paediatric Nursing', 'Critical Care', 'Home Care', 'Elderly Care', 'Wound Care', 'Mental Health Nursing', 'Community Health', 'Post-operative Care'],
  PHARMACY: ['Retail Pharmacy', 'Hospital Pharmacy', 'Pharmacy Chain', 'Online Pharmacy', 'Wholesale'],
  LAB: ['Diagnostic Center (lab + imaging)', 'Medical Laboratory', 'Radiology & Imaging (X-ray, scan, CT, MRI)', 'Ultrasound / Scan centre', 'Cardiac diagnostics (ECG, Echo)', 'Pathology', 'Molecular / PCR'],
  AMBULANCE: ['Basic Life Support (BLS)', 'Advanced Life Support (ALS)', 'Patient Transport', 'Neonatal Transport', 'Air Ambulance'],
};
export const PROVIDER_ROLES = [
  ['DOCTOR', '👨‍⚕️', 'Doctor'], ['SPECIALIST', '🦷', 'Allied health specialist (dentist, optometrist, physio…)'], ['PHARMACY', '💊', 'Pharmacy'], ['PHARMACIST', '🧑‍⚕️', 'Pharmacist'], ['LAB', '🔬', 'Diagnostic Center'], ['AMBULANCE', '🚑', 'Ambulance'], ['NURSE', '👩‍⚕️', 'Nurse'], ['INSTITUTION', '🏥', 'Institution'],
];
// Professions on the doctor profile; the server's /config list wins when loaded. Only doctors and dentists are "Dr.".
export const PROFESSIONS = [
  ['DENTIST', 'Dentist', 'MDCN', ['General Dentistry', 'Orthodontics', 'Oral & Maxillofacial Surgery', 'Paediatric Dentistry', 'Periodontics', 'Prosthodontics', 'Restorative Dentistry']],
  ['OPTOMETRIST', 'Optometrist', 'ODORBN', ['Eye examination & glasses', 'Contact lenses', 'Low vision', 'Paediatric optometry']],
  ['DISPENSING_OPTICIAN', 'Dispensing optician', 'ODORBN', ['Glasses fitting & dispensing', 'Contact lens dispensing']],
  ['PHYSIOTHERAPIST', 'Physiotherapist', 'MRTB', ['Musculoskeletal', 'Sports injury', 'Neurological rehabilitation', 'Stroke rehabilitation', 'Paediatric physiotherapy', 'Cardiopulmonary']],
  ['OCCUPATIONAL_THERAPIST', 'Occupational therapist', 'MRTB', ['Rehabilitation & daily living', 'Paediatric OT', 'Mental health OT']],
  ['SPEECH_THERAPIST', 'Speech therapist', 'MRTB', ['Speech & language delay', 'Stammering', 'Swallowing difficulty', 'Voice disorders']],
  ['AUDIOLOGIST', 'Audiologist', 'MRTB', ['Hearing test', 'Hearing aids', 'Tinnitus', 'Paediatric audiology']],
  ['DIETITIAN', 'Dietitian', 'DRBN', ['Clinical nutrition', 'Diabetes & weight management', 'Paediatric nutrition', 'Sports nutrition']],
  ['PHARMACIST', 'Pharmacist', 'PCN', ['Medication review & counselling', 'Chronic disease care (diabetes, hypertension)', 'Clinical pharmacy', 'Vaccination & immunisation', 'Family planning advice', 'Home medication management']],
  ['CLINICAL_PSYCHOLOGIST', 'Clinical psychologist', 'NPA', ['Counselling & therapy', 'Anxiety & depression', 'Child psychology', 'Addiction']],
];
// "Dr." is added only when the name doesn't already start with it (people often type "Dr Musa" themselves).
const hasDr = (n) => /^\s*(dr|doctor)\b\.?/i.test(n || '');
export const drName = (name, profession) => (!hasDr(name) && (!profession || profession === 'DOCTOR' || profession === 'DENTIST') ? 'Dr. ' : '') + (name || '');
export const professionLabel = (p) => (PROFESSIONS.find((x) => x[0] === p) || [0, 'Doctor'])[1];
export const INSTITUTION_TYPES = [['HOSPITAL', '🏥 Hospital'], ['CLINIC', '🏥 Clinic'], ['DIAGNOSTIC', '🔬 Diagnostic Center'], ['MATERNITY', '🤱 Maternity'], ['SPECIALIST', '⚕️ Specialist Centre'], ['OTHER', 'Other']];
export const COUNTRIES = [['NG', '🇳🇬 Nigeria', 'NGN', 'Africa/Lagos'], ['GH', '🇬🇭 Ghana', 'GHS', 'Africa/Accra'], ['KE', '🇰🇪 Kenya', 'KES', 'Africa/Nairobi'], ['ZA', '🇿🇦 South Africa', 'ZAR', 'Africa/Johannesburg'], ['EG', '🇪🇬 Egypt', 'EGP', 'Africa/Cairo'], ['UG', '🇺🇬 Uganda', 'UGX', 'Africa/Kampala'], ['TZ', '🇹🇿 Tanzania', 'TZS', 'Africa/Dar_es_Salaam'], ['RW', '🇷🇼 Rwanda', 'RWF', 'Africa/Kigali'], ['SN', '🇸🇳 Senegal', 'XOF', 'Africa/Dakar'], ['CI', "🇨🇮 Côte d'Ivoire", 'XOF', 'Africa/Abidjan'], ['GB', '🇬🇧 United Kingdom', 'GBP', 'Europe/London'], ['US', '🇺🇸 United States', 'USD', 'America/New_York'], ['CA', '🇨🇦 Canada', 'USD', 'America/Toronto'], ['DE', '🇩🇪 Germany', 'EUR', 'Europe/Berlin'], ['FR', '🇫🇷 France', 'EUR', 'Europe/Paris'], ['AE', '🇦🇪 UAE', 'USD', 'Asia/Dubai'], ['IN', '🇮🇳 India', 'USD', 'Asia/Kolkata']];
export const NG_STATES = ['Abia', 'Adamawa', 'Akwa Ibom', 'Anambra', 'Bauchi', 'Bayelsa', 'Benue', 'Borno', 'Cross River', 'Delta', 'Ebonyi', 'Edo', 'Ekiti', 'Enugu', 'FCT', 'Gombe', 'Imo', 'Jigawa', 'Kaduna', 'Kano', 'Katsina', 'Kebbi', 'Kogi', 'Kwara', 'Lagos', 'Nasarawa', 'Niger', 'Ogun', 'Ondo', 'Osun', 'Oyo', 'Plateau', 'Rivers', 'Sokoto', 'Taraba', 'Yobe', 'Zamfara'];
export const BLOOD = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];
export const GENOTYPES = ['AA', 'AS', 'AC', 'SS', 'SC', 'CC'];
export const ORGANS = ['Kidney', 'Liver', 'Heart', 'Lungs', 'Pancreas', 'Corneas', 'Skin', 'Bone marrow', 'Intestines', 'Heart valves'];
export const ROLE_CLS = { DOCTOR: 'doctor-title', PHARMACY: 'pharmacy-title', LAB: 'lab-title', AMBULANCE: 'ambulance-title', NURSE: 'nurse-title', INSTITUTION: 'institution-title', ADMIN: 'admin-title' };
export const BTN = { DOCTOR: 'btn-doctor', PHARMACY: 'btn-pharmacy', LAB: 'btn-lab', AMBULANCE: 'btn-ambulance', NURSE: 'btn-nurse', INSTITUTION: 'btn-institution', ADMIN: 'btn-admin', PATIENT: 'btn-primary' };
