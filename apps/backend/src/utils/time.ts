/** Date and time as people in Nigeria read it (the server runs in UTC). */
export const atLagos = (d: Date, timeOnly = false) => d.toLocaleString('en-NG', { timeZone: 'Africa/Lagos', ...(timeOnly ? { hour: '2-digit', minute: '2-digit' } : { dateStyle: 'medium', timeStyle: 'short' }) } as any);
