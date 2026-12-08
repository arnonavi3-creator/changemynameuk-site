# changemynameuk.com

Website for Change My Name UK (run by Paperlight Ltd, company number 17621521). Built with [Astro](https://astro.build), which turns the files in `src/` into plain HTML pages in `dist/`. No JavaScript framework runs in the visitor's browser. Signups are collected with Netlify Forms.

## Where things live

- `src/content/guides/*.md`: the guides, one Markdown file each. The file name is the address (`honeymoon-passport.md` is `/guides/honeymoon-passport/`). Titles, description, dates, sources, related guides and the box at the end are in the header block at the top of each file. To add a guide, copy a file, change it, and add it to `/guides/` and `public/sitemap.xml`.
- `src/pages/`: every other page, one `.astro` file per page, at the same path as its address (`src/pages/about/index.astro` is `/about/`, `src/pages/privacy.astro` is `/privacy.html`). The page text is ordinary HTML inside the file.
- `src/layouts/Base.astro`: the `<head>` tags (title, description, link previews, fonts, analytics) used by every page. `src/layouts/Guide.astro`: the guide page layout and its structured data.
- `src/components/Header.astro`, `src/components/Footer.astro`: the header and footer, in one place.
- `public/`: files copied as they are: `style.css`, images, scripts in `js/`, the checklist logic `check/checklist.js`, `/admin/`, `robots.txt`, `sitemap.xml`.

Run it locally: `npm install`, then `npm run dev` (preview at http://localhost:4321) or `npm run build` (writes `dist/`).

## Designing in Subframe

The design lives in the Subframe project **Change My Name UK** (https://app.subframe.com/00773a7ca3a0). The words stay in this repository.

- `src/ui/`: the Subframe theme (`theme.css`) and components (`components/*`), written by the Subframe CLI. **Don't edit these by hand**: the next sync overwrites them. To add behaviour to a component, edit its `index.tsx` wrapper and put `// @subframe/sync-disable` in it.
- `src/layouts/SubframeLayout.astro`: layout for pages designed in Subframe. Same head tags, fonts and analytics as `Base.astro` (both use `src/components/SeoHead.astro`), but it loads Tailwind and the Subframe theme instead of `public/style.css`, so the page looks exactly as drawn. Pages still on `Base.astro` are untouched by Tailwind.
- `src/designs/`: page sections built from Subframe page designs (React + Tailwind). The page's text is passed in from the `.astro` page or a file in `src/content/`, so copy can be changed without touching the design.
- `/design-preview/`: hidden test page (noindex, not in the sitemap) showing the theme and components.

To pull the latest theme and components: `npm run subframe:sync` (asks for a Subframe token the first time). Pages are not synced by the CLI: a page designed in Subframe is rebuilt here by Claude from the design (Subframe connector), keeping the same address, forms (`data-netlify`, hidden fields) and head tags. Components render to plain HTML at build time; no React is sent to visitors unless a component is marked `client:load`.

## Pages

- `/` home (lead generation for research calls), `/check/` free personalised name change checklist (questionnaire and ordered checklist, logic in `check/checklist.js`, runs in the browser; answers and ticks stay in the visitor's localStorage), `/call/` research call sign-up (£7 voucher), `/beta/` beta application for the done-for-you service (`/beta/thanks/` after submit)
- `/deed-poll/checklist/` free deed poll checklist: same script as `/check/` (`data-mode="deedpoll"` on the form), its own questions (what's changing, deed poll made or signed) and deed poll steps first (name, witnesses, copies); the passport comes after HMRC, employer, council and bank because HM Passport Office wants proof the new name is in use. Saved on the device only (no account sign-in). Shared questions and results area are in `src/components/ChecklistLifeQuestions.astro` and `ChecklistResult.astro`
- `/admin/` customer progress for Avi (noindex, admins only). Customer accounts with emailed sign-in links save the checklist to a Supabase database when someone signs in; switched off until `js/account-config.js` has keys. Setup and data model: `supabase/README.md`
- `/scan/` inbox scanner, private beta (not linked, not indexed, Google Testing mode). Page in `src/pages/scan/index.astro`, logic in `public/scan/` (runs in the browser), tests and the catalogue builder in `scan/`. See `scan/README.md`.
- `/guides/` and 10 guides under it
- `/about/`, `/help/`, `privacy.html`, `thanks.html`
- `/pricing/`, `/how-it-works/`, `/free-guide/` and `/terms/` were removed in Nov 2026 while the site is used for research; `netlify.toml` redirects them
- `sitemap.xml` and `robots.txt`

Links end in `/`. Netlify forms:

- `waitlist`: no longer on the site (closed Nov 2026); old submissions stay in Netlify.
- `research-call` (`/call/`, linked from the checklist results): first name, email, optional phone, `call_type`, `good_times`, required `call_consent`, optional `launch_updates`, plus hidden `checklist_answers`, `reason`, `stage`, `nation`, `wedding_date`, `item_count` when the visitor came from the checklist. Offers a £7 Amazon voucher for a 15 minute call. After submitting, `/call/thanks/` shows a button to the booking page set in its `data-booking-url` attribute (currently Avi's Google Calendar appointment schedule; empty = a "we'll email you some times" message).
- `beta` (`/beta/`): first name, email, reason, nation, start date, help level, notes, `call_consent`, and `checklist_answers` when the visitor came from the checklist.

Netlify only stores fields that exist in the HTML at deploy time, so add new fields to the markup, not just in JavaScript. The free plan allows 100 form submissions a month across all forms.

To change checklist rules, edit `buildItems()` in `public/check/checklist.js`. Rules come from the operational map (where to update, proof needed, order).

## Deploy on Netlify (free plan)

1. Sign up at https://app.netlify.com with your GitHub account.
2. **Add new site > Import an existing project > GitHub**, then pick `changemynameuk-site`. The build command (`npm run build`) and publish directory (`dist`) come from `netlify.toml`.
3. In **Site configuration > Forms**, click **Enable form detection**, then trigger a redeploy (Deploys > Trigger deploy). The `waitlist` form appears after that deploy.
4. In **Forms > Form notifications**, add an email notification so each signup reaches your inbox. Export signups as CSV from the Forms page.

## Point the domain at Netlify

In Netlify, go to **Domain management > Add a domain** and enter `changemynameuk.com`. Then choose one of these:

**Option A (simplest): use Netlify DNS.** Netlify shows four nameservers (like `dns1.p01.nsone.net`). At your domain registrar, replace the nameservers with those four. It can take up to 24 hours.

**Option B: keep DNS at your registrar.** Add these records there:

| Type  | Name / Host | Value                         |
|-------|-------------|-------------------------------|
| A     | `@`         | `75.2.60.5`                   |
| CNAME | `www`       | `<your-site-name>.netlify.app` |

Remove any other A or AAAA records on `@` first. Netlify then issues a free HTTPS certificate automatically (Domain management > HTTPS).

If you plan to use an email address on the domain (like hello@changemynameuk.com), keep or add your email provider's MX records. With Option A, add them in Netlify DNS.

## Before going live

- Company details (Paperlight Ltd, company number 17621521, registered office) appear in the footer, about page, privacy notice and the checklist email (`netlify/functions/submission-created.mjs`). Change all four together if the registered office moves.
- Add the ICO registration number to `privacy.html`.
- Set up the hello@changemynameuk.com mailbox, or change the address.
- Add the founder section on `/about/` and have a solicitor review `/terms/`.

## Emailing checklist links (Resend)

`netlify/functions/submission-created.mjs` runs on Netlify after every form submission. For the `checklist-email` form it emails the visitor a link to their list within seconds, through Resend. Nothing is sent until it's set up:

1. Create a Resend account and add the domain `changemynameuk.com`. Add the DNS records Resend shows (a DKIM TXT record and the records for its `send` subdomain) in GoDaddy. Don't change the root MX records: they belong to ImprovMX.
2. Create a Resend API key with sending access.
3. In Netlify, go to Site configuration > Environment variables and add `RESEND_API_KEY`. Optionally add `MAIL_FROM` (default `Avi at Change My Name UK <hello@changemynameuk.com>`) and `MAIL_REPLY_TO`.
4. Redeploy, then test the box on /check/. Logs are in Netlify > Logs > Functions.

## Search and analytics

### Google Search Console

Set up on 16 Nov 2026: the `changemynameuk.com` domain property is verified with a `google-site-verification=` TXT record on `@` in GoDaddy DNS (keep that record, or verification is lost), and `sitemap.xml` is submitted. Open it at https://search.google.com/search-console. Optional: at https://www.bing.com/webmasters choose **Import from Google Search Console** to cover Bing too.

### Cloudflare Web Analytics (cookie-free visitor counts)

Set up on 16 Nov 2026 in Avi's Cloudflare account (Analytics > Web analytics). The site token is in `js/analytics.js`; set `TOKEN` to `""` there to switch analytics off. No DNS change or Cloudflare proxy is involved.

### Link previews

Every page has Open Graph and Twitter card tags, using `img/og-image.png` (1200x630). After deploying, check a link at https://www.opengraph.xyz or Facebook's Sharing Debugger (https://developers.facebook.com/tools/debug/) and press **Scrape again** if Facebook cached an old preview.
