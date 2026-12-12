// One-time (safe to repeat): give every existing product and cart line the two new on/off fields.
//   products.showStockPublicly = false, cart_items.isPreOrder = false
// MongoDB does not add a Prisma default to documents that already exist, and a filter on a field
// skips the documents that lack it, so they are written once here.
//   node scripts/backfill-public-stock.js            dry run: counts only, writes nothing
//   node scripts/backfill-public-stock.js --apply    writes them, only where the field is missing
// Run it BEFORE the new backend goes live (the old backend ignores the extra fields) and once more after.
// A value already set is never changed. Before writing, the ids are saved to
// ~/deploy-backups/public-stock-<time>.json, so it can be undone with $unset on exactly those ids.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { PrismaClient } = require('@prisma/client');

const prisma = new PrismaClient();
const APPLY = process.argv.includes('--apply');
const FIELDS = [
  ['products', 'showStockPublicly'],
  ['cart_items', 'isPreOrder'],
];

// raw commands on purpose: they work before and after the new Prisma client is generated
const count = async (collection, query) => Number((await prisma.$runCommandRaw({ count: collection, query })).n);

// Page by _id (a cursor id is a 64-bit number, which JavaScript rounds, so getMore cannot be used)
const missingIds = async (collection, field) => {
  const ids = [];
  for (;;) {
    const filter = { [field]: { $exists: false }, ...(ids.length ? { _id: { $gt: ids[ids.length - 1] } } : {}) };
    const reply = await prisma.$runCommandRaw({ find: collection, filter, projection: { _id: 1 }, sort: { _id: 1 }, limit: 1000, batchSize: 1000, singleBatch: true });
    const page = reply.cursor.firstBatch.map((d) => d._id);
    ids.push(...page);
    if (page.length < 1000) return ids;
  }
};

(async () => {
  console.log(APPLY ? 'APPLY' : 'DRY RUN (nothing is written; add --apply to write)');
  const plan = [];
  for (const [collection, field] of FIELDS) {
    const total = await count(collection, {});
    const ids = await missingIds(collection, field);
    console.log(`${collection}: ${total} in total, ${ids.length} without ${field}${ids.length ? ` -> ${APPLY ? 'setting' : 'would set'} false` : ''}`);
    plan.push({ collection, field, ids });
  }
  if (!APPLY || !plan.some((p) => p.ids.length)) return;

  const dir = path.join(os.homedir(), 'deploy-backups');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `public-stock-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  fs.writeFileSync(file, JSON.stringify(plan));
  console.log('ids saved to', file);

  for (const { collection, field, ids } of plan) {
    if (!ids.length) continue;
    const r = await prisma.$runCommandRaw({
      update: collection,
      updates: [{ q: { [field]: { $exists: false } }, u: { $set: { [field]: false } }, multi: true }],
    });
    if (r.writeErrors?.length) throw new Error(JSON.stringify(r.writeErrors));
    console.log(`${collection}: ${r.nModified} updated, ${await count(collection, { [field]: { $exists: false } })} still without ${field}`);
  }
})()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
