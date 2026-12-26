<!--
This source file is part of the MyHeart Counts project

SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
SPDX-License-Identifier: MIT
-->

# Scripts

`gen_registry.py` reads `catalog/healthkit-adapter.json` and `catalog/measurement-catalog.json` from an extracted grove-fhir machine-contracts archive (or a checkout of that release) and writes `schemas/healthkit-types.json`. CI regenerates it from the pinned release archive and fails when it differs.

```sh
curl -fsSLO https://github.com/SchmiedmayerLab/grove-fhir/releases/download/0.9.0/grove-fhir-machine-contracts-0.9.0.tar.gz
mkdir grove-0.9.0 && tar -xzf grove-fhir-machine-contracts-0.9.0.tar.gz -C grove-0.9.0
uv run python scripts/gen_registry.py grove-0.9.0 --release 0.9.0 --commit 805da4180ac1c42e8d5383a0e74d0f1e91a62a83
```
