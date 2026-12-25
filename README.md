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

- Company details (Paperlight Ltd, company number 17621521; no address, at Avi's request) appear in the footer, about page, privacy notice and the checklist email (`netlify/functions/submission-created.mjs`). Change all four together.
- Add the ICO registration number to `privacy.html`.
- Set up the hello@changemynameuk.com mailbox, or change the address.
- Add the founder section on `/about/` and have a solicitor review `/terms/`.

## Emailing checklist links (Resend)

`netlify/functions/submission-created.mjs` runs on Netlify after every form submission. For the `checklist-email` form it emails the visitor a link to their list within seconds, through Resend. Nothing is sent until it's set up:

1. Create a Resend account and add the domain `changemynameuk.com`. Add the DNS records Resend shows (a DKIM TXT record and the records for its `send` subdomain) in GoDaddy. Don't change the root MX records: they belong to ImprovMX.
2. Create a Resend API key with sending access.
3. In Netlify, go to Site configuration > Environment variables and add `RESEND_API_KEY`. Optionally add `MAIL_FROM` (default `Avi at Change My Name UK <hello@changemynameuk.com>`) and `MAIL_REPLY_TO`.
4. Redeploy, then test the box on /check/. Logs are in Netlify > Logs > Functions.

On /check/, where customer accounts are on, the "Save your list" box also emails a Supabase sign-in link that opens the list (with its ticks, in `?l=`) on any device, and sends `signin=yes` with the form so this function doesn't send a second email. The sign-in email's wording is Supabase's Magic Link template (Authentication > Emails > Templates). The deed poll checklist has no accounts, so there this function still emails the list link.

## Alerts, tests and backups

- **Alerts:** if a checklist email can't be sent, or a Stripe payment can't be saved in Supabase, `netlify/functions/lib/alert.mjs` emails `ALERT_EMAIL` (default hello@changemynameuk.com) through Resend. Alerts never contain customer details, only what failed and an id to look up.
- **Tests:** `.github/workflows/ci.yml` runs `node --test "netlify/tests/*.test.mjs"`, `node --test "scan/tests/*.test.cjs"` and `npm run build` on every pull request.
- **Backups:** weekly, encrypted; see "Backups" in `supabase/README.md`.
- **Supabase check:** `.github/workflows/supabase-keep-alive.yml` fails (and GitHub emails you) if Supabase is down or the organisations catalogue is empty.

## Search and analytics

### Google Search Console

Set up on 16 Nov 2026: the `changemynameuk.com` domain property is verified with a `google-site-verification=` TXT record on `@` in GoDaddy DNS (keep that record, or verification is lost), and `sitemap.xml` is submitted. Open it at https://search.google.com/search-console. Optional: at https://www.bing.com/webmasters choose **Import from Google Search Console** to cover Bing too.

### Cloudflare Web Analytics (cookie-free visitor counts)

Set up on 16 Nov 2026 in Avi's Cloudflare account (Analytics > Web analytics). The site token is in `js/analytics.js`; set `TOKEN` to `""` there to switch analytics off. No DNS change or Cloudflare proxy is involved.

### Link previews

Every page has Open Graph and Twitter card tags, using `img/og-image.png` (1200x630). After deploying, check a link at https://www.opengraph.xyz or Facebook's Sharing Debugger (https://developers.facebook.com/tools/debug/) and press **Scrape again** if Facebook cached an old preview.

## Taking payments (Stripe)

Payments use Stripe Checkout: Stripe's own secure payment page. We never see card details.

| File | What it does |
|---|---|
| `src/pages/pay/` | Hidden page `/pay/` (not linked, not indexed, not in the sitemap) to choose a plan (after your wedding £25, going back to your name £39) and/or the Deed Poll (£19). On the live site it says "Not open yet" until `PAYMENTS_OPEN=true` is set and the site rebuilt; deploy previews always show it. `/pay/thanks/` is where Stripe sends people after paying |
| `src/pages/pay/terms/` | Terms for the plans and Deed Poll (14-day cancellation, refunds, model cancellation form). Hidden the same way as `/pay/` |
| `src/lib/payments.ts` | The one switch (`paymentsOpen`) for `/pay/`, the terms, the "If you buy from us" part of the privacy notice, Stripe in its provider table, and the footer's Terms link. Also `TERMS_VERSION`, saved with each payment |
| `public/js/pay.js` | Sends the choice to `create-checkout` and goes to Stripe |
| `netlify/functions/create-checkout.mjs` | Starts the Stripe payment. Finds prices by lookup key, applies a code from the link (`/pay/?code=FOUNDER`), asks for a UK postal address when the Deed Poll is in the basket |
| `netlify/functions/stripe-webhook.mjs` | Stripe calls it after each payment; it checks Stripe's signature and saves the order in Supabase |
| `supabase/payments.sql` | The `payments` table. Each order is linked to the customer account with the same email |
| `netlify/tests/payments.test.mjs` | Tests: `node --test netlify/tests/payments.test.mjs` |

Before paying, people tick a box agreeing to the terms and asking us to start straight away (needed so the 14-day cancellation rules work as the terms say). The function refuses a payment without it, and Stripe's page repeats the terms link above the Pay button.

Live secret keys refuse to take payments until `PAYMENTS_OPEN=true`. Test keys (`sk_test_`) always work, so everything can be tried safely with Stripe's test card `4242 4242 4242 4242`.

### Setting it up (Avi)

Never paste a secret key into a chat, email or this repository. Keys only go into Netlify.

**1. Products, in Stripe test mode first.** Turn on **Test mode** (or open a sandbox), then **Product catalogue > + Add product**, one-off prices in GBP, each with a **Lookup key** (under the price's **Advanced** / **More pricing options**):
- *After your wedding*: £25.00, lookup key `guided_wedding`. Then on the product page **+ Add another price**: £20.00, lookup key `guided_wedding_founder`.
- *Going back to your name*: £39.00, lookup key `guided_divorce`. Then **+ Add another price**: £20.00, lookup key `guided_divorce_founder`.
- *Deed poll (England and Wales)*: £19.00, lookup key `deed_poll`.
If you can't find the lookup key box, copy each price's id (`price_...`) instead; in step 4 it goes in `STRIPE_PRICE_` + the lookup key in capitals (for example `STRIPE_PRICE_GUIDED_WEDDING_FOUNDER`).

**2. Founder price (£20 for either plan, until 31 January 2027).** Nothing to set up in Stripe: the code `FOUNDER` on `/pay/` swaps in the £20 founder prices and stops working after 31 January (change with `FOUNDER_CODE` / `FOUNDER_UNTIL` in Netlify). Send interviewees and the waitlist `https://changemynameuk.com/pay/?code=FOUNDER`. Other discount codes can still be made as Stripe promotion codes (**Product catalogue > Coupons**).

**3. Keys and webhook.**
- **Developers > API keys**: reveal the **Secret key** (`sk_test_...`). Copy it straight into Netlify (step 4).
- **Developers > Webhooks > Create an event destination** (Workbench: *Webhooks > + Add destination*), Your account, Webhook endpoint. URL: `https://changemynameuk.com/.netlify/functions/stripe-webhook` (to test before the pull request is merged, use the deploy preview address instead, like `https://deploy-preview-33--neon-dragon-1ac41e.netlify.app/.netlify/functions/stripe-webhook`). Events: `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `charge.refunded`. Save, then reveal the **Signing secret** (`whsec_...`).
- **Supabase > Project Settings > API Keys**: the **Secret key** (`sb_secret_...`; on older screens `service_role`).

**4. Netlify > Site configuration > Environment variables > Add a variable**, tick *Contains secret values* for the first three:
- `STRIPE_SECRET_KEY` = the Stripe secret key
- `STRIPE_WEBHOOK_SECRET` = the signing secret
- `SUPABASE_SERVICE_ROLE_KEY` = the Supabase secret key
- only if you used price ids: `STRIPE_PRICE_GUIDED`, `STRIPE_PRICE_DEED_POLL`
Then **Deploys > Trigger deploy**.

**5. Database.** **Supabase > SQL Editor > New query**, paste all of `supabase/payments.sql`, **Run**.

**6. Test.** Open `/pay/` on the deploy preview, pay with `4242 4242 4242 4242` (any future date, any CVC). You land on `/pay/thanks/`; the payment shows in Stripe, and a row appears in Supabase **Table editor > payments** with status `paid`. Try `/pay/?code=FOUNDER` too.

**7. Going live** (only when Avi decides): in Stripe live mode repeat steps 1 to 3 (on a product page, **Copy to live mode** copies the product and price; check the lookup keys), swap the three Netlify values for the live ones, add `PAYMENTS_OPEN` = `true`, and trigger a deploy. Before that: fill in `[REGISTERED OFFICE ADDRESS]` in `src/pages/pay/terms/index.astro` (the law requires a geographic address for online sales), add the ICO number to `privacy.astro`, and have a solicitor read the terms. In Stripe **Settings > Customer emails** turn on receipts for successful payments.
