# Customer accounts and progress (Supabase)

Customers can sign in with an emailed link (no password) to save their checklist and inbox scanner progress. Avi sees every customer's progress at `/admin/`. Everything is optional: with no keys in `js/account-config.js` the site works exactly as before, from the browser's local storage.

| File | What it does |
|---|---|
| `supabase/schema.sql` | Tables, security rules (row level security), triggers and the admin view. Run in the Supabase SQL editor; safe to run again |
| `supabase/2026-12-security-fixes.sql` | One-off change for projects set up before Dec 2026: moves admin notes into `admin_notes` and hides email-matched payments from customers. Run once after `payments.sql`; safe to run again |
| `supabase/2026-12-old-name-check.sql` | One-off change for projects set up before Dec 2026: lets Old Name Check results go on a customer's list (progress `source` `public_scan`, new `detail` column, only admins can add them). Run once; safe to run again |
| `admin/old-name-import.js` | Turns an Old Name Check scan file into rows for the customer's list (tests in `admin/tests/`) |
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

## The inbox scanner

`CMNAccount.syncScan(state, orgFor)` saves the scanner's tracker (one row per organisation; never email text). The scanner page (`/scan/`, PR #8) needs a few small changes to use it: load `/js/account-config.js` and `/js/account.js`, call `CMNAccount.syncScan(state, org)` in its `save()`, add a `<div id="acct-box" class="acct-box">` mounted with `CMNAccount.mount`, and add `https://*.supabase.co` to `connect-src` in its security policy.

## Old Name Check results

The Old Name Check (public scan of the old name) is run by hand from `business-plans/old-name-check/tooling/` and writes `reports/<id>/<date>.json`. To put the results on the customer's list:

1. Open the customer in `/admin/`, scroll to **Add Old Name Check results** and choose that `.json` file.
2. Weak matches (name only), anything about someone else, and for a common name anything short of a strong match, are already left out. Untick anything else that isn't them, then press **Save to their list**.
3. A later scan of the same customer adds only new places (ones already on the list keep their status) and offers to mark places that have disappeared as confirmed.

Each place becomes a `progress` row with `source` `public_scan`, `item_key` `web:<16 hex characters of the address>`, `title` the site, `next_step` the action from the scan, and `detail` = `{ url, site, page_title, category, who, confidence, priority, scanned_on, scan_id }`. `who` is `we` (we send the request), `you` (needs the customer's own login or form) or `cant` (usually can't be removed). The page text is never saved.

Signed-in customers see them on `/check/` under **Your old name online**, grouped by `who`. They can tick their own ones, and press **Not me** (status `not_needed`) on any of them. They can't add places or change what a place says: the database refuses that (`progress_before` in `schema.sql`).

## Backups

`.github/workflows/backup.yml` runs every Sunday at 03:41 UTC (and by hand from **Actions > Backup > Run workflow**). It copies the whole `public` schema (tables, rules, data, admin notes, payments), the sign-in accounts (`auth.users`) and every Netlify form entry, encrypts them with your passphrase, and keeps each copy for 90 days under the run's **Artifacts**. The repository is public, so the copy is only ever stored encrypted and the logs show counts only.

Set up once (GitHub > Settings > Secrets and variables > Actions > New repository secret):

1. `SUPABASE_DB_URL`: in Supabase click **Connect**, pick **Session pooler**, copy the connection string and put your database password in place of `[YOUR-PASSWORD]`. (Use the session pooler: GitHub's machines can't reach the direct connection.)
2. `BACKUP_PASSPHRASE`: a long passphrase, saved in your password manager. Without it the backups can't be opened.
3. `NETLIFY_TOKEN` (optional): Netlify > User settings > Applications > **New access token**. Without it the form entries are skipped.

Then run it once by hand and check it goes green.

To open a backup: download the artifact, unzip it, then run `gpg --decrypt backup-YYYY-MM-DD.tar.gz.gpg > backup.tar.gz` (it asks for the passphrase) and `tar xzf backup.tar.gz`. To restore into a new Supabase project: run `backup/public.sql` with `psql "<new project's connection string>" -f backup/public.sql`, then `backup/auth-users.sql` the same way. Supabase Pro (daily backups kept 7 days) replaces the need for this once paying customers arrive, but the weekly copy is still a useful second copy outside Supabase.
