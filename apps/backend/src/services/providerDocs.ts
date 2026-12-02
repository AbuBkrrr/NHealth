/**
 * Documents every provider must upload before an admin can approve them.
 * A document counts while it is not rejected and not expired.
 */
export const REQUIRED_PROVIDER_DOCS: [string, string][] = [
  ['IDENTITY', 'Government-issued ID'],
  ['PROOF_OF_ADDRESS', 'Proof of address'],
  ['LICENSE', 'Health / practising licence'],
];
/** Graduates awaiting their licence are verified on their CV and nursing certificate (or result) instead. */
export const GRADUATE_REQUIRED_DOCS: [string, string][] = [
  ['IDENTITY', 'Government-issued ID'],
  ['PROOF_OF_ADDRESS', 'Proof of address'],
  ['CV', 'CV'],
  ['CERTIFICATE', 'Nursing certificate / statement of result'],
];
export const PROVIDER_DOC_TYPES = ['IDENTITY', 'PROOF_OF_ADDRESS', 'LICENSE', 'CV', 'CERTIFICATE', 'CAC', 'PRACTICE_PERMIT', 'INSURANCE', 'VEHICLE', 'OTHER'];

export function missingProviderDocs(docs: { type: string; status: string; expiresAt?: Date | string | null }[], graduate = false): string[] {
  const now = Date.now();
  return (graduate ? GRADUATE_REQUIRED_DOCS : REQUIRED_PROVIDER_DOCS).filter(([type]) => !docs.some((d) => d.type === type && d.status !== 'REJECTED' && (!d.expiresAt || new Date(d.expiresAt).getTime() > now)))
    .map(([, label]) => label);
}
