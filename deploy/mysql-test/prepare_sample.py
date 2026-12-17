"""Convert a bounded AS-Lung UTC CSV sample to an import transaction."""

import csv
from datetime import datetime
import hashlib
from itertools import islice
import math
from pathlib import Path
import re
import sys


COLUMNS = {
    "PM1_G3": "ch1",
    "PM2.5_G3": "ch2",
    "PM10_G3": "ch3",
    "temperature": "ch4",
    "rh": "ch5",
    "co2": "ch6",
    "battery": "ch7",
    "PM1_GSA": "ch29",
    "PM2.5_GSA": "ch30",
    "PM10_GSA": "ch31",
}
TIME_COLUMN = "datatime(UTC+0)"
UID_COLUMN = "aslung_id"


def number(value, column, row):
    if not value or not value.strip():
        return "NULL"
    try:
        numeric = float(value)
    except ValueError:
        numeric = math.nan
    if not math.isfinite(numeric):
        raise ValueError(f"Invalid value in {column} on row {row}.")
    return repr(numeric)


def transaction(path, limit):
    if not 1 <= limit <= 10000:
        raise ValueError("Sample must contain 1 to 10,000 rows per import.")
    with path.open("rb") as stream:
        digest = hashlib.file_digest(stream, "sha256").hexdigest()
    with path.open(encoding="utf-8-sig", newline="") as stream:
        reader = csv.DictReader(stream)
        fields = reader.fieldnames or []
        if TIME_COLUMN not in fields or UID_COLUMN not in fields or not any(key in fields for key in COLUMNS):
            raise ValueError("Expected the AS-Lung UTC timestamp, device ID and measurement headers.")
        rows = []
        for index, row in enumerate(islice(reader, limit), 1):
            if None in row or None in row.values():
                raise ValueError(f"Invalid number of CSV fields on row {index}.")
            uid = row[UID_COLUMN].strip()
            if not re.fullmatch(r"[A-Za-z0-9_-]{1,80}", uid):
                raise ValueError(f"Invalid AS-Lung device ID on row {index}.")
            try:
                timestamp = datetime.fromisoformat(row[TIME_COLUMN].strip())
            except ValueError:
                raise ValueError(f"Invalid UTC timestamp on row {index}.") from None
            if timestamp.tzinfo is not None or timestamp.year < 1000:
                raise ValueError(f"Expected a UTC datetime without an offset on row {index}.")
            values = [number(row.get(key), key, index) for key in COLUMNS]
            fields = ["'" + uid + "'", "'" + timestamp.isoformat(sep=" ", timespec="microseconds") + "'"]
            fields.extend(values)
            fields.extend([f"UNHEX('{digest}')", str(index)])
            rows.append("(" + ",".join(fields) + ")")
    if not rows:
        raise ValueError("The CSV contains no measurements.")
    columns = ",".join(["uid", "`time`", *COLUMNS.values(), "sample_digest", "sample_row"])
    print("START TRANSACTION;")
    for start in range(0, len(rows), 250):
        values = ",\n".join(rows[start:start + 250])
        print(f"INSERT INTO rawdata ({columns}) VALUES\n{values}\n"
              "ON DUPLICATE KEY UPDATE sample_row=rawdata.sample_row;")
    print("COMMIT;")
    print(f"Validated {len(rows)} historical sample rows.", file=sys.stderr)


if __name__ == "__main__":
    try:
        transaction(Path(sys.argv[1]), int(sys.argv[2]))
    except (OSError, UnicodeError, ValueError, csv.Error) as error:
        sys.exit(str(error))
