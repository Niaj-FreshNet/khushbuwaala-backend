// Which saved cart row belongs to each line of a checkout. Pure: no database.
//
// Each row may be used by one line only. A line is matched by its own cart row id first, then by
// a row of the same product and size that no other line took. Before 2026-12-16 a line could match
// any row of the same product, so two sizes of one perfume wrote over a single row (order 200636).
// A line with no row left gets none: the caller saves a new row for it.

export type CartRowRef = { id: string; productId: string; variantId?: string | null };
export type CheckoutLineRef = { cartItemId?: string | null; productId?: string | null; variantId?: string | null };

export function matchCartRows<R extends CartRowRef>(lines: CheckoutLineRef[], rows: R[]): Array<R | undefined> {
  const used = new Set<string>();
  const out: Array<R | undefined> = lines.map(() => undefined);
  const take = (i: number, row: R | undefined) => {
    if (!row) return;
    used.add(String(row.id));
    out[i] = row;
  };

  // 1) the line's own row
  lines.forEach((line, i) => {
    if (!line.cartItemId) return;
    take(i, rows.find((r) => !used.has(String(r.id)) && String(r.id) === String(line.cartItemId)));
  });

  // 2) a free row of the same product and size (any size when the line names none)
  lines.forEach((line, i) => {
    if (out[i] || !line.productId) return;
    take(
      i,
      rows.find(
        (r) =>
          !used.has(String(r.id)) &&
          String(r.productId) === String(line.productId) &&
          (!line.variantId || String(r.variantId ?? '') === String(line.variantId))
      )
    );
  });

  return out;
}
