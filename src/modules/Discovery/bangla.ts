// Bangla text helpers for search. Pure functions, no database.
//
// People spell Bangla words in several ways (কস্তুরী / কস্তুরি, শ / ষ / স) and type Bangla digits.
// `foldBangla` turns every such spelling into one search form; it is used on both the stored text
// and the typed text, so they meet in the middle. It is never shown to anyone.
//
// `banglaToLatin` writes a Bangla word in rough English letters ("ডিওর" → "dior", "ভার্সাচে" →
// "varsache"), so a brand name typed in Bangla can still find the English product name through
// the normal typo-tolerant search when no Bangla name has been saved for that product yet.

const BN_DIGITS = '০১২৩৪৫৬৭৮৯';

const FOLD: [RegExp, string][] = [
  [/[\u200c\u200d\u09bc]/g, ''], // zero-width joiners and the nukta dot (য় = য + ়)
  [/ঁ/g, ''], // chandrabindu
  [/ী/g, 'ি'],
  [/ূ/g, 'ু'],
  [/ঈ/g, 'ই'],
  [/ঊ/g, 'উ'],
  [/[শষ]/g, 'স'],
  [/ণ/g, 'ন'],
  [/ঙ/g, 'ং'],
  [/ৎ/g, 'ত'],
  [/ঢ/g, 'ড'], // ঢ়/ড় lose their dot above, then read as the plain letter
];

/** Bangla digits → 0-9 (used on all text, so "১২" and "12" are the same word). */
export const asciiDigits = (text: string): string => text.replace(/[০-৯]/g, (d) => String(BN_DIGITS.indexOf(d)));

/** One spelling for the many ways a Bangla word is typed. Text without Bangla letters is unchanged. */
export const foldBangla = (text: string): string => {
  if (!/[ঀ-৿]/.test(text)) return text;
  let out = text;
  for (const [re, to] of FOLD) out = out.replace(re, to);
  return out;
};

export const hasBangla = (text: string): boolean => /[ঀ-৿]/.test(text);

const CONSONANTS: Record<string, string> = {
  ক: 'k', খ: 'kh', গ: 'g', ঘ: 'gh', ঙ: 'ng', চ: 'ch', ছ: 'ch', জ: 'j', ঝ: 'jh', ঞ: 'n',
  ট: 't', ঠ: 'th', ড: 'd', ঢ: 'dh', ণ: 'n', ত: 't', থ: 'th', দ: 'd', ধ: 'dh', ন: 'n',
  প: 'p', ফ: 'f', ব: 'b', ভ: 'v', ম: 'm', য: 'j', র: 'r', ল: 'l', শ: 'sh', ষ: 'sh',
  স: 's', হ: 'h', ড়: 'r', ঢ়: 'rh', য়: 'y', ৎ: 't',
};
const VOWELS: Record<string, string> = {
  অ: 'o', আ: 'a', ই: 'i', ঈ: 'i', উ: 'u', ঊ: 'u', ঋ: 'ri', এ: 'e', ঐ: 'oi', ও: 'o', ঔ: 'ou',
};
const SIGNS: Record<string, string> = {
  'া': 'a', 'ি': 'i', 'ী': 'i', 'ু': 'u', 'ূ': 'u', 'ৃ': 'ri', 'ে': 'e', 'ৈ': 'oi', 'ো': 'o', 'ৌ': 'ou',
};
const OTHERS: Record<string, string> = { 'ং': 'ng', 'ঃ': 'h', 'ঁ': '' };
const HASANTA = '্';

/**
 * A Bangla word in rough English letters. The vowel a Bangla consonant carries on its own is
 * written as "o" inside a word and dropped at the end ("কস্তুরি" → "kosturi", "উদ" → "ud").
 * Returns '' for text without Bangla letters.
 */
export const banglaToLatin = (word: string): string => {
  const chars = Array.from(word.normalize('NFC').replace(/[\u200c\u200d]/g, ''));
  if (!chars.some((c) => hasBangla(c))) return '';
  let out = '';
  for (let i = 0; i < chars.length; i++) {
    let c = chars[i];
    // a nukta after ড/ঢ/য makes ড়/ঢ়/য়
    if (chars[i + 1] === '়') {
      c = c === 'ড' ? 'ড়' : c === 'ঢ' ? 'ঢ়' : c === 'য' ? 'য়' : c;
      i++;
    }
    if (CONSONANTS[c] !== undefined) {
      // য-ফলা after a consonant (্য) reads like a short "a"/"e": ব্যা → "ba"
      out += CONSONANTS[c];
      const next = chars[i + 1];
      if (next === HASANTA) {
        if (chars[i + 2] === 'য') {
          i += 2;
          if (!SIGNS[chars[i + 1] ?? '']) out += 'a';
        } else {
          i++;
        }
        continue;
      }
      if (next !== undefined && SIGNS[next] !== undefined) continue; // the sign writes the vowel
      const atEnd = next === undefined || !hasBangla(next) || OTHERS[next] !== undefined;
      if (!atEnd) out += 'o';
      continue;
    }
    // অ্যা / এ্যা at the start of a word is the English "a" sound (অ্যাম্বার → "ambar")
    if ((c === 'অ' || c === 'এ') && chars[i + 1] === HASANTA && chars[i + 2] === 'য') {
      out += 'a';
      i += chars[i + 3] === 'া' ? 3 : 2;
      continue;
    }
    if (VOWELS[c] !== undefined) { out += VOWELS[c]; continue; }
    if (SIGNS[c] !== undefined) { out += SIGNS[c]; continue; }
    if (OTHERS[c] !== undefined) { out += OTHERS[c]; continue; }
    if (c === HASANTA) continue;
    if (/[0-9a-z]/i.test(c)) out += c.toLowerCase();
  }
  return out;
};
