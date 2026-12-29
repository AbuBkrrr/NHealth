// Offline front desk. When the facility has no connection, registrations and check-ins are kept on this device
// and sent, in order, as soon as the connection returns. Each record carries a clientRef, so a record sent twice
// (connection lost mid-send) is saved only once by the server. Patients the facility registered or saw in the last
// six months are kept on the device so they can still be found offline.
import { api } from '../api/client';

export interface QueuedItem {
  clientRef: string;
  kind: 'register' | 'visit';
  body: any; // request body; visits for patients registered offline carry patientClientRef instead of patientId
  label: string; // shown to the officer: "Register Amina Bello" / "Check in KN-1234567"
  occurredAt: string;
  error?: string; // last error from the server (the record is kept until it is fixed or removed)
}

const qKey = (facilityId: string) => `nh_desk_queue_${facilityId}`;
const cKey = (facilityId: string) => `nh_desk_cache_${facilityId}`;

export const newRef = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);

export function readQueue(facilityId: string): QueuedItem[] {
  try { return JSON.parse(localStorage.getItem(qKey(facilityId)) || '[]'); } catch { return []; }
}
function writeQueue(facilityId: string, q: QueuedItem[]) {
  localStorage.setItem(qKey(facilityId), JSON.stringify(q));
  window.dispatchEvent(new Event('nh-desk-queue'));
}
export function enqueue(facilityId: string, item: Omit<QueuedItem, 'occurredAt'>) {
  const full = { ...item, occurredAt: new Date().toISOString() };
  writeQueue(facilityId, [...readQueue(facilityId), full]);
  return full;
}
export function dropQueued(facilityId: string, clientRef: string) {
  writeQueue(facilityId, readQueue(facilityId).filter((x) => x.clientRef !== clientRef));
}

export interface CachedPatient { id?: string; clientRef?: string; patientNo?: string; name: string; sex?: string | null; dateOfBirth?: string | null; phone?: string | null; cardNumber?: string | null; kschmaId?: string | null; lga?: string | null; hasFace?: boolean; facePhoto?: string | null; pending?: boolean }

export function readCache(facilityId: string): { at: string | null; patients: CachedPatient[] } {
  try { return JSON.parse(localStorage.getItem(cKey(facilityId)) || '{"at":null,"patients":[]}'); } catch { return { at: null, patients: [] }; }
}
export async function refreshCache(facilityId: string) {
  const { data } = await api.get('/desk/offline-cache');
  try { localStorage.setItem(cKey(facilityId), JSON.stringify(data)); } catch { /* storage full: keep the old copy */ }
  return data;
}

/** Patients registered on this device that are not sent yet, as search results. */
function pendingPatients(facilityId: string): CachedPatient[] {
  return readQueue(facilityId).filter((x) => x.kind === 'register').map((x) => ({ ...x.body, clientRef: x.clientRef, pending: true, hasFace: !!x.body.facePhoto }));
}

/** Offline search: phone, patient number, card number (or the card's QR text) or name. */
export function searchOffline(facilityId: string, q: string): CachedPatient[] {
  const s = q.trim().toLowerCase();
  if (s.length < 3) return [];
  const qr = /^nhealth:([^:]+):(\d{12})$/.exec(s);
  const digits = s.replace(/\D/g, '');
  const tail = digits.slice(-10);
  const all = [...pendingPatients(facilityId), ...readCache(facilityId).patients];
  return all.filter((p) => {
    if (qr) return p.cardNumber === qr[2] || (p.patientNo || '').toLowerCase() === qr[1];
    if ((p.patientNo || '').toLowerCase() === s) return true;
    if (digits.length === 12 && p.cardNumber === digits) return true;
    if (tail.length === 10 && (p.phone || '').replace(/\D/g, '').endsWith(tail)) return true;
    return p.name.toLowerCase().includes(s);
  }).slice(0, 20);
}

/** A request that failed because there was no connection (not because the server refused it). */
export const isOfflineError = (e: any) => !navigator.onLine || (!!e && !e.response && (e.code === 'ERR_NETWORK' || e.message === 'Network Error' || e.code === 'ECONNABORTED'));

let syncing = false;
/** Sends everything waiting, in order. Stops at the first connection failure; keeps records the server refused. */
export async function syncQueue(facilityId: string): Promise<{ sent: number; failed: number; left: number }> {
  if (syncing) return { sent: 0, failed: 0, left: readQueue(facilityId).length };
  syncing = true;
  let sent = 0, failed = 0;
  try {
    for (const item of readQueue(facilityId)) {
      try {
        const url = item.kind === 'register' ? '/desk/patients' : '/desk/visits';
        await api.post(url, { ...item.body, clientRef: item.clientRef, occurredAt: item.occurredAt });
        dropQueued(facilityId, item.clientRef); sent++;
      } catch (e: any) {
        if (isOfflineError(e)) break;
        // 409 with an existing patient: the phone was already registered, so link the visits to that patient
        if (item.kind === 'register' && e?.response?.status === 409 && e.response.data?.patient?.id) {
          const realId = e.response.data.patient.id;
          const q = readQueue(facilityId).filter((x) => x.clientRef !== item.clientRef)
            .map((x) => (x.kind === 'visit' && x.body.patientClientRef === item.clientRef ? { ...x, body: { ...x.body, patientClientRef: undefined, patientId: realId } } : x));
          writeQueue(facilityId, q); sent++;
          continue;
        }
        const msg = e?.response?.data?.error || 'Could not be saved';
        writeQueue(facilityId, readQueue(facilityId).map((x) => (x.clientRef === item.clientRef ? { ...x, error: msg } : x)));
        failed++;
        if (item.kind === 'register') break; // visits after it may depend on this patient
      }
    }
  } finally { syncing = false; }
  return { sent, failed, left: readQueue(facilityId).length };
}
