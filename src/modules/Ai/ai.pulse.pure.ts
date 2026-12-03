// AI watchdog: what a check may send, and how an alert moves between open, seen and cleared.
// No database, no network (tested in tests/aiPulse.test.ts). The worker decides what is wrong; this file
// only accepts well-formed alerts and keeps each condition to one row.
import { z } from 'zod';

export const SEVERITIES = ['INFO', 'WARN', 'CRITICAL'] as const;
export type Severity = (typeof SEVERITIES)[number];
export type AlertStatus = 'OPEN' | 'ACKED' | 'CLEARED';

export const severityRank = (s: string) => Math.max(0, SEVERITIES.indexOf(s as Severity));

/** The check an alert belongs to: the first word of its code (ADS_AD -> ADS). */
export const familyOf = (code: string) => code.split('_')[0];

const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'a date as YYYY-MM-DD');

export const alertInput = z
  .object({
    // CODE or CODE:part:part (a product id, a day, a page path). One key = one real-world condition.
    key: z
      .string()
      .max(160)
      .regex(/^[A-Z]+(?:_[A-Z]+)+(?::[A-Za-z0-9_\-./]{1,80})*$/, 'CODE or CODE:part'),
    code: z
      .string()
      .max(40)
      .regex(/^[A-Z]+(?:_[A-Z]+)+$/, 'WORD_WORD'),
    severity: z.enum(SEVERITIES),
    title: z.string().trim().min(1).max(160),
    detail: z.string().trim().max(600).optional(),
  })
  .strict();
export type AlertInput = z.infer<typeof alertInput>;

const figureValue = z.union([z.string().max(120), z.number().finite(), z.null()]);

/** One watchdog check. `checked` lists the checks that ran: only their alerts can be cleared by this one. */
export const pulseInput = z
  .object({
    day: ymd,
    checked: z.array(z.string().regex(/^[A-Z]+$/)).max(20),
    figures: z.record(z.string().trim().min(1).max(120), figureValue).refine((o) => Object.keys(o).length <= 30, 'at most 30 figures'),
    note: z.string().trim().max(600).nullable().optional(),
    model: z.string().max(60).nullable().optional(),
    costUsd: z.number().min(0).max(5).nullable().optional(),
    problems: z.array(z.string().max(300)).max(20).default([]),
    alerts: z.array(alertInput).max(40),
  })
  .strict()
  .refine((p) => new Set(p.alerts.map((a) => a.key)).size === p.alerts.length, 'each alert key only once')
  .refine((p) => p.alerts.every((a) => a.key === a.code || a.key.startsWith(`${a.code}:`)), 'an alert key starts with its code');
export type PulseInput = z.infer<typeof pulseInput>;

/** An alert seen again: a cleared one opens again; one marked "seen" stays quiet unless it got worse. */
export const nextStatus = (existing: { status: AlertStatus; severity: string } | null, incoming: Severity): 'OPEN' | 'ACKED' => {
  if (!existing || existing.status === 'CLEARED') return 'OPEN';
  if (existing.status === 'ACKED' && severityRank(incoming) > severityRank(existing.severity)) return 'OPEN';
  return existing.status;
};

/** Alerts that are gone: open or seen, not found this time, and their check did run (a failed check clears nothing). */
export const toClear = <T extends { key: string; code: string }>(current: T[], seen: Set<string>, checked: string[]): T[] =>
  current.filter((a) => !seen.has(a.key) && checked.includes(familyOf(a.code)));

/** Open alerts first, then the most serious, then the most recent. */
export const alertOrder = (
  a: { status: string; severity: string; lastSeenAt: Date },
  b: { status: string; severity: string; lastSeenAt: Date },
) =>
  Number(b.status === 'OPEN') - Number(a.status === 'OPEN') ||
  severityRank(b.severity) - severityRank(a.severity) ||
  b.lastSeenAt.getTime() - a.lastSeenAt.getTime();

/** The middle value (a typical day), or null with no days. */
export const median = (xs: number[]): number | null => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
