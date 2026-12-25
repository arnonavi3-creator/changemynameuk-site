# Customer accounts and progress (Supabase)

Customers can sign in with an emailed link (no password) to save their checklist and inbox scanner progress. Avi sees every customer's progress at `/admin/`. Everything is optional: with no keys in `js/account-config.js` the site works exactly as before, from the browser's local storage.

| File | What it does |
|---|---|
| `supabase/schema.sql` | Tables, security rules (row level security), triggers and the admin view. Run in the Supabase SQL editor; safe to run again |
| `supabase/2026-12-security-fixes.sql` | One-off change for projects set up before Dec 2026: moves admin notes into `admin_notes` and hides email-matched payments from customers. Run once after `payments.sql`; safe to run again |
| `supabase/2026-12-old-name-check.sql` | One-off change for projects set up before Dec 2026: new sources `public_scan` and `customer_message`, new status `held`, new `detail` column, and only admins can add public scan rows. Run once; safe to run again |
| `supabase/2026-12-scan-lists.sql` | One-off change (Dec 2026): the `scan_lists` table for lists sent from the inbox scanner's "Send my list", and `submit_scan_list()`, the only way the website can add one. Run once; safe to run again |
| `admin/scan-lists.js`, `admin/instructions.json` | The admin page's scanner lists and "How to change it" boxes. `instructions.json` is built from the private name change database by `admin/tools/build_instructions.py` (tests in `admin/tests/`) |
| `admin/old-name-import.js` | Turns a public scan file into one row per confirmed organisation (tests in `admin/tests/`) |
| `js/account-config.js` | Supabase project address and publishable key (both public by design), and `publicSignIn`: while `false`, the checklist's sign-in box only shows on deploy previews and localhost |
| `js/account.js` | Sign-in box, and saving the checklist and scanner to the database |
| `js/vendor/supabase-2.118.0.js` | Supabase's browser library (copied from npm so pages with a strict security policy can load it from this site) |
| `admin/` | The admin page: all customers, then one customer's organisations, status, dates and history |

## The data

- `profiles`: one row per customer, made at first sign-in. Reason, nation, wedding or divorce date, old and new surname, stage (signed up, checklist, scanned, in progress, finished, paused). Customers can read their own row, so nothing private goes here.
- `admin_notes`: Avi's notes about a customer, one row per customer. Only admins can read or write it.
- `checklists`: the customer's checklist answers.
- `progress`: one row per customer per organisation or checklist step. `status` is `to_do`, `asked`, `done`, `confirmed` or `not_needed`, with `status_on` (date) and `confirmed_how`: `ticked` (customer ticked it), `confirmation_email` or `new_name_in_email` (inbox scanner), `reply_from_org` or `staff` (only an admin can set these). `name_in_use` is what the organisation's latest email calls them (old or new). `org_id` links to the organisation catalogue (ids match `scan/catalogue.json`).
- `events`: dated history of every status change. Written by the database, never by the website.
- `organisations`: the catalogue, with empty columns ready for the guide assistant (who can do the change, methods, proof needed, what to do first, instructions link, step-by-step guide).
- `admins`: who can see everyone. Only added in the SQL editor.

Done means the customer says so. Confirmed means there's evidence (an email, the organisation, or us).

## Setting it up (Avi)

1. Go to https://supabase.com and sign up (with GitHub, or with hello@changemynameuk.com). Choose the Free plan.
2. Click **New project**. Name: `change-my-name-uk`. Make a strong database password and keep it in your password manager (you won't need to share it). **Region: West EU (London)**. Click **Create new project** and wait about two minutes.
3. Open **SQL Editor > New query**, paste all of `supabase/schema.sql`, and click **Run**. You should see "Success. No rows returned".
4. Open **Authentication > URL Configuration**.
   - Site URL: `https://changemynameuk.com`
   - Redirect URLs (add each): `https://changemynameuk.com/**`, `https://neon-dragon-1ac41e.netlify.app/**`, `https://deploy-preview-*--neon-dragon-1ac41e.netlify.app/**`
5. Open **Project Settings > API Keys** and copy two things: the **Project URL** (like `https://abcd1234.supabase.co`) and the **Publishable key** (starts `sb_publishable_`; on older screens it's the `anon` `public` key). These two are safe to share and go in `js/account-config.js`. **Never share the secret key (`sb_secret_` or `service_role`) or the database password.**
6. Once the keys are on the site, open `/admin/`, sign in with your email, then in **SQL Editor** run (with your email):
   ```sql
   insert into public.admins (user_id) select id from auth.users where email = 'you@example.com';
   ```
   Reload `/admin/` and you'll see every customer.
7. **Sign-in emails for real customers.** Supabase's built-in email only sends to members of your Supabase team, a few an hour. Before real customers sign in, set up your own email sender, for example Resend (free for 3,000 emails a month): sign up at https://resend.com, add the domain `changemynameuk.com`, add the DNS records it shows in GoDaddy (keep the ImprovMX MX records), then in Supabase **Authentication > Emails > SMTP Settings** turn on custom SMTP: host `smtp.resend.com`, port `465`, username `resend`, password = your Resend API key, sender `hello@changemynameuk.com`, sender name `Change My Name UK`. In **Authentication > Emails > Templates > Magic Link** you can change the email's wording.
8. When steps 7 and 9 are done, set `publicSignIn: true` in `js/account-config.js` so customers on the live site see the sign-in box.
9. **Paperwork:** sign Supabase's Data Processing Addendum (dashboard, **Organization settings > Legal documents**), and register with the ICO before real customers sign in.

## Notes on steps and the "Your plan" panel

Run `supabase/2026-12-step-notes.sql` once (SQL Editor > New query > paste > Run). It adds:

- `progress_notes`: notes on a step of a customer's list (`item_key` as in `progress`). Customers add and delete their own (author `customer`) on /check/. We add them on /admin/ (author `staff`). Juliet, our assistant, will add them with the secret key (author `bot`). Until it's run, notes stay on the visitor's device and /admin/ shows a reminder.
- `my_plan()`: tells a signed-in customer which plan they've paid for (products, status, date only), matched by account or by the email they signed in with. /check/ then shows "Your plan" and marks each step "We're doing this" or "You do this", using the "who does it" rule in `admin/tools/build_instructions.py` (copied into `public/check/guidance.json` as `w` by `build_checklist_guidance.py`).

## The inbox scanner

`CMNAccount.syncScan(state, orgFor)` saves the scanner's tracker (one row per organisation; never email text). The scanner page (`/scan/`, PR #8) needs a few small changes to use it: load `/js/account-config.js` and `/js/account.js`, call `CMNAccount.syncScan(state, org)` in its `save()`, add a `<div id="acct-box" class="acct-box">` mounted with `CMNAccount.mount`, and add `https://*.supabase.co` to `connect-src` in its security policy.

## Lists sent from the inbox scanner

When someone ticks the box on `/scan/` and presses **Send my list**, the page sends the list to the Netlify function `scan-list`, which saves it in `scan_lists` (through `submit_scan_list()`, using only the publishable key) and emails `NOTIFY_EMAIL` (default `ALERT_EMAIL`, else hello@changemynameuk.com) with a link to the list on `/admin/`. The email says who sent it and how many organisations; the list itself stays in the database. If the database can't be reached, the page sends the list to the old Netlify form `scan-results` instead, and we get an alert. Companies not on our list still go to the Netlify form `new-organisations` (names and web addresses only), which the Thursday scan reads.

Each list is linked to the customer account with the same email, also if they sign up later. On `/admin/` the lists are at the top: open one to see each organisation, the name its latest email used, and how to change the name there (method, proof, documents, fee, link). Tick **We've dealt with this list** when done. Lists sent before 23 Dec 2026 are in Netlify (Forms > scan-results, including Spam submissions): copy them in with **Add a list from an old Netlify form entry**.

To refresh the instructions after the database changes: `python3 admin/tools/build_instructions.py <project folder>/business-plans/name-change-db/organisations.json`, then commit `public/admin/instructions.json`.

## Where each change comes from

Every row in `progress` has a `source`: `checklist` (the /check/ questionnaire), `scanner` (inbox scan), `public_scan` (an organisation where the public scan found the old name), `customer_message` (a text or a photo of a letter the customer sent; the label is ready, the intake isn't built) or `admin` (we added it). The admin page shows it in the **From** column, and when the same organisation (`org_id`) was found more than one way, "Also: ...".

## Public scan (Old Name Check) results

The scan is run by hand from `business-plans/old-name-check/tooling/` and writes `reports/<id>/<date>.json` and `.html`. Those files hold Brave's search results, which Brave's API terms (3(b)) don't let us keep, so they only last for the review.

1. Open the customer in `/admin/`, scroll to **Add public scan results** and choose the `.json` file. It's read in the browser and never uploaded.
2. Results are grouped by organisation. Weak matches, anything about someone else, and for a common name anything short of a strong match are already left out. Open each page and tick **It's them** only for pages that really are them. If the page itself shows something private (religion, sexuality, health, a court case), also tick **Shows something private**.
3. Press **Save to their list**. Each organisation with a ticked page becomes one row (`source` `public_scan`, `item_key` `web:<catalogue id or site>`), with `next_step` the action and `detail` = `{ site, category, who, pages: [{ url, shows, confirmed_on, sensitive? }], found_on, last_scan_on, scan_id }`. `who` is `we`, `you` or `cant`. `shows` is our own words, built from what matched ("old name, town and employer"), never the private detail itself. The page's title and text are never saved.
4. Private pages go in a separate row (`web:<...>:held`) with status `held`. Nothing is sent until the customer says yes on /check/ (status goes to `to_do`) or no (`not_needed`).
5. Delete the scan files: `python3 old_name_check.py --done <id>` (and `--purge` deletes anything older than a day).

A later scan of the same customer keeps each organisation's status and earlier pages, adds new pages, and offers to mark organisations whose pages have all gone as confirmed.

Signed-in customers see the results on `/check/` under **Your old name online**: pages waiting for their yes first, then grouped by who acts, each tagged "Public scan" and, where the organisation is also a checklist step, "Also on your checklist", with "Also found online" under that step. They can tick their own ones and press **Not me**. They can't add rows or change what a row says: the database refuses that (`progress_before` in `schema.sql`).

## Backups

`.github/workflows/backup.yml` runs every Sunday at 03:41 UTC (and by hand from **Actions > Backup > Run workflow**). It copies the whole `public` schema (tables, rules, data, admin notes, payments), the sign-in accounts (`auth.users`) and every Netlify form entry, encrypts them with your passphrase, and keeps each copy for 90 days under the run's **Artifacts**. The repository is public, so the copy is only ever stored encrypted and the logs show counts only.

Set up once (GitHub > Settings > Secrets and variables > Actions > New repository secret):

1. `SUPABASE_DB_URL`: in Supabase click **Connect**, pick **Session pooler**, copy the connection string and put your database password in place of `[YOUR-PASSWORD]`. (Use the session pooler: GitHub's machines can't reach the direct connection.)
2. `BACKUP_PASSPHRASE`: a long passphrase, saved in your password manager. Without it the backups can't be opened.
3. `NETLIFY_TOKEN` (optional): Netlify > User settings > Applications > **New access token**. Without it the form entries are skipped.

Then run it once by hand and check it goes green.

To open a backup: download the artifact, unzip it, then run `gpg --decrypt backup-YYYY-MM-DD.tar.gz.gpg > backup.tar.gz` (it asks for the passphrase) and `tar xzf backup.tar.gz`. To restore into a new Supabase project: run `backup/public.sql` with `psql "<new project's connection string>" -f backup/public.sql`, then `backup/auth-users.sql` the same way. Supabase Pro (daily backups kept 7 days) replaces the need for this once paying customers arrive, but the weekly copy is still a useful second copy outside Supabase.
