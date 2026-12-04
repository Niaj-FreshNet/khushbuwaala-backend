// Load research proposals into the scent review list (safe to repeat).
//   node scripts/import-scent-reviews.js <proposals.json>            dry run: says what would change
//   node scripts/import-scent-reviews.js <proposals.json> --apply    writes
// The file is a list of { productId, confidence, batch, proposal }. A product the owner already
// approved or rejected is never touched; for one still open the new research replaces the old
// proposal, and the owner's draft and note are kept. Products are never written by this script.
const fs = require('fs');
const { PrismaClient } = require('@prisma/client');

const prisma = new PrismaClient();
const APPLY = process.argv.includes('--apply');
const file = process.argv.slice(2).find((a) => !a.startsWith('--'));

async function main() {
  if (!file) throw new Error('Give the proposals file.');
  const rows = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!Array.isArray(rows)) throw new Error('The file must hold a list.');
  const ids = rows.map((r) => r.productId);
  const products = await prisma.product.findMany({ where: { id: { in: ids } }, select: { id: true } });
  const exists = new Set(products.map((p) => p.id));
  const reviews = await prisma.scentReview.findMany({ where: { productId: { in: ids } }, select: { id: true, productId: true, status: true } });
  const byProduct = new Map(reviews.map((r) => [r.productId, r]));
  const tally = { create: 0, refresh: 0, keptDecided: 0, noProduct: 0 };
  for (const r of rows) {
    if (!/^[0-9a-f]{24}$/i.test(String(r.productId)) || !exists.has(r.productId)) { tally.noProduct++; continue; }
    if (!r.proposal || typeof r.proposal !== 'object') throw new Error(`No proposal for ${r.productId}`);
    const confidence = ['HIGH', 'MEDIUM', 'LOW'].includes(r.confidence) ? r.confidence : 'LOW';
    const old = byProduct.get(r.productId);
    if (!old) {
      tally.create++;
      if (APPLY) {
        await prisma.scentReview.create({
          data: { productId: r.productId, confidence, batch: r.batch || null, proposal: r.proposal, history: [{ at: new Date().toISOString(), by: 'research', what: `imported (${r.batch || 'no batch'})` }] },
        });
      }
    } else if (old.status === 'APPROVED' || old.status === 'REJECTED') {
      tally.keptDecided++;
    } else {
      tally.refresh++;
      if (APPLY) await prisma.scentReview.update({ where: { id: old.id }, data: { proposal: r.proposal, confidence, batch: r.batch || null } });
    }
  }
  console.log(`${APPLY ? 'APPLIED' : 'DRY RUN'}:`, JSON.stringify(tally));
}

main()
  .catch((e) => { console.error(e.message || e); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
