import { bdMobile, localMobile } from '../modules/Ai/ai.growth.pure';

/**
 * Any way a customer writes a Bangladeshi mobile number -> 01XXXXXXXXX, or null when it is not one.
 * Accepts +880 / 880 / 00880 in front, spaces, dashes, brackets and Bangla digits (০১৭...).
 * Used by checkout (required) and sign-up (optional).
 */
export const toLocalBdMobile = (raw: unknown): string | null => {
  const latin = String(raw ?? '').replace(/[০-৯]/g, (c) => String(c.charCodeAt(0) - 0x09e6));
  const intl = bdMobile(latin);
  return intl ? localMobile(intl) : null;
};
