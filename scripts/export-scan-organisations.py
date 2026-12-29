#!/usr/bin/env python3
"""Turn rows from public.scan_lists into the organisations queue for the name change database.

Input (stdin): JSON array from the query in .github/workflows/scan-organisations.yml,
one object per list: {list_id, date, new_organisations, items:[{id, name, domain, platform}]}.
Customer emails, surnames and greetings are never selected, so they never reach this file.

Output (stdout): JSON {"generated_on", "lists": [{"id", "created", "new_organisations"}]},
where new_organisations is "domain | name" per line: organisations the scanner found that
aren't in its catalogue (no id). Platform senders keep the "(via platform)" suffix.
tooling/scan_submissions.py --github reads this (after decrypting it) like a Netlify entry.
"""
import json, re, sys
from datetime import date

LINE = re.compile(r"^\s*([a-z0-9-]+(?:\.[a-z0-9-]+)+)\s*\|\s*(.{1,160}?)\s*$", re.I)

rows = json.load(sys.stdin) or []
lists = []
for r in rows:
    pairs, seen = [], set()
    for line in (r.get("new_organisations") or "").splitlines():
        m = LINE.match(line)
        if m and (m.group(1).lower(), m.group(2)) not in seen:
            seen.add((m.group(1).lower(), m.group(2)))
            pairs.append(f"{m.group(1).lower()} | {m.group(2)}")
    for it in r.get("items") or []:
        dom, name = (it.get("domain") or "").strip().lower(), (it.get("name") or "").strip()[:160]
        if it.get("id") or not dom or "." not in dom:
            continue
        if it.get("platform") and not name.endswith("(via platform)"):
            name += " (via platform)"
        if (dom, name) not in seen:
            seen.add((dom, name))
            pairs.append(f"{dom} | {name}")
    if pairs:
        lists.append({"id": f"scan_lists:{r['list_id']}", "created": str(r.get("date") or "")[:10],
                      "new_organisations": "\n".join(pairs)})
json.dump({"generated_on": date.today().isoformat(), "lists": lists}, sys.stdout, ensure_ascii=False)
print(f"{len(lists)} lists with new organisations", file=sys.stderr)
