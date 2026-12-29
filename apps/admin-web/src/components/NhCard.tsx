import React, { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';

export interface CardDesign { color: string; accent: string; tagline?: string | null; logoUrl?: string | null }
export interface CardPatient { name: string; patientNo?: string; cardNumber?: string | null; sex?: string | null; dateOfBirth?: string | null; facePhoto?: string | null; kschmaId?: string | null; cardIssuedAt?: string | null }
export interface CardFacility { name: string; lga?: string | null; state?: string | null; phone?: string | null }

/** "601234567890" -> "6012 3456 7890" */
export const groupCard = (n?: string | null) => (n ? n.replace(/\D/g, '').replace(/(\d{4})(?=\d)/g, '$1 ') : '');
const initials = (s: string) => s.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
const date = (v?: string | null) => (v ? new Date(v).toLocaleDateString('en-NG', { day: '2-digit', month: 'short', year: 'numeric' }) : '');

/** QR code the front desk scans to find the patient: NHEALTH:<patient number>:<card number>. */
function useQr(text: string | null) {
  const [src, setSrc] = useState('');
  useEffect(() => {
    if (!text) { setSrc(''); return; }
    QRCode.toDataURL(text, { margin: 0, width: 240, errorCorrectionLevel: 'M' }).then(setSrc).catch(() => setSrc(''));
  }, [text]);
  return src;
}

// Every size is in millimetres so the card prints at the real ID-1 size (85.6 x 54 mm), the size of a bank card.
const face: React.CSSProperties = { width: '85.6mm', height: '54mm', borderRadius: '3mm', overflow: 'hidden', position: 'relative', fontFamily: 'Inter, Arial, sans-serif', boxSizing: 'border-box', flex: 'none', boxShadow: '0 1px 4px rgba(0,0,0,.18)', WebkitPrintColorAdjust: 'exact', printColorAdjust: 'exact' } as React.CSSProperties;

/** The two sides of a patient's N-Health card, in the issuing facility's colours. */
export function NhCard({ patient, facility, design, qr, preview }: { patient: CardPatient; facility: CardFacility; design: CardDesign; qr?: string | null; preview?: boolean }) {
  const qrSrc = useQr(qr || null);
  const placeholder = (t: string) => <span style={{ opacity: 0.55, fontStyle: 'italic' }}>{t}</span>;
  return (
    <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
      <div className="nh-card-face" style={{ ...face, background: `linear-gradient(135deg, ${design.color} 0%, ${design.color} 55%, ${shade(design.color, -0.25)} 100%)`, color: '#fff' }}>
        <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: '2.2mm', background: design.accent }} />
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '3mm 3.5mm 0' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '1.5mm' }}>
            <img src="/icon.svg" alt="" style={{ width: '5mm', height: '5mm', borderRadius: '1mm', background: '#fff' }} />
            <div style={{ lineHeight: 1.05 }}>
              <div style={{ fontWeight: 800, fontSize: '3.2mm', letterSpacing: '0.1mm' }}>N-Health Card</div>
              <div style={{ fontSize: '1.9mm', opacity: 0.85 }}>{facility.state ? `${facility.state} State` : 'Nigeria'}</div>
            </div>
          </div>
          {design.logoUrl
            ? <img src={design.logoUrl} alt="" style={{ maxWidth: '16mm', maxHeight: '7mm', objectFit: 'contain', background: '#fff', borderRadius: '1mm', padding: '0.5mm' }} />
            : <div style={{ width: '7mm', height: '7mm', borderRadius: '50%', background: design.accent, color: design.color, fontWeight: 800, fontSize: '2.6mm', display: 'grid', placeItems: 'center' }}>{initials(facility.name)}</div>}
        </div>
        <div style={{ padding: '0.6mm 3.5mm 0', fontSize: '2mm', opacity: 0.92, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: '78mm' }}>{design.tagline || facility.name}</div>
        <div style={{ display: 'flex', gap: '3mm', padding: '2mm 3.5mm 0', alignItems: 'flex-start' }}>
          <div style={{ width: '16mm', height: '20mm', borderRadius: '1.5mm', background: 'rgba(255,255,255,.18)', border: '0.4mm solid rgba(255,255,255,.7)', overflow: 'hidden', flex: 'none', display: 'grid', placeItems: 'center', fontSize: '5mm', fontWeight: 800 }}>
            {patient.facePhoto ? <img src={patient.facePhoto} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : (patient.name ? initials(patient.name) : '')}
          </div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontWeight: 800, fontSize: '3.4mm', lineHeight: 1.1, maxHeight: '7.6mm', overflow: 'hidden' }}>{patient.name || placeholder('Patient name')}</div>
            <div style={{ fontSize: '1.8mm', opacity: 0.8, marginTop: '1.2mm' }}>Patient number</div>
            <div style={{ fontWeight: 700, fontSize: '3mm', letterSpacing: '0.2mm' }}>{patient.patientNo || placeholder(preview ? 'Issued on registration' : '–')}</div>
            <div style={{ fontSize: '1.9mm', marginTop: '1mm', opacity: 0.9 }}>{[patient.sex === 'F' ? 'Female' : patient.sex === 'M' ? 'Male' : '', patient.dateOfBirth ? `Born ${date(patient.dateOfBirth)}` : ''].filter(Boolean).join(' · ')}</div>
          </div>
          <div style={{ width: '15mm', height: '15mm', background: '#fff', borderRadius: '1mm', padding: '1mm', flex: 'none', boxSizing: 'border-box', display: 'grid', placeItems: 'center' }}>
            {qrSrc ? <img src={qrSrc} alt="Card QR code" style={{ width: '100%', height: '100%' }} /> : <span style={{ color: '#999', fontSize: '1.7mm', textAlign: 'center' }}>QR code</span>}
          </div>
        </div>
        <div style={{ position: 'absolute', left: '3.5mm', bottom: '3.6mm', fontFamily: '"OCR A Std", "Courier New", monospace', fontWeight: 700, fontSize: '3.6mm', letterSpacing: '0.6mm' }}>
          {patient.cardNumber ? groupCard(patient.cardNumber) : placeholder(preview ? 'Card number issued on registration' : '')}
        </div>
      </div>

      <div className="nh-card-face" style={{ ...face, background: '#fff', color: '#1f2933', border: '0.3mm solid #d8dee4' }}>
        <div style={{ height: '6mm', background: design.color }} />
        <div style={{ padding: '2.5mm 3.5mm', fontSize: '2.1mm', lineHeight: 1.4 }}>
          <div style={{ fontWeight: 700, fontSize: '2.5mm', marginBottom: '1mm' }}>Show this card at every visit</div>
          <div>This card belongs to the person shown on the front. It works at every public health facility on N-Health{facility.state ? ` in ${facility.state} State` : ''}.</div>
          <div style={{ marginTop: '1.5mm', display: 'grid', gridTemplateColumns: 'auto 1fr', columnGap: '2mm', rowGap: '0.4mm', fontSize: '2mm', lineHeight: 1.25 }}>
            {patient.kschmaId && <><span style={{ color: '#5f6b7a' }}>KSCHMA number</span><b>{patient.kschmaId}</b></>}
            <span style={{ color: '#5f6b7a' }}>Issued at</span><span style={{ fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{facility.name}{facility.lga ? `, ${facility.lga}` : ''}</span>
            <span style={{ color: '#5f6b7a' }}>Issued on</span><span>{date(patient.cardIssuedAt) || date(new Date().toISOString())}</span>
          </div>
          <div style={{ marginTop: '1.5mm', color: '#5f6b7a' }}>If found, please return it to {facility.name}{facility.phone ? ` (${facility.phone})` : ''}.</div>
        </div>
        <div style={{ position: 'absolute', left: '3.5mm', right: '3.5mm', bottom: '2.5mm', display: 'flex', justifyContent: 'space-between', fontSize: '1.9mm', color: '#5f6b7a' }}>
          <span>www.nhealth.com.ng</span><span style={{ color: design.color, fontWeight: 700 }}>N-Health</span>
        </div>
      </div>
    </div>
  );
}

/** Darkens (negative) or lightens a hex colour. */
function shade(hex: string, amt: number) {
  const n = parseInt(hex.slice(1), 16);
  const f = (c: number) => Math.max(0, Math.min(255, Math.round(c + (amt < 0 ? c * amt : (255 - c) * amt))));
  return '#' + [f(n >> 16), f((n >> 8) & 255), f(n & 255)].map((c) => c.toString(16).padStart(2, '0')).join('');
}

/** Prints the card (front and back, one per page) at real card size. */
export function printCard(host: HTMLElement | null) {
  if (!host) return;
  const sides = [...host.querySelectorAll<HTMLElement>('.nh-card-face')].map((el) => el.outerHTML).join('');
  const w = window.open('', '_blank', 'width=600,height=500');
  if (!w) { alert('Allow pop-ups to print the card.'); return; }
  w.document.write(`<!doctype html><html><head><title>N-Health card</title><base href="${location.origin}/"><style>
    @page { size: 85.6mm 54mm; margin: 0 }
    html, body { margin: 0; padding: 0 }
    .nh-card-face { page-break-after: always; break-after: page; box-shadow: none !important; border-radius: 0 !important }
    @media screen { body { background: #eee; display: flex; flex-direction: column; gap: 12px; align-items: center; padding: 16px } }
  </style></head><body>${sides}</body></html>`);
  w.document.close();
  const imgs = [...w.document.images];
  Promise.all(imgs.map((i) => (i.complete ? Promise.resolve() : new Promise((r) => { i.onload = r; i.onerror = r; })))).then(() => { w.focus(); w.print(); });
}

/** Card plus its print button. */
export function PrintableCard(props: React.ComponentProps<typeof NhCard>) {
  const ref = useRef<HTMLDivElement>(null);
  return (
    <div>
      <div ref={ref}><NhCard {...props} /></div>
      {!props.preview && <div className="row-actions" style={{ marginTop: 10 }}><button type="button" onClick={() => printCard(ref.current)}>Print card</button></div>}
    </div>
  );
}
