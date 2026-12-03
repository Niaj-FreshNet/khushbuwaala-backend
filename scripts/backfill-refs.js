// One-time (safe to repeat): give every existing record its short number and create the indexes
// for short numbers and customer messages.
//   node scripts/backfill-refs.js            dry run: counts only, writes nothing
//   node scripts/backfill-refs.js --apply    numbers the records (oldest first) and creates indexes
// Before writing it saves the ids it will number to ~/deploy-backups/refs-<time>.json, so the
// change can be undone with $unset: { ref: '' } on exactly those ids.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { PrismaClient } = require('@prisma/client');

const prisma = new PrismaClient();
const APPLY = process.argv.includes('--apply');
const START = 100000;
const KINDS = [
  ['expense', 'expenses', 'expenseTime'],
  ['payment', 'payments', 'createdAt'],
  ['stockPurchase', 'stock_purchases', 'purchaseDate'],
  ['investorWithdrawal', 'investor_withdrawals', 'createdAt'],
  ['discount', 'discounts', 'createdAt'],
  ['review', 'reviews', 'createdAt'],
  ['user', 'users', 'createdAt'],
];
const ALL_KINDS = [...KINDS.map((k) => k[0]), 'campaign'];

const run = (cmd) => prisma.$runCommandRaw(cmd);

async function main() {
  const backup = {};
  for (const [kind, coll, dateField] of KINDS) {
    const res = await run({ find: coll, filter: { $or: [{ ref: { $exists: false } }, { ref: null }] }, projection: { _id: 1 }, sort: { [dateField]: 1, _id: 1 }, batchSize: 100000 });
    let ids = res.cursor.firstBatch.map((d) => d._id.$oid || String(d._id));
    let cursorId = res.cursor.id;
    while (cursorId && String(cursorId) !== '0' && Number(cursorId?.$numberLong ?? cursorId) !== 0) {
      const more = await run({ getMore: cursorId, collection: coll, batchSize: 100000 });
      ids = ids.concat(more.cursor.nextBatch.map((d) => d._id.$oid || String(d._id)));
      cursorId = more.cursor.id;
    }
    const counter = await run({ find: 'counters', filter: { _id: kind } });
    const seq = Math.max(START, Number(counter.cursor.firstBatch[0]?.seq || 0));
    console.log(`${kind.padEnd(20)} ${String(ids.length).padStart(6)} without a number; next would be ${seq + 1}`);
    backup[kind] = ids;
  }
  if (!APPLY) {
    console.log('\nDry run: nothing written. Add --apply to write.');
    return;
  }
  const dir = path.join(os.homedir(), 'deploy-backups');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `refs-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  fs.writeFileSync(file, JSON.stringify(backup));
  console.log(`\nSaved the ids to ${file}`);

  await run({ update: 'counters', updates: ALL_KINDS.map((k) => ({ q: { _id: k }, u: { $max: { seq: START } }, upsert: true })) });
  for (const [kind, coll] of KINDS) {
    const ids = backup[kind];
    if (!ids.length) continue;
    // reserve the block of numbers in one step, then write them
    const r = await run({ findAndModify: 'counters', query: { _id: kind }, update: { $inc: { seq: ids.length } }, new: true });
    const last = Number(r.value.seq);
    const first = last - ids.length + 1;
    for (let i = 0; i < ids.length; i += 500) {
      const chunk = ids.slice(i, i + 500);
      await run({
        update: coll,
        updates: chunk.map((id, j) => ({ q: { _id: { $oid: id }, $or: [{ ref: { $exists: false } }, { ref: null }] }, u: { $set: { ref: String(first + i + j) } } })),
      });
    }
    console.log(`${kind}: numbered ${first}..${last}`);
  }

  const partialUnique = (field) => ({ key: { [field]: 1 }, name: `${field}_1`, unique: true, partialFilterExpression: { [field]: { $type: 'string' } } });
  for (const [, coll] of KINDS) await run({ createIndexes: coll, indexes: [partialUnique('ref')] });
  await run({ createIndexes: 'reviews', indexes: [{ key: { orderId: 1 }, name: 'orderId_1' }] });
  await run({ createIndexes: 'message_logs', indexes: [partialUnique('dedupeKey'), { key: { status: 1, sendAfter: 1 }, name: 'status_1_sendAfter_1' }, { key: { orderId: 1 }, name: 'orderId_1' }, { key: { campaignId: 1 }, name: 'campaignId_1' }, { key: { createdAt: -1 }, name: 'createdAt_-1' }] });
  await run({ createIndexes: 'message_templates', indexes: [{ key: { key: 1 }, name: 'key_1', unique: true }] });
  await run({ createIndexes: 'message_settings', indexes: [{ key: { key: 1 }, name: 'key_1', unique: true }] });
  await run({ createIndexes: 'message_opt_outs', indexes: [{ key: { contact: 1 }, name: 'contact_1', unique: true }] });
  await run({ createIndexes: 'message_campaigns', indexes: [partialUnique('ref')] });
  console.log('Indexes ready.');
}

main()
  .catch((e) => { console.error(e); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
