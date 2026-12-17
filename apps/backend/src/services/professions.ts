/**
 * Professions that share the doctor profile (bookings, availability, payments, search).
 * Each carries the board that licenses it in Nigeria, checked at verification.
 * Only doctors and dentists are addressed as "Dr."; only prescribers may issue medicine prescriptions.
 */
export const PROFESSIONS: Record<string, { label: string; board: string; dr?: boolean; rx?: boolean; specialties: string[] }> = {
  DOCTOR: { label: 'Doctor', board: 'MDCN (Medical and Dental Council of Nigeria)', dr: true, rx: true, specialties: [] },
  DENTIST: { label: 'Dentist', board: 'MDCN (Medical and Dental Council of Nigeria)', dr: true, rx: true,
    specialties: ['General Dentistry', 'Orthodontics', 'Oral & Maxillofacial Surgery', 'Paediatric Dentistry', 'Periodontics', 'Prosthodontics', 'Restorative Dentistry'] },
  OPTOMETRIST: { label: 'Optometrist', board: 'ODORBN (Optometrists and Dispensing Opticians Registration Board)', rx: true,
    specialties: ['Eye examination & glasses', 'Contact lenses', 'Low vision', 'Paediatric optometry'] },
  DISPENSING_OPTICIAN: { label: 'Dispensing optician', board: 'ODORBN (Optometrists and Dispensing Opticians Registration Board)',
    specialties: ['Glasses fitting & dispensing', 'Contact lens dispensing'] },
  PHYSIOTHERAPIST: { label: 'Physiotherapist', board: 'MRTB (Medical Rehabilitation Therapists Board)',
    specialties: ['Musculoskeletal', 'Sports injury', 'Neurological rehabilitation', 'Stroke rehabilitation', 'Paediatric physiotherapy', 'Cardiopulmonary'] },
  OCCUPATIONAL_THERAPIST: { label: 'Occupational therapist', board: 'MRTB (Medical Rehabilitation Therapists Board)',
    specialties: ['Rehabilitation & daily living', 'Paediatric OT', 'Mental health OT'] },
  SPEECH_THERAPIST: { label: 'Speech therapist', board: 'MRTB (Medical Rehabilitation Therapists Board)',
    specialties: ['Speech & language delay', 'Stammering', 'Swallowing difficulty', 'Voice disorders'] },
  AUDIOLOGIST: { label: 'Audiologist', board: 'MRTB (Medical Rehabilitation Therapists Board)',
    specialties: ['Hearing test', 'Hearing aids', 'Tinnitus', 'Paediatric audiology'] },
  DIETITIAN: { label: 'Dietitian', board: 'DRBN (Dietitians Registration Board of Nigeria)',
    specialties: ['Clinical nutrition', 'Diabetes & weight management', 'Paediatric nutrition', 'Sports nutrition'] },
  PHARMACIST: { label: 'Pharmacist', board: 'PCN (Pharmacy Council of Nigeria)',
    specialties: ['Medication review & counselling', 'Chronic disease care (diabetes, hypertension)', 'Clinical pharmacy', 'Vaccination & immunisation', 'Family planning advice', 'Home medication management'] },
  CLINICAL_PSYCHOLOGIST: { label: 'Clinical psychologist', board: 'NPA (Nigerian Psychological Association)',
    specialties: ['Counselling & therapy', 'Anxiety & depression', 'Child psychology', 'Addiction'] },
};
export const ALLIED = Object.keys(PROFESSIONS).filter((k) => k !== 'DOCTOR');
export const professionOf = (p?: string | null) => (p && PROFESSIONS[p] ? p : 'DOCTOR');
/** "Dr. Ada Obi" for doctors and dentists, plain name otherwise. */
/** "Dr." is added only when the name doesn't already start with it (people often type "Dr Musa" themselves). */
export const drName = (name: string, profession?: string | null) => (PROFESSIONS[professionOf(profession)].dr && !/^\s*(dr|doctor)\b\.?/i.test(name || '') ? 'Dr. ' : '') + name;
export const canPrescribe = (profession?: string | null) => !!PROFESSIONS[professionOf(profession)].rx;
