"""Compare recovered MySQL results against the source snapshot manifest."""

import json
from pathlib import Path
import sys


manifest, results = map(Path, sys.argv[1:])
report = json.loads(manifest.read_text())
actual = [line.split("\t") for line in results.read_text().splitlines()]
expected = [[str(report["count"]), report["minimum"], report["maximum"], report["firstId"], report["lastId"]]]
expected.extend([list(map(str, sample)) for sample in report["samples"]])
if actual != expected:
    sys.exit("Restore verification failed: count, UTC bounds, IDs or sample measurements differ.")
print(f"VERIFIED mode={report['mode']} rows={report['count']} "
      f"from_utc={report['minimum']} to_utc={report['maximum']} last_id={report['lastId']}")
