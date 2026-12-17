"""Look up wallet intel for a batch of addresses (Pro plan or above; stdlib only).

usage: python3 wallet_intel.py <address> [address...]   (up to 100)
"""
import json
import os
import sys
import urllib.error
import urllib.request

BASE = os.environ.get("WHALEWATCH_URL", "http://localhost:3000")
KEY = os.environ.get("WHALEWATCH_KEY", "")
addresses = sys.argv[1:]
if not addresses:
    raise SystemExit(__doc__)

req = urllib.request.Request(
    f"{BASE}/api/wallets/intel",
    data=json.dumps({"addresses": addresses}).encode(),
    headers={"x-feed-token": KEY, "content-type": "application/json"},
    method="POST",
)
try:
    with urllib.request.urlopen(req, timeout=30) as res:
        body = json.load(res)
except urllib.error.HTTPError as e:
    raise SystemExit(f"{e.code} {e.read().decode()}")

for w in body["wallets"]:
    if not w["known"]:
        print(f"{w['address']}  unknown to this site")
        continue
    stats = w.get("stats") or {}
    sm = w.get("smartMoney") or {}
    pnl = "—" if stats.get("pnl") is None else f"{'-' if stats['pnl'] < 0 else ''}${abs(round(stats['pnl'])):,}"
    labels = ",".join(w.get("labels") or []) or "—"
    print(f"{w['address']}  pool={'yes' if sm.get('inPool') else 'no'}  band={sm.get('scoreBand') or '—'}  pnl={pnl}  labels={labels}")
