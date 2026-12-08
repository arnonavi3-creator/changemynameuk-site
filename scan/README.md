# Inbox scanner: the Finder (private beta)

This is Scanner 1, the Finder: it finds organisations and builds the checklist. Scanner 2 (done for you: sends name change emails from the customer's Gmail and posted letters) is planned, not built. Plan: https://claude.ai/artifact/SB7hKvGEqkruwaz95gD6t3

Finds the organisations that have a person's name from their Gmail, shows which name each one uses (old or new), and ticks them off when they confirm the change. Everything runs in the browser.

Files are split for the Astro site: the page is `src/pages/scan/index.astro`, the browser scripts are in `public/scan/`, and the tests and catalogue builder are here in `scan/` (not published).

| File | What it does |
|---|---|
| `src/pages/scan/index.astro` | The page (`/scan/`, noindex, not linked from the site, no analytics) |
| `public/scan/config.js` | Google OAuth web client ID for the beta Google Cloud project. Empty = sample inbox only |
| `public/scan/engine.js` | Pure logic: parse From/To headers, match sender domains, spot confirmation subjects, read the name in an email's text |
| `public/scan/gmail.js` | Gmail API reader (`gmail.readonly`): searches `from:(domains) after:date` in groups of 30 domains, reads headers of matches, opens the latest email per organisation |
| `public/scan/demo.js` | Made-up inbox that answers like the Gmail API (the "Try a sample inbox" button and tests) |
| `public/scan/app.js` | Page logic: Google sign-in, first scan, tracker, "Check for confirmations" |
| `public/scan/catalogue.json` | Organisation names, categories, phases and sender domains. Built from the private database |
| `scan/tools/build_catalogue.py` | Builds `catalogue.json`. `--sample` keeps a short public list |
| `scan/tests/engine.test.cjs` | `node --test scan/tests/engine.test.cjs` |

## Old-surname search (19 Nov 2026, Avi's idea)
If the person enters their old surname, the scanner also searches Gmail for `"<old surname>" -from:me -in:chats -category:social -category:forums`. Senders not on the list are grouped by base domain; personal providers (Gmail, Hotmail, iCloud…) and the person's own workplace domain are skipped before anything is opened. The search runs from the date the person picks (usually their wedding or divorce date) over the whole inbox. The latest email from each sender (top 250) is opened, and senders whose email still uses the old surname are listed under "Others still using your old name". The person can add one or all of them to their tracker (kept in this browser), dismiss one, or click "Suggest it for everyone's list", which posts only the organisation name and domain to the Netlify form `org-suggestion`. Since 8 Dec 2026, senders still using the old surname go straight onto the tracker ("Found by your old surname"), and after each scan the names and domains of senders not on the list that use the old or new name are posted to the Netlify form `new-organisations` (field `new_organisations`, `domain | name` lines, each domain once per browser; a shop on a sending service such as Shopify is keyed by its name and sent as `shopifyemail.com | Shop name (via platform)`). Agreeing to this is part of connecting Gmail (sentence under the Connect button); there is no tick box. "Remind me in a week" downloads an .ics calendar file made on the device.

## Privacy design
- The access token stays in memory (about 1 hour) and is never stored or sent to our server.
- Only emails from catalogue domains are ever downloaded (Gmail search). Nothing leaves the browser. Saved in localStorage: organisation list, counts, dates, surnames, the name/greeting each organisation uses (max 60 chars), ticks, and the subject of a confirming email. Email text is never saved.
- `netlify.toml` sets a Content Security Policy on `/scan/*` so the page can only connect to this site and Google.
- No analytics script on this page.

## Google setup (beta project, Testing mode)
External audience in Testing, up to 100 named test users for the life of the project, access ends 7 days after consent. Scope `https://www.googleapis.com/auth/gmail.readonly` (Avi chose reading bodies for the name check, 19 Nov 2026). Project "Change My Name UK beta", web client "Scanner web" with JavaScript origins `https://changemynameuk.com`, `https://neon-dragon-1ac41e.netlify.app` and `https://deploy-preview-8--neon-dragon-1ac41e.netlify.app` (add `http://localhost:8765` for local testing). Client ID is in `config.js` (public by design; the client secret is not used and must never be committed).

## Updating the organisation list
```
python3 scan/tools/build_catalogue.py <private>/organisations.json <private>/categories.json --sample
```
Drop `--sample` to publish every organisation's name and sender domains (no how-to steps, proof rules or sources are copied).

## Known limits
- The first scan stops at 8,000 matching emails.
- The name check reads only the latest email per organisation, and needs the surnames entered on the first screen.
- Organisations that email from a third-party domain (a mailing provider) aren't matched yet.

## Asking for help (21 Nov 2026, Avi's request)
Below the tracker, "Want help updating these?" lists exactly what would be sent: each organisation still needing an update (name, first domain, old/new/not sure, and the greeting its latest email used), plus old and new surname and an email the person types (prefilled from their Gmail address). Nothing is sent until they tick the consent box and click "Send my list". It posts to the Netlify form `scan-results`. The sample inbox never sends. This is the one place Gmail-derived data leaves the browser, so it matters for Google's review (see the research doc) and the privacy policy.

## New organisations from customers' lists (29 Nov 2026, Avi's request)
"Send my list" also sends a `new_organisations` field: one line per organisation the person added that isn't in the catalogue (`x-` ids), as `domain | name`. The consent box and privacy notice say these are added to our organisation list for everyone, without the person's details. The weekly new-organisation scan reads the `scan-results` and `org-suggestion` submissions with `tooling/scan_submissions.py` in the private database folder, checks each domain against the database, researches the new ones, adds them (outreach if no official process is published) and rebuilds the catalogue with `scan/tools/build_catalogue.py`.

## Customer accounts
When accounts are switched on and the person signs in (`js/account.js`), every save also calls `CMNAccount.syncScan(state, org)`, which saves one row per organisation to the Supabase `progress` table (never email text). The sign-in box sits above the tracker footer. The `/scan/*` security policy allows `*.supabase.co` for this.

## One organisation list

The private name change database is the master list, and its ids are used everywhere. `build_catalogue.py` writes two copies of it:

- `public/scan/catalogue.json` for the scanner. Each organisation has `item`: the checklist steps (keys from `public/check/checklist.js`) it belongs under, best first. The checklist reads the scanner's findings from this browser and lists each organisation under the first of those steps that is on the person's list. Anything that doesn't fit goes under "Also found in your inbox".
- `supabase/organisations-seed.sql` for the accounts database. Run it in the Supabase SQL editor after each rebuild. It upserts names, categories, phases, domains and `checklist_items`, and leaves the guide fields alone.

`CHECKLIST_ORGS` in `public/js/account.js` links the checklist steps that are one organisation (passport, HMRC, the big banks) to their ids in the same list.

## Spelling of names

Names are matched as whole words. Capital letters, accents ("Zoë" = "Zoe"), apostrophe styles ("O’Brien" = "O'Brien" = "OBrien") and hyphens versus spaces don't count. There is no other fuzzy matching, so a wrong status is never guessed.

Instead, the scanner looks for spellings close to the old surname (one letter off, or two for surnames of six letters or more) in the name lines of organisations whose name it couldn't place. When two or more organisations use the same spelling, "Check these" asks whether it's the old surname spelt differently. A yes counts those organisations, and any later email using that spelling, as the old name; the search for other senders and "Send my list" include it too. A no is remembered and not asked again.

