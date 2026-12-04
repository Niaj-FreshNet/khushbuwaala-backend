// One-time (safe to repeat): put the policy pages' current text (shipping, exchange, refund, privacy,
// terms) into the database, so the Super Admin can edit them in admin → Website → Policy pages.
// The text comes from the built backend (dist/src/modules/Storefront/policyPages.defaults.js), the same
// words the shop showed before. A page that already has a saved document is never touched.
//   node scripts/seed-policy-pages.js            dry run: says what it would add, writes nothing
//   node scripts/seed-policy-pages.js --apply    adds the missing pages
// Before writing it saves every existing `policy-page:*` document to
// ~/deploy-backups/data-policy-pages-<time>.json. To undo, delete the documents it lists as added
// (their ids are printed and written to the same folder).
const fs = require('fs');
const os = require('os');
const path = require('path');
const { PrismaClient } = require('@prisma/client');
const { POLICY_DEFAULTS, POLICY_SLUGS } = require('../dist/src/modules/Storefront/policyPages.defaults');
const { cleanPolicyContent } = require('../dist/src/modules/Storefront/policyPages.pure');

const prisma = new PrismaClient();
const APPLY = process.argv.includes('--apply');
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const dir = path.join(os.homedir(), 'deploy-backups');

async function main() {
  const keys = POLICY_SLUGS.map((s) => `policy-page:${s}`);
  const existing = await prisma.storefrontSetting.findMany({ where: { key: { in: keys } } });
  const have = new Set(existing.map((r) => r.key));
  console.log(`existing policy documents: ${existing.length}`);

  fs.mkdirSync(dir, { recursive: true });
  const backupFile = path.join(dir, `data-policy-pages-${stamp}.json`);
  fs.writeFileSync(backupFile, JSON.stringify(existing, null, 2));
  console.log(`backup of existing documents: ${backupFile}`);

  const added = [];
  for (const slug of POLICY_SLUGS) {
    const key = `policy-page:${slug}`;
    if (have.has(key)) {
      console.log(`skip ${slug}: already saved`);
      continue;
    }
    const { content, problems } = cleanPolicyContent(POLICY_DEFAULTS[slug]);
    if (problems.length) throw new Error(`${slug}: ${problems.join(' ')}`);
    const data = {
      en: { ...content, savedAt: new Date().toISOString(), savedById: null, savedByName: 'Text from the old page (seed)' },
      bn: null,
      history: { en: [], bn: [] },
    };
    console.log(`${APPLY ? 'add' : 'would add'} ${slug}: "${content.title}", ${content.body.length} characters`);
    if (APPLY) {
      const row = await prisma.storefrontSetting.create({ data: { key, data, updatedById: null } });
      added.push({ slug, id: row.id });
    }
  }
  if (APPLY) {
    const addedFile = path.join(dir, `data-policy-pages-added-${stamp}.json`);
    fs.writeFileSync(addedFile, JSON.stringify(added, null, 2));
    console.log(`added ${added.length}; ids in ${addedFile}`);
  } else console.log('dry run: nothing written (add --apply to write)');
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
