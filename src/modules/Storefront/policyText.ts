// "Page text": the small writing format of the shop's policy pages (shipping, refund, privacy...).
// The owner edits it in the admin panel; the shop turns it into headings, lists and boxes.
// It is plain text, never HTML: the shop builds the page from the pieces below, so nothing typed
// here can ever run as a script. The SAME file is copied to the storefront (src/lib/policyText.ts)
// and the admin (src/lib/policyText.ts); change all three together.
//
//   ## Heading            ### Smaller heading
//   - list item           1. numbered item
//   > green note box      !> amber warning box      !! red important line
//   ~ small grey text     ---  divider line
//   | Inside Dhaka | ৳60 | Within 1 day |   (rows of boxes, like the delivery charges)
//   **bold**   [link text](/track-order)   [call us](tel:+8801777152588)   [mail](mailto:a@b.com)
//
// Lines next to each other form one paragraph (each on its own line); an empty line starts a new one.

export type Inline =
  | { t: 'text'; v: string }
  | { t: 'b'; v: string }
  | { t: 'a'; v: string; href: string }
  | { t: 'br' };

export type Block =
  | { type: 'h2' | 'h3'; text: Inline[] }
  | { type: 'p' | 'note' | 'warn' | 'important' | 'small'; text: Inline[] }
  | { type: 'ul' | 'ol'; items: Inline[][] }
  | { type: 'cards'; rows: Inline[][][] }
  | { type: 'hr' };

export const POLICY_TEXT_MAX = 30000;

/** A link the page may carry: a shop page, a secure website, a phone number or an email address. */
export const safeHref = (raw: string): string | null => {
  const v = raw.trim();
  if (v.length > 300) return null;
  if (/^\/(?!\/)[A-Za-z0-9\-._~/?&=%#,+]*$/.test(v)) return v;
  if (/^tel:\+?[0-9]{6,15}$/.test(v)) return v;
  if (/^mailto:[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(v)) return v;
  if (/^https:\/\/[A-Za-z0-9.-]+\.[A-Za-z]{2,}(\/[A-Za-z0-9\-._~/?&=%#,+:@]*)?$/.test(v)) return v;
  return null;
};

const INLINE = /\*\*([^*\n]+?)\*\*|\[([^\]\n]+)\]\(([^)\s]+)\)/g;

/** One line of text → plain, bold and link pieces. Links that are not allowed are reported. */
export const parseInline = (line: string, problems?: string[]): Inline[] => {
  const out: Inline[] = [];
  let last = 0;
  for (const m of line.matchAll(INLINE)) {
    const at = m.index ?? 0;
    if (at > last) out.push({ t: 'text', v: line.slice(last, at) });
    if (m[1] !== undefined) out.push({ t: 'b', v: m[1] });
    else {
      const href = safeHref(m[3]);
      if (href) out.push({ t: 'a', v: m[2], href });
      else {
        problems?.push(`The link "${m[3]}" is not allowed. Use a shop page (/track-order), https://, tel: or mailto:.`);
        out.push({ t: 'text', v: m[2] });
      }
    }
    last = at + m[0].length;
  }
  if (last < line.length) out.push({ t: 'text', v: line.slice(last) });
  return out;
};

const joinLines = (lines: string[], problems?: string[]): Inline[] => {
  const out: Inline[] = [];
  lines.forEach((l, i) => {
    if (i > 0) out.push({ t: 'br' });
    out.push(...parseInline(l, problems));
  });
  return out;
};

const cells = (line: string): string[] =>
  line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim());

type Kind = 'h2' | 'h3' | 'li' | 'ol' | 'note' | 'warn' | 'important' | 'small' | 'hr' | 'card' | 'p' | 'blank';

const kindOf = (line: string): { kind: Kind; rest: string } => {
  const l = line.trim();
  if (!l) return { kind: 'blank', rest: '' };
  if (/^-{3,}$/.test(l)) return { kind: 'hr', rest: '' };
  let m: RegExpMatchArray | null;
  if ((m = l.match(/^###\s+(.*)$/))) return { kind: 'h3', rest: m[1] };
  if ((m = l.match(/^##\s+(.*)$/))) return { kind: 'h2', rest: m[1] };
  if ((m = l.match(/^[-*]\s+(.*)$/))) return { kind: 'li', rest: m[1] };
  if ((m = l.match(/^\d{1,2}[.)]\s+(.*)$/))) return { kind: 'ol', rest: m[1] };
  if ((m = l.match(/^!>\s?(.*)$/))) return { kind: 'warn', rest: m[1] };
  if ((m = l.match(/^>\s?(.*)$/))) return { kind: 'note', rest: m[1] };
  if ((m = l.match(/^!!\s?(.*)$/))) return { kind: 'important', rest: m[1] };
  if ((m = l.match(/^~\s?(.*)$/))) return { kind: 'small', rest: m[1] };
  if (l.startsWith('|')) return { kind: 'card', rest: l };
  return { kind: 'p', rest: l };
};

/** Page text → blocks the shop draws. `problems` (optional) collects what should not be saved. */
export const parsePolicyText = (body: string, problems?: string[]): Block[] => {
  const lines = body.replace(/\r\n?/g, '\n').split('\n');
  const blocks: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const { kind, rest } = kindOf(lines[i]);
    if (kind === 'blank') {
      i++;
      continue;
    }
    if (kind === 'hr') {
      blocks.push({ type: 'hr' });
      i++;
      continue;
    }
    if (kind === 'h2' || kind === 'h3') {
      blocks.push({ type: kind, text: parseInline(rest, problems) });
      i++;
      continue;
    }
    // runs of the same kind of line belong together
    const run: string[] = [];
    while (i < lines.length && kindOf(lines[i]).kind === kind) run.push(kindOf(lines[i++]).rest);
    if (kind === 'li') blocks.push({ type: 'ul', items: run.map((r) => parseInline(r, problems)) });
    else if (kind === 'ol') blocks.push({ type: 'ol', items: run.map((r) => parseInline(r, problems)) });
    else if (kind === 'card') blocks.push({ type: 'cards', rows: run.map((r) => cells(r).map((c) => parseInline(c, problems))) });
    else blocks.push({ type: kind, text: joinLines(run, problems) });
  }
  return blocks;
};

/**
 * Checks page text before it is saved. Returns the tidied text and what is wrong with it.
 * Refused: HTML tags (the format is plain text), invisible control characters, links that are not
 * shop pages / https / tel / mailto, and text over the length limit.
 */
export const checkPolicyText = (input: unknown): { body: string; problems: string[] } => {
  const problems: string[] = [];
  const body = String(input ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/[\t ]/g, ' ')
    .replace(/[ ]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (!body) problems.push('The page text is empty.');
  if (body.length > POLICY_TEXT_MAX) problems.push(`The page text is too long (${body.length} characters, the limit is ${POLICY_TEXT_MAX}).`);
  if (/[\u0000-\u0008\u000b-\u001f\u007f]/.test(body)) problems.push('The text has invisible control characters. Please type it again instead of pasting.');
  if (/<\s*[A-Za-z!/?]/.test(body)) problems.push('HTML tags (like <p> or <script>) are not allowed. Use the page text format: ## for headings, - for lists, **bold**, [text](link).');
  if (/javascript\s*:|vbscript\s*:|data\s*:\s*text/i.test(body)) problems.push('Script links are not allowed.');
  parsePolicyText(body, problems);
  return { body, problems: [...new Set(problems)] };
};
