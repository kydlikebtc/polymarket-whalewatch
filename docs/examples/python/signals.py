"""Pull the last 24 hours of signals and print large trades and consensus events (stdlib only)."""
import json
import os
import time
import urllib.error
import urllib.request

BASE = os.environ.get("WHALEWATCH_URL", "http://localhost:3000")
KEY = os.environ.get("WHALEWATCH_KEY", "")


def get(path):
    for attempt in range(2):
        req = urllib.request.Request(BASE + path, headers={"x-feed-token": KEY})
        try:
            with urllib.request.urlopen(req, timeout=30) as res:
                return json.load(res)
        except urllib.error.HTTPError as e:
            if e.code == 429 and attempt == 0:
                time.sleep(int(e.headers.get("retry-after", "60")))
                continue
            raise SystemExit(f"{e.code} {e.read().decode()}")


feed = get("/api/signals?windowHours=24")
print(f"healthy={feed['healthy']} delayedMin={feed['delayedMin']} signals={len(feed['bus'])}")
for s in feed["bus"][:10]:
    usd = "" if s.get("netUsd") is None else f" ${round(s['netUsd']):,}"
    print(f"{s['sourceType']:<10} {s.get('outcome') or ''}{usd}  {s.get('title') or s.get('conditionId')}")
