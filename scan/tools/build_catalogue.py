#!/usr/bin/env python3
"""Build public/scan/catalogue.json for the inbox scanner from the private organisation database.

The full database (how to change your name at each organisation, proof rules,
sources) is private and is NOT in this repo. This script copies only what the
scanner needs to recognise senders: id, name, category, phase and sender domains.

Usage:
  python3 scan/tools/build_catalogue.py /path/to/organisations.json /path/to/categories.json [--sample]

--sample keeps a short list of well-known organisations. Avi approved publishing
the full names-and-domains list on 18 Nov 2026, so run without it.
"""
import json
import sys
from datetime import date
from pathlib import Path

# Domains too broad to say anything about one organisation.
BLOCKED = {
    "gov.uk", "service.gov.uk", "ac.uk", "nhs.uk", "nhs.net", "nhs.scot", "gov.scot", "gov.wales",
    "moneyhelper.org.uk", "abi.org.uk", "gmail.com", "googlemail.com", "outlook.com",
    "hotmail.com", "yahoo.com", "icloud.com",
}

# Friendly names for domains that several organisations share.
GROUP_LABELS = {
    "dvla.gov.uk": "DVLA",
    "hmrc.gov.uk": "HMRC",
    "dwp.gov.uk": "DWP (benefits and State Pension)",
    "nhsbsa.nhs.uk": "NHS Business Services Authority",
    "nhsbt.nhs.uk": "NHS Blood and Transplant",
    "veterans-uk.mod.gov.uk": "Veterans UK",
    "companieshouse.gov.uk": "Companies House",
    "caa.co.uk": "Civil Aviation Authority",
    "aviva.co.uk": "Aviva",
    "boots.com": "Boots",
    "marksandspencer.com": "M&S",
    "virginmoney.com": "Virgin Money",
    "paypal.com": "PayPal",
    "landg.com": "Legal & General",
    "royallondon.com": "Royal London",
}

PHASE_TITLES = {
    1: "Identity documents",
    2: "Government, legal and civic",
    3: "Money, health and work",
    4: "Home and utilities",
    5: "Online, shopping and travel",
}

SAMPLE_IDS = {
    "hm-passport-office", "dvla-licence", "dvla-v5c", "dva-vehicle", "hmrc", "hmrc-child-benefit",
    "gov-one-login", "slc", "tv-licensing", "hm-land-registry", "nhs-app", "bupa", "specsavers",
    "barclays", "hsbc", "lloyds", "halifax", "monzo", "nationwide", "natwest", "santander",
    "starling", "revolut", "amex", "barclaycard", "klarna", "paypal", "paypal-credit", "nsi",
    "hargreaves-lansdown", "nest", "aviva-pensions", "aviva-insurance", "aviva-health", "admiral",
    "octopus-energy", "british-gas", "thames-water", "ee", "virgin-media", "sky", "bt",
    "amazon", "apple-id", "google-account", "spotify", "netflix", "ebay", "nectar", "tesco-clubcard", "boots-advantage", "boots-pharmacy",
    "ba-executive-club", "easyjet", "trainline", "experian", "nmc", "o2", "vodafone",
    "ovo", "edf", "royal-mail",
}


# ---------------------------------------------------------------------------
# One list: every organisation is linked to the checklist step it belongs to
# (the ids used by buildItems() in public/check/checklist.js). The checklist
# shows inbox findings under that step, and progress rows share org ids.
# "item" is a list in order of preference: the checklist uses the first one
# that is on the person's list (for example a bank goes under its own bank
# step if they ticked it, else under "app bank" or "other banks").
# ---------------------------------------------------------------------------
ITEM_BY_ID = {
    "hm-passport-office": ["passport"], "dvla-licence": ["dvla"], "dva-licence": ["dva"],
    "dvla-v5c": ["v5c"], "dva-vehicle": ["v5c"], "ukvi-evisa": ["ukvi"],
    "hmrc": ["hmrc"], "hmrc-self-employed": ["hmrc", "selfemp"], "help-to-save": ["hmrc", "invest"],
    "hmrc-child-benefit": ["benefits"], "hmrc-childcare": ["benefits"],
    "slc": ["slc"], "student-finance-england": ["slc"], "saas": ["slc"],
    "electoral-register": ["vote"], "eoni": ["vote"], "council-tax": ["council"], "ni-rates": ["council"],
    "tv-licensing": ["tv"], "companies-house": ["companies-house"], "companies-house-psc": ["companies-house"],
    "hm-land-registry": ["land"], "registers-scotland": ["land"], "lps-ni-land": ["land"],
    "opg-lpa": ["will"], "nsi": ["bonds", "invest"], "paypal": ["paypal"], "wise": ["paypal"], "curve": ["paypal"],
    "paypal-credit": ["cards", "paypal"],
    "lloyds": ["bank-lloyds"], "halifax": ["bank-lloyds"], "bank-of-scotland": ["bank-lloyds"],
    "mbna": ["bank-lloyds", "cards"], "hsbc": ["bank-hsbc"], "first-direct": ["bank-hsbc"],
    "natwest": ["bank-natwest"], "rbs": ["bank-natwest"], "ulster-bank": ["bank-natwest"],
    "barclays": ["bank-barclays"], "barclaycard": ["cards", "bank-barclays"],
    "nationwide": ["bank-nationwide"], "santander": ["bank-santander"],
    "monzo": ["bank-appbank"], "starling": ["bank-appbank"], "revolut": ["bank-appbank"],
    "chase-uk": ["bank-appbank"], "kroo": ["bank-appbank"], "zempler": ["bank-appbank"],
    "tide": ["bank-appbank", "selfemp"], "mettle": ["bank-appbank", "selfemp"],
    "royal-mail": ["online"], "school-nursery": ["school"], "landlord": ["landlord"],
    "housing-association": ["landlord"], "deposit-dps": ["landlord"], "deposit-mydeposits": ["landlord"],
    "deposit-tds": ["landlord"], "dentist": ["dentist"], "optician": ["dentist"], "specsavers": ["dentist"],
    "denplan": ["dentist"], "gp-nhs": ["gp"], "nhs-app": ["gp"], "nhs-scotland": ["gp"], "nhs-wales": ["gp"],
    "hsc-ni": ["gp"], "boots-pharmacy": ["gp"], "employer": ["employer"], "workplace-pension": ["wpension"],
    "nest": ["wpension", "ppension"], "now-pensions": ["wpension", "ppension"], "peoples-pension": ["wpension", "ppension"],
    "smart-pension": ["wpension", "ppension"], "nhs-pensions": ["wpension"], "teachers-pensions": ["wpension"],
    "mycsp": ["wpension"], "lgps": ["wpension"], "uss": ["wpension"], "police-pension": ["wpension"],
    "armed-forces-pension": ["wpension"], "sppa": ["wpension"], "dwp-state-pension": ["benefits"],
    "veterans-uk": ["benefits"], "motability": ["benefits", "carins"],
}
ITEM_BY_CATEGORY = {
    "banking": ["bank-otherbank", "bank-appbank"], "credit": ["cards"], "investments": ["invest"],
    "pensions": ["ppension", "wpension"], "energy": ["energy"], "water": ["water"],
    "subscriptions": ["subs", "online"], "retail": ["subs", "online"], "memberships": ["subs", "online"],
    "travel": ["airline", "subs"], "credit-identity": ["online"], "government": ["benefits", "hmrc"],
    "civic": ["council"], "identity": ["inventory"], "home-family": ["school", "landlord"],
    "legal-property": ["regulator", "selfemp"], "health": ["healthins", "gp"],
}
MOBILE = {"ee", "o2", "three", "vodafone", "giffgaff", "id-mobile", "lebara", "lyca", "smarty", "tesco-mobile", "voxi"}


def checklist_items(o):
    """The checklist step(s) this organisation belongs under, most specific first."""
    oid, cat, tags = o["id"], o["category"], set(o.get("applies_when") or [])
    if oid in ITEM_BY_ID:
        return ITEM_BY_ID[oid]
    if cat == "telecoms":
        return ["mobile", "broadband"] if oid in MOBILE else ["broadband", "mobile"]
    if cat == "insurance":
        n = (oid + " " + o["name"]).lower()
        for word, item in (("travel", "travelins"), ("life", "lifeins"), ("protection", "lifeins"),
                           ("pet", "subs"), ("health", "healthins"), ("home", "homeins")):
            if word in n:
                return [item]
        return ["carins", "homeins"]
    if cat == "work":
        if "union" in tags or "member_body" in tags:
            return ["member", "regulator", "employer"]
        if "regulated" in tags:
            return ["regulator", "member"]
        return ["employer", "regulator"]
    if cat == "government" and "student" in tags:
        return ["slc"]
    return ITEM_BY_CATEGORY.get(cat, ["inventory"])


def main(argv):
    if len(argv) < 3:
        print(__doc__)
        return 1
    orgs = json.load(open(argv[1]))["organisations"]
    cats = {c["id"]: c for c in json.load(open(argv[2]))}
    sample = "--sample" in argv

    out = []
    for o in orgs:
        if o.get("kind") != "specific":
            continue
        if sample and o["id"] not in SAMPLE_IDS:
            continue
        domains = sorted({d.lower().strip() for d in o.get("match", {}).get("email_domains", [])} - BLOCKED)
        if not domains:
            continue
        out.append({
            "id": o["id"],
            "name": o["name"],
            "category": o["category"],
            "phase": o["phase"],
            "priority": o.get("priority"),
            "nations": o.get("nations") or [],
            "item": checklist_items(o),
            "domains": domains,
        })

    used = {o["category"] for o in out}
    catalogue = {
        "version": 1,
        "generated_on": date.today().isoformat(),
        "sample": sample,
        "phases": {str(k): v for k, v in PHASE_TITLES.items()},
        "categories": {cid: cats[cid]["label"] for cid in sorted(used) if cid in cats},
        "groups": GROUP_LABELS,
        "organisations": sorted(out, key=lambda o: (o["phase"], o["name"].lower())),
    }
    dest = Path(__file__).resolve().parents[2] / "public" / "scan" / "catalogue.json"
    dest.write_text(json.dumps(catalogue, ensure_ascii=False, indent=1) + "\n")
    print(f"Wrote {len(out)} organisations to {dest}")

    # The same list for the accounts database (Supabase organisations table), so
    # progress rows, the checklist and the scanner all use one set of ids.
    def q(v):
        return "'" + str(v).replace("'", "''") + "'"
    def arr(xs):
        return "array[" + ", ".join(q(x) for x in xs) + "]::text[]" if xs else "'{}'::text[]"
    rows = [f"  ({q(o['id'])}, {q(o['name'])}, {q(o['category'])}, {int(o['phase'])}, {arr(o['domains'])}, {arr(o.get('item') or [])})"
            for o in out]
    seed = Path(__file__).resolve().parents[2] / "supabase" / "organisations-seed.sql"
    seed.write_text(
        "-- Generated by scan/tools/build_catalogue.py from the private name change database.\n"
        "-- Do not edit by hand: rebuild the catalogue, then run this in the Supabase SQL editor.\n"
        "-- Upserts names, categories, phases, domains and checklist steps; leaves guide fields alone.\n"
        "alter table public.organisations add column if not exists checklist_items text[] not null default '{}';\n\n"
        "insert into public.organisations (id, name, category, phase, domains, checklist_items) values\n"
        + ",\n".join(rows) +
        "\non conflict (id) do update set name = excluded.name, category = excluded.category, phase = excluded.phase,\n"
        "  domains = excluded.domains, checklist_items = excluded.checklist_items, updated_at = now();\n")
    print(f"Wrote {len(rows)} organisations to {seed}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
