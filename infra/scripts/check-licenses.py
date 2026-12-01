#!/usr/bin/env python3
import json
import sys
from pathlib import Path

report = json.loads(Path(sys.argv[1]).read_text())
baseline = json.loads(Path(sys.argv[2]).read_text())
allowed = set(baseline.get("allowed_licenses", []))
found = {str(item.get("licenses", "UNKNOWN")) for item in report.values()}
unknown = sorted(found - allowed)
if unknown:
    print("Unreviewed licenses: " + ", ".join(unknown), file=sys.stderr)
    sys.exit(1)
print(f"License baseline passed for {len(report)} packages")
