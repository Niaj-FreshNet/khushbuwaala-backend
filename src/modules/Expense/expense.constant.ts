// Expense categories, shaped by what the shop actually records (reviewed 2026-12-04 from the live
// expenses: bottles and courier boxes, Meta ads paid in dollars, tea and snacks, rickshaw fares, AI tools,
// mobile recharge, glue and zip ties, and many staff advances "Borrowed by ...").
//
// kind COST     = a business cost: counted as an operating expense in profit (Finance P&L).
// kind NOT_COST = money that left the cash box but is not a cost (a staff advance to be paid back or cut
//                 from salary, money the owner took, a payment to a supplier for stock). Kept in the cash
//                 ledger, kept OUT of profit.
//
// Stock bought for selling is best recorded through Stock -> Restock (so it becomes product cost);
// STOCK_PAYMENT is only for money handed to a supplier outside that flow.
//
// Values are stored on each expense: never rename a value, only its label. Order = order on the form.
export type ExpenseCategoryKind = 'COST' | 'NOT_COST';

export const EXPENSE_CATEGORIES = [
  { value: 'PACKAGING', label: 'Bottles & packaging', kind: 'COST', hint: 'Bottles, courier boxes, labels, bubble wrap' },
  { value: 'MARKETING', label: 'Ads & marketing', kind: 'COST', hint: 'Meta / Facebook ads, boosts, promotions' },
  { value: 'STAFF_MEALS', label: 'Tea & snacks', kind: 'COST', hint: 'Tea, nasta, iftar, staff meals' },
  { value: 'TRANSPORT', label: 'Rickshaw & transport', kind: 'COST', hint: 'Rickshaw, CNG, bus, travel' },
  { value: 'DELIVERY', label: 'Courier & delivery', kind: 'COST', hint: 'Courier fees, Sundarban, Pathao, parcel drop-off' },
  { value: 'SOFTWARE', label: 'Apps & AI tools', kind: 'COST', hint: 'ChatGPT, Gemini, domain, hosting, apps' },
  { value: 'UTILITIES', label: 'Bills: power, internet, mobile', kind: 'COST', hint: 'Electricity, Wi-Fi, mobile recharge, water' },
  { value: 'OFFICE', label: 'Shop supplies', kind: 'COST', hint: 'Glue, tape, zip ties, pens, cleaning' },
  { value: 'RENT', label: 'Rent & building', kind: 'COST', hint: 'Shop rent, service charge, caretaker' },
  { value: 'SALARIES', label: 'Salaries & wages', kind: 'COST', hint: 'Monthly salary, daily wages, bonus' },
  { value: 'MAINTENANCE', label: 'Repairs', kind: 'COST', hint: 'Fixing things in the shop' },
  { value: 'EQUIPMENT', label: 'Equipment & furniture', kind: 'COST', hint: 'Shelves, scale, printer, phone' },
  { value: 'FEES', label: 'Bank, bKash & card fees', kind: 'COST', hint: 'Cash-out charge, card fee, bank charge' },
  { value: 'TAXES', label: 'Taxes & licenses', kind: 'COST', hint: 'Trade licence, VAT, tax' },
  { value: 'OTHER', label: 'Other cost', kind: 'COST', hint: 'Anything else the business paid for' },
  { value: 'STAFF_ADVANCE', label: 'Staff advance / loan', kind: 'NOT_COST', hint: 'Money a staff member took; paid back or cut from salary' },
  { value: 'OWNER_DRAWING', label: 'Owner took', kind: 'NOT_COST', hint: 'Money the owner took for personal use' },
  { value: 'STOCK_PAYMENT', label: 'Paid to supplier for stock', kind: 'NOT_COST', hint: 'Better: record stock in Stock → Restock' },
] as const satisfies ReadonlyArray<{ value: string; label: string; kind: ExpenseCategoryKind; hint: string }>;

export const EXPENSE_CATEGORY_VALUES: string[] = EXPENSE_CATEGORIES.map((c) => c.value);
export const UNCATEGORIZED = 'UNCATEGORIZED';

/** Categories that are money out but not a business cost (kept out of profit). */
export const NOT_COST_CATEGORIES: string[] = EXPENSE_CATEGORIES.filter((c) => c.kind === 'NOT_COST').map((c) => c.value);

/** Prisma filter: expenses that count as a business cost (uncategorized ones still count, as before). */
export const costCategoryFilter = {
  OR: [{ category: null }, { category: { isSet: false } }, { category: { notIn: NOT_COST_CATEGORIES } }],
};

/**
 * Best guess of the category from an expense title, for old entries saved without one (used to
 * pre-fill the Add Expense quick picks; never written to stored expenses by itself).
 */
const GUESS_RULES: [RegExp, string][] = [
  [/\b(advance|borrow(?:ed)?|loan)\b/i, 'STAFF_ADVANCE'],
  [/\b(meta|facebook|fb|boost|ads?)\b/i, 'MARKETING'],
  [/\b(courier\s*box|box|bottle|packag|label|bubble|poly|sticker)/i, 'PACKAGING'],
  [/\b(tea|cha\b|nasta|nashta|iftar|snack|lunch|khabar|biscuit|coffee)/i, 'STAFF_MEALS'],
  [/\b(rickshaw|riksha|vara|bhara|cng|uber|pathao ride|bus|transport)/i, 'TRANSPORT'],
  [/\b(sundarban|courier|parcel|steadfast|redx|pathao)/i, 'DELIVERY'],
  [/\b(chatgpt|gpt|gemini|claude|domain|hosting|server|software|app)\b/i, 'SOFTWARE'],
  [/\b(recharge|internet|wifi|wi-fi|electric|bill|mobile)\b/i, 'UTILITIES'],
  [/\b(glue|favicol|fevicol|zip\s*tie|tape|pen|paper|clean)/i, 'OFFICE'],
  [/\b(rent|caretaker|service charge)\b/i, 'RENT'],
  [/\b(salary|wage|bonus)\b/i, 'SALARIES'],
];
export const guessCategory = (title: string): string | null => {
  for (const [re, value] of GUESS_RULES) if (re.test(title)) return value;
  return null;
};
