#!/usr/bin/env python3
"""Compare the readings stored in Cosmos DB (read through GET /api/readings) with the expected
dew point and status of the test vectors sent by 07-send-test-vectors.sh.

Environment: API_BASE (https://<function-app-host>), KEY (function key), START_EPOCH (when sending began),
SENT_FILE (one line per vector: "temperature humidity expectedDewPoint expectedStatus").
The key is never printed.
"""
import json
import os
import sys
import time
import urllib.request
from datetime import datetime, timezone


def parse_ts(iso):
    """'2026-12-12T08:00:00.123Z' -> epoch seconds (UTC)."""
    return datetime.strptime(iso[:19], "%Y-%m-%dT%H:%M:%S").replace(tzinfo=timezone.utc).timestamp()


def read_expected(path):
    expected = []
    with open(path) as f:
        for line in f:
            if not line.strip():
                continue
            t, h, dp, status = line.rstrip("\n").split(" ", 3)
            expected.append((float(t), float(h), float(dp), status.strip("'")))
    return expected


def find_matches(expected, readings, start_epoch, results):
    """readings are newest first (as the API returns them). Fills results[(t, h)] = reading."""
    for (t, h, _dp, _status) in expected:
        if (t, h) in results:
            continue
        for r in readings:
            if r.get("temperature") == t and r.get("humidity") == h and parse_ts(r["receivedAt"]) >= start_epoch - 5:
                results[(t, h)] = r
                break


def fetch(base, key):
    with urllib.request.urlopen(f"{base}/api/readings?code={key}", timeout=30) as resp:
        return json.load(resp)["readings"]


def main():
    base, key = os.environ["API_BASE"], os.environ["KEY"]
    start = int(os.environ["START_EPOCH"])
    tries = int(os.environ.get("POLL_TRIES", "18"))
    pause = float(os.environ.get("POLL_PAUSE", "5"))
    expected = read_expected(os.environ["SENT_FILE"])

    results = {}
    for _ in range(tries):
        try:
            readings = fetch(base, key)
        except Exception as e:  # never print the URL: it contains the key
            print("  API call failed:", type(e).__name__)
            readings = []
        find_matches(expected, readings, start, results)
        if len(results) == len(expected):
            break
        time.sleep(pause)

    bad = 0
    print(f"{'temp':>6} {'hum':>5} | {'dewPoint':>8} {'expected':>8} | {'status':<12} {'expected':<12} | result")
    for (t, h, dp, status) in expected:
        r = results.get((t, h))
        if not r:
            print(f"{t:>6} {h:>5} | not found in Cosmos DB (is processTelemetry running? see docs/RUNBOOK.md, troubleshooting)")
            bad += 1
            continue
        ok = abs(r["dewPoint"] - dp) < 0.005 and r["status"] == status and r.get("scenario") == "S25"
        bad += 0 if ok else 1
        print(f"{t:>6} {h:>5} | {r['dewPoint']:>8} {dp:>8} | {r['status']:<12} {status:<12} | {'PASS' if ok else 'FAIL'}")
    print()
    print("ALL PASS" if bad == 0 else f"{bad} problem(s)")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
