// Saves every Netlify form and all its entries as JSON files, for the backup
// workflow (.github/workflows/backup.yml). Run: node scripts/export-netlify-forms.mjs <out dir>
// Needs NETLIFY_TOKEN (a Netlify personal access token). NETLIFY_SITE_ID is
// optional (default: our site's Netlify address). Prints counts only, never
// entries, because workflow logs on this public repository are public.
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const token = process.env.NETLIFY_TOKEN;
const site = process.env.NETLIFY_SITE_ID || 'neon-dragon-1ac41e.netlify.app';
const out = process.argv[2] || 'backup/forms';
if (!token) { console.log('NETLIFY_TOKEN not set: skipping the form export.'); process.exit(0); }

async function api(path) {
  const res = await fetch('https://api.netlify.com/api/v1' + path, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error(`Netlify API ${res.status} on ${path.replace(/\/[0-9a-f]{24}\//, '/<id>/')}`);
  return res.json();
}

await mkdir(out, { recursive: true });
const forms = await api(`/sites/${encodeURIComponent(site)}/forms`);
let total = 0;
for (const f of forms) {
  const all = [];
  for (let page = 1; page < 200; page++) {
    const batch = await api(`/forms/${f.id}/submissions?per_page=100&page=${page}`);
    all.push(...batch);
    if (batch.length < 100) break;
  }
  await writeFile(join(out, `${f.name.replace(/[^\w-]/g, '_')}.json`), JSON.stringify(all, null, 1));
  console.log(`${f.name}: ${all.length} entries`);
  total += all.length;
}
console.log(`Forms saved: ${forms.length}, entries: ${total}`);
