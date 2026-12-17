import { atLagos } from '../utils/time';
import { assertDepositSettled, closeDeposit } from '../services/deposits';
import { Request, Response } from 'express';
import { drName, canPrescribe } from '../services/professions';
import { z } from 'zod';
import { prisma } from '../config/prisma';
import { ApiError } from '../utils/ApiError';
import { notify } from '../services/notify';
import { accrueForSource } from '../services/earnings';
import { refundCoinPayment } from '../services/checkout';
import { logAccess } from '../services/audit';
import { startDocument, drawField, drawTable, drawFooterNote, finishDocument } from '../utils/pdf';

/** Looks up the DoctorProfile row for the logged-in user, or throws. */
async function getDoctorProfile(userId: string) {
  const profile = await prisma.doctorProfile.findUnique({ where: { userId } });
  if (!profile) throw ApiError.notFound('Doctor profile not found');
  return profile;
}

/** Confirms this doctor has (or has had) an appointment with the given patient -
 * used to gate access to that patient's record and to prescribing for them. */
async function assertDoctorTreatsPatient(doctorId: string, patientId: string) {
  const appointment = await prisma.appointment.findFirst({ where: { doctorId, patientId } });
  if (!appointment) throw ApiError.forbidden('You have no appointment history with this patient');
}

// ---------- Profile ----------

export async function getProfile(req: Request, res: Response) {
  const profile = await prisma.doctorProfile.findUnique({
    where: { userId: req.user!.userId },
    include: { user: { select: { id: true, name: true, email: true, phone: true, avatarUrl: true } } },
  });
  if (!profile) throw ApiError.notFound('Doctor profile not found');
  res.json(profile);
}

const updateProfileSchema = z.object({
  specialty: z.string().optional(),
  hospital: z.string().optional(),
  bio: z.string().optional(),
  consultationFee: z.number().min(0).optional(),
  yearsExperience: z.number().int().min(0).optional(),
  lat: z.number().optional(),
  lng: z.number().optional(),
});

export async function updateProfile(req: Request, res: Response) {
  const data = updateProfileSchema.parse(req.body);
  const doctor = await getDoctorProfile(req.user!.userId);
  const updated = await prisma.doctorProfile.update({ where: { id: doctor.id }, data });
  res.json(updated);
}

// ---------- Appointments ----------

export async function listAppointments(req: Request, res: Response) {
  const doctor = await getDoctorProfile(req.user!.userId);
  const { status } = req.query;
  const appointments = await prisma.appointment.findMany({
    where: {
      doctorId: doctor.id,
      status: status ? (String(status) as any) : undefined,
    },
    include: { patient: { select: { id: true, userId: true, user: { select: { id: true, name: true, avatarUrl: true } } } } },
    orderBy: { scheduledAt: 'asc' },
  });
  res.json(appointments);
}

const respondSchema = z.object({
  action: z.enum(['CONFIRM', 'CANCEL', 'COMPLETE']),
  notes: z.string().optional(),
});

const ACTION_TO_STATUS = {
  CONFIRM: 'CONFIRMED',
  CANCEL: 'CANCELLED',
  COMPLETE: 'COMPLETED',
} as const;

export async function respondToAppointment(req: Request, res: Response) {
  const data = respondSchema.parse(req.body);
  const doctor = await getDoctorProfile(req.user!.userId);
  const appointment = await prisma.appointment.findUnique({ where: { id: req.params.id } });
  if (!appointment || appointment.doctorId !== doctor.id) throw ApiError.notFound('Appointment not found');

  if (data.action !== 'CANCEL') await assertDepositSettled('APPOINTMENT', appointment.id);
  const updated = await prisma.appointment.update({
    where: { id: appointment.id },
    data: { status: ACTION_TO_STATUS[data.action], notes: data.notes ?? appointment.notes },
  });

  // Let the patient know their request was actioned in real time.
  const patient = await prisma.patientProfile.findUnique({ where: { id: appointment.patientId }, select: { userId: true } });
  if (patient) {
    req.app.get('io')?.to(`user:${patient.userId}`).emit('appointment:updated', updated);
    const msg: Record<string, string> = { CONFIRMED: 'confirmed ✅', CANCELLED: 'declined', COMPLETED: 'marked completed', IN_PROGRESS: 'started' };
    await notify(patient.userId, 'appointment', 'Appointment ' + (msg[updated.status] || updated.status.toLowerCase()), `Your appointment on ${atLagos(appointment.scheduledAt)} was ${msg[updated.status] || updated.status.toLowerCase()}.${data.notes ? ' Note: ' + data.notes : ''}`, { email: true, whatsapp: updated.status === 'CONFIRMED', data: { appointmentId: appointment.id } });
  }
  if (updated.status === 'CANCELLED') await refundCoinPayment('APPOINTMENT', appointment.id, 'declined by doctor');
  if (updated.status === 'CANCELLED') await closeDeposit('APPOINTMENT', appointment.id, 'PROVIDER', 'the doctor declined');
  if (updated.status === 'COMPLETED') await accrueForSource('APPOINTMENT', appointment.id);
  // "Refer": hand the patient to another provider with a tracked referral.
  if ((req.body as any).referToUserId && patient) {
    await prisma.referral.create({ data: { fromId: req.user!.userId, toId: String((req.body as any).referToUserId), patientUserId: patient.userId, appointmentId: appointment.id, reason: data.notes || 'Specialist review' } });
    await notify(String((req.body as any).referToUserId), 'appointment', 'New referral', 'A doctor referred a patient to you.', { data: { appointmentId: appointment.id } });
  }

  res.json(updated);
}

// ---------- Patients ----------

export async function listPatients(req: Request, res: Response) {
  const doctor = await getDoctorProfile(req.user!.userId);
  const appointments = await prisma.appointment.findMany({
    where: { doctorId: doctor.id },
    select: { patientId: true },
    distinct: ['patientId'],
  });
  const patientIds = appointments.map((a) => a.patientId);
  const patients = await prisma.patientProfile.findMany({
    where: { id: { in: patientIds } },
    include: { user: { select: { id: true, name: true, avatarUrl: true } } },
  });
  res.json(patients);
}

export async function getPatientDetail(req: Request, res: Response) {
  await logAccess(req.user!.userId, (await prisma.patientProfile.findUnique({ where: { id: req.params.patientId }, select: { userId: true } }))?.userId || '', 'patient_record', 'VIEW', req.ip);
  const doctor = await getDoctorProfile(req.user!.userId);
  const patientId = req.params.patientId;
  await assertDoctorTreatsPatient(doctor.id, patientId);

  const patient = await prisma.patientProfile.findUnique({
    where: { id: patientId },
    include: { user: { select: { id: true, name: true, avatarUrl: true } } },
  });
  if (!patient) throw ApiError.notFound('Patient not found');

  const appointments = await prisma.appointment.findMany({
    where: { doctorId: doctor.id, patientId },
    orderBy: { scheduledAt: 'desc' },
  });
  const prescriptions = await prisma.prescription.findMany({
    where: { doctorId: doctor.id, patientId },
    orderBy: { issuedAt: 'desc' },
  });

  res.json({ patient, appointments, prescriptions });
}

// ---------- Prescriptions ----------

const medicationSchema = z.object({
  name: z.string().min(1),
  dosage: z.string().min(1),
  frequency: z.string().min(1),
  durationDays: z.number().int().min(1),
});

const createPrescriptionSchema = z.object({
  patientId: z.string(),
  medications: z.array(medicationSchema).min(1),
});

export async function createPrescription(req: Request, res: Response) {
  const doctor = await getDoctorProfile(req.user!.userId);
  // medicine prescriptions: doctors, dentists and optometrists only
  if (!canPrescribe(doctor.profession)) throw ApiError.forbidden('Your profession cannot issue medicine prescriptions. Write a care plan in the consultation notes instead.');
  const data = createPrescriptionSchema.parse(req.body);
  await assertDoctorTreatsPatient(doctor.id, data.patientId);

  const prescription = await prisma.prescription.create({
    data: { patientId: data.patientId, doctorId: doctor.id, medications: data.medications,
      pharmacyId: (req.body as any).pharmacyId || undefined, notes: (req.body as any).notes || undefined, appointmentId: (req.body as any).appointmentId || undefined },
  });
  // Optionally route straight to a pharmacy of the patient's choice.
  if (prescription.pharmacyId) {
    const ph = await prisma.pharmacyProfile.findUnique({ where: { id: prescription.pharmacyId }, select: { userId: true } });
    if (ph) await notify(ph.userId, 'order', 'Prescription received 📄', 'A doctor sent a prescription for a patient.', { data: { prescriptionId: prescription.id } });
  }

  const patient = await prisma.patientProfile.findUnique({ where: { id: data.patientId }, select: { userId: true } });
  if (patient) {
    req.app.get('io')?.to(`user:${patient.userId}`).emit('prescription:new', prescription);
    await notify(patient.userId, 'order', 'New prescription 💊', 'Your doctor issued a prescription. Order it from any pharmacy in the app.', { data: { prescriptionId: prescription.id } });
  }

  res.status(201).json(prescription);
}

export async function listPrescriptionsIssued(req: Request, res: Response) {
  const doctor = await getDoctorProfile(req.user!.userId);
  const { patientId } = req.query;
  const prescriptions = await prisma.prescription.findMany({
    where: { doctorId: doctor.id, patientId: patientId ? String(patientId) : undefined },
    orderBy: { issuedAt: 'desc' },
  });
  res.json(prescriptions);
}

interface Medication { name: string; dosage: string; frequency: string; durationDays: number }

export async function getPrescriptionPdf(req: Request, res: Response) {
  const doctor = await getDoctorProfile(req.user!.userId);
  const prescription = await prisma.prescription.findUnique({
    where: { id: req.params.id },
    include: {
      doctor: { include: { user: { select: { name: true } } } },
      patient: { select: { id: true, userId: true, user: { select: { name: true } } } },
    },
  });
  if (!prescription || prescription.doctorId !== doctor.id) throw ApiError.notFound('Prescription not found');

  // Prisma types this as Prisma.JsonValue, which doesn't narrow directly to
  // Medication[] with a single assertion - safe here since we know the shape
  // was validated on the way in by createPrescription's own zod schema.
  const meds = prescription.medications as unknown as Medication[];

  const h = await startDocument('Prescription', `Issued ${prescription.issuedAt.toLocaleDateString()}`);
  drawField(h, 'Patient', prescription.patient.user.name);
  drawField(h, 'Prescribed by', drName(prescription.doctor.user.name, prescription.doctor.profession));
  drawTable(
    h,
    meds.map((m) => ({ name: m.name, qty: m.dosage, amount: `${m.frequency}, ${m.durationDays}d` })),
    { name: 'MEDICATION', qty: 'DOSAGE', amount: 'SCHEDULE' }
  );
  drawFooterNote(h, 'This prescription was issued via N-Health. Present it at any partner pharmacy.');

  const pdf = await finishDocument(h);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="prescription-${prescription.id.slice(0, 8)}.pdf"`);
  res.send(pdf);
}
