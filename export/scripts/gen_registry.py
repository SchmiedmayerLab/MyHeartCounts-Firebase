# This source file is part of the MyHeart Counts project
#
# SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
# SPDX-License-Identifier: MIT

"""Generate mhc_export/schemas/healthkit-types.json from the grove-fhir catalogs.

Usage: uv run python scripts/gen_registry.py GROVE_DIR --release 0.9.0 --commit SHA
GROVE_DIR is an extracted grove-fhir machine-contracts archive or a checkout of that release.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

# Measurements Grove admits through an authoritative FHIR profile instead of a Mobile measurement row
# (adapter "standardAdapterClaims"); the unit and code come from that standard profile.
STANDARD_CLAIMS: dict[str, dict] = {
    "body-mass-index": {
        "measurement_id": "body-mass-index",
        "profile": "http://hl7.org/fhir/StructureDefinition/bmi",
        "value_kind": "quantity",
        "unit": "kg/m2",
        "integer_only": False,
        "effective": "dateTime",
        "allowed_values": None,
        "code": {"system": "http://loinc.org", "code": "39156-5"},
    },
}


def read(root: Path, path: str) -> dict:
    return json.loads((root / path).read_text())


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("grove_dir", type=Path)
    parser.add_argument("--release", required=True, help="grove-fhir release tag the catalogs come from")
    parser.add_argument("--commit", required=True, help="commit the release tag points to")
    parser.add_argument(
        "--out",
        type=Path,
        default=Path(__file__).resolve().parents[1] / "mhc_export" / "schemas" / "healthkit-types.json",
    )
    args = parser.parse_args()

    adapter = read(args.grove_dir, "catalog/healthkit-adapter.json")
    catalog = read(args.grove_dir, "catalog/measurement-catalog.json")
    if adapter["version"] != args.release:
        raise SystemExit(f"the catalogs are grove {adapter['version']}, not {args.release}")
    measurements = {m["id"]: m for m in catalog["measurements"]}

    types: dict[str, dict] = {}
    for row in adapter["rows"]:
        entry: dict = {"status": row["status"], "title": row["title"]}
        mids = row.get("measurementIDs", [])
        if len(mids) == 1 and mids[0] in measurements:
            m = measurements[mids[0]]
            quantity = m.get("quantity") or {}
            domain = quantity.get("valueDomain") or {}
            entry.update(
                measurement_id=mids[0],
                profile=m["profile"],
                value_kind=m["valueKind"],
                unit=quantity.get("code"),
                integer_only=bool(domain.get("integerOnly")),
                minimum=domain.get("minimum"),
                maximum=domain.get("maximum"),
                effective=m["effective"],
                allowed_values=m.get("allowedValues"),
                code={"system": m["code"]["system"], "code": m["code"]["code"]},
            )
            if m["valueKind"] == "codeableConcept":
                entry["value_system"] = m["resultCodeSystem"]
        elif mids and mids[0] in STANDARD_CLAIMS:
            entry.update(STANDARD_CLAIMS[mids[0]])
        elif mids:
            entry.update(measurement_id=mids[0], value_kind="unmodeled", measurement_ids=mids)
        types[row["sourceTypeIdentifier"]] = entry

    out = {
        "generated_from": {"repo": "SchmiedmayerLab/grove-fhir", "ref": args.release, "commit": args.commit},
        "grove_version": adapter["version"],
        "fhir_version": adapter["fhirVersion"],
        "types": dict(sorted(types.items())),
    }
    args.out.write_text(json.dumps(out, indent=1, ensure_ascii=False) + "\n")
    print(f"wrote {args.out} with {len(types)} types from grove {adapter['version']} @ {args.commit}")


if __name__ == "__main__":
    main()
