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


# Who does the change (Avi's rule, 24 Dec 2026):
#   original documents, being there in person, or signing in to an app or account
#   -> the customer; an email or a letter -> us; not checked yet -> we're checking.
# Each method is judged on its own. Any method we can do by email or letter without
# originals makes it ours. A checked method where the details don't settle it (no
# channel recorded) counts as checking.
# Phone (Avi, 24 Dec): if we can call and no customer identification is needed, it's
# ours; if they identify the customer (security questions, ID, account holder only),
# it's the customer's; if our records don't say, we're checking.
US_CHANNELS = {'email', 'post'}
CUSTOMER_CHANNELS = {'online', 'online form', 'online upload', 'app', 'account settings', 'branch', 'in person', 'chat'}
PHONE_ID = re.compile(r'secur(ity|e) (question|check)|verif|identif|identity|account holder|passcode|password|photo id|approved id|speak to (the )?(account holder|customer|member|policyholder)|must call', re.I)
PHONE_NO_ID = re.compile(r'no (id|identification|security)( (check|question)s?)? (is )?(needed|required)|anyone can call|on (their|your) behalf', re.I)


def phone_id(m):
    """'yes' if the call needs the customer identified, 'no' if not, None if our records don't say."""
    text = ' '.join(str(m.get(k) or '') for k in ('proof', 'notes', 'form'))
    if PHONE_NO_ID.search(text):
        return 'no'
    if PHONE_ID.search(text):
        return 'yes'
    return None
ORIGINALS = re.compile(r'\boriginal (marriage |civil partnership |birth )?(certificate|document|deed|decree|final order)s?\b|\boriginals\b', re.I)


def needs_originals(m):
    # A certified copy or a scan instead of the original means we can send it.
    if m.get('cert') or m.get('sc') == 'yes':
        return False
    if m.get('orig'):
        return True
    return bool(ORIGINALS.search(m.get('pr') or ''))


def method_who(m):
    ch = set(m.get('c') or [])
    if not ch:
        return 'checking', 'no way of contacting them recorded'
    if needs_originals(m):
        return 'customer', 'needs original documents'
    if ch & US_CHANNELS:
        return 'us', 'by ' + ' or '.join(sorted(ch & US_CHANNELS, key=['email', 'post'].index)).replace('post', 'letter')
    if 'phone' in ch:
        if m.get('pid') == 'no':
            return 'us', 'by phone, no customer identification needed'
        if m.get('pid') is None:
            return 'checking', 'by phone: we don\'t know yet if they need to identify the customer'
    reason = {'branch': 'in a branch', 'in person': 'in person', 'app': 'in their app', 'online': 'in their online account',
              'account settings': 'in their online account', 'online form': 'through their online form',
              'online upload': 'by uploading documents to their account', 'phone': 'by phone, and they identify the customer',
              'chat': 'by chat'}
    return 'customer', 'only ' + ' or '.join(reason.get(c, c) for c in sorted(ch))


def who_does_it(out):
    if out['s'] != 'checked' or not out.get('m'):
        return 'checking', 'we are still checking this organisation'
    judged = [method_who(m) for m in out['m']]
    for w, r in judged:
        if w == 'us':
            return w, r
    # A route that might be ours (a phone call we're still checking) beats a customer-only one.
    for want in ('checking', 'customer'):
        for w, r in judged:
            if w == want:
                return w, r
    return judged[0]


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
        if 'phone' in (m.get('channels') or []):
            pid = phone_id(m)
            if pid:
                mm['pid'] = pid
        if m.get('scan_ok') in ('yes', 'no', 'not_needed'):
            mm['sc'] = m['scan_ok']
        ms.append(mm)
    if ms:
        out['m'] = ms
    out['w'], out['wr'] = who_does_it(out)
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
    from collections import Counter
    print('who does it:', dict(Counter(o['w'] for o in orgs.values())))
    phone = [o for o in orgs.values() if any('phone' in m['c'] for m in o.get('m', []))]
    print('with a phone route:', len(phone), dict(Counter(o['w'] for o in phone)))
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv))
