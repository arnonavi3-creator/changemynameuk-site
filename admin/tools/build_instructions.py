"""Write public/admin/instructions.json: how to change the name with each organisation,
for the admin page (/admin/). Opening a customer or a scanner list there shows, under
each organisation, how to make the change, the proof needed and a link.

Reads the private name change database (business-plans/name-change-db/organisations.json
in the project folder) and keeps only public facts about each organisation: its name,
email domains, how to contact it, the instructions page, form, proof, originals or
copies, fee, time, and whether we've checked it. Internal notes, sources, outreach
status and match keywords stay private. (Avi agreed on 7 Dec 2026 that each
organisation's link, contact method and proof can be public.)

Usage: python3 admin/tools/build_instructions.py /path/to/organisations.json
Rebuild after the database changes, then commit the JSON.
"""
import json, pathlib, re, sys
from datetime import date

CHANNEL = {'online_form': 'online form', 'web_form': 'online form', 'online': 'online', 'app': 'app', 'chat': 'chat',
           'email': 'email', 'phone': 'phone', 'post': 'post', 'branch': 'branch', 'in_person': 'in person',
           'self_service': 'account settings'}
STATUS = {'verified': 'checked', 'source_found': 'page found, not read yet', 'unconfirmed': 'no instructions found yet',
          'generic_guidance': 'general advice only'}


def clean(s):
    return re.sub(r'\s+', ' ', s).strip() if isinstance(s, str) and s.strip() else None


def host(url):
    m = re.match(r'https?://(?:www\.)?([^/:?#]+)', url or '')
    return m.group(1).lower() if m else None


def org_out(o):
    v = o.get('verification') or {}
    status = v.get('status') or 'unconfirmed'
    out = {'n': o['name'], 's': STATUS.get(status, status)}
    if status == 'verified' and v.get('checked_on'):
        out['d'] = v['checked_on']
    if clean(o.get('homepage')):
        out['h'] = o['homepage']
    domains = list(dict.fromkeys([d.lower() for d in (o.get('match') or {}).get('email_domains') or []]))
    if domains:
        out['dom'] = domains
    if status in ('verified', 'source_found') and v.get('source_url') and not o.get('methods'):
        out['src'] = v['source_url']
    ms = []
    for m in (o.get('methods') or [])[:3]:
        mm = {'c': [CHANNEL.get(c, c.replace('_', ' ')) for c in m.get('channels') or []]}
        for k_in, k_out in [('url', 'u'), ('phone', 'p'), ('email', 'e'), ('address', 'a'), ('form', 'f'),
                            ('proof', 'pr'), ('fee', 'fee'), ('processing_time', 't')]:
            val = clean(m.get(k_in))
            if val and not (k_in == 'fee' and val.lower() in ('none stated', 'null')):
                mm[k_out] = val
        if m.get('originals_required') is True:
            mm['orig'] = 1
        if m.get('certified_copy_ok') is True:
            mm['cert'] = 1
        if m.get('scan_ok') in ('yes', 'no', 'not_needed'):
            mm['sc'] = m['scan_ok']
        ms.append(mm)
    if ms:
        out['m'] = ms
    return out


def main(argv):
    if len(argv) < 2:
        print(__doc__)
        return 1
    db = json.load(open(argv[1]))
    orgs = {o['id']: org_out(o) for o in sorted(db['organisations'], key=lambda o: o['id'])}
    repo = pathlib.Path(__file__).resolve().parents[2]
    dest = repo / 'public' / 'admin' / 'instructions.json'
    data = {'built': date.today().isoformat(), 'orgs': orgs}
    dest.write_text(json.dumps(data, ensure_ascii=False, separators=(',', ':')))
    checked = sum(1 for o in orgs.values() if o['s'] == 'checked')
    print('wrote', dest, dest.stat().st_size, 'bytes,', len(orgs), 'organisations,', checked, 'checked')
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv))
