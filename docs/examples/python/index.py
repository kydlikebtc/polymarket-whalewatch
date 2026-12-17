"""Pull the last 30 days of the "smart-money buy share" daily index (stdlib only).

usage: python3 index.py [index-slug]
"""
import json
import os
import sys
import urllib.error
import urllib.request

BASE = os.environ.get("WHALEWATCH_URL", "http://localhost:3000")
KEY = os.environ.get("WHALEWATCH_KEY", "")
slug = sys.argv[1] if len(sys.argv) > 1 else "smart-buy-share"

headers = {"x-feed-token": KEY} if KEY else {}
req = urllib.request.Request(f"{BASE}/api/data/index/{slug}?days=30", headers=headers)
try:
    with urllib.request.urlopen(req, timeout=30) as res:
        body = json.load(res)
except urllib.error.HTTPError as e:
    raise SystemExit(f"{e.code} {e.read().decode()}")

print(f"{body['index']['nameEn']} ({body['index']['unit']}), frozen through {body.get('frozenThrough') or '—'}")
for p in body["points"]:
    print(f"{p['day']}  {'—' if p['value'] is None else p['value']}")
