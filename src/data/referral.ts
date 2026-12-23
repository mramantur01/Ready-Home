// Personal referral code of a client, derived from their phone (stable, no storage needed).
// A friend who books with this code gets the studio's referral discount; the CRM shows who referred them.
export function referralCode(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  // FNV-1a 32-bit
  let h = 0x811c9dc5;
  for (let i = 0; i < digits.length; i++) {
    h ^= digits.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return 'REF' + h.toString(36).toUpperCase().padStart(6, '0').slice(-6);
}

export const REF_STORAGE_KEY = 'rh_ref';

// Remember ?ref=CODE from a shared link for this visitor (best effort).
export function captureReferralFromUrl(): void {
  try {
    const ref = new URLSearchParams(window.location.search).get('ref');
    if (ref && /^REF[0-9A-Z]{6}$/.test(ref.toUpperCase())) localStorage.setItem(REF_STORAGE_KEY, ref.toUpperCase());
  } catch {
    // storage blocked: the code can still be typed by hand
  }
}

export function storedReferral(): string {
  try {
    return localStorage.getItem(REF_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}
