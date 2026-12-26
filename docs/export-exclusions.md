<!--

This source file is part of the My Heart Counts Firebase open-source project

SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)

SPDX-License-Identifier: MIT

-->

# Marking User Data as Unusable for Export

Some participant data must never reach the research team even though it stays in Firebase: a participant withdraws consent, or a processing step (for example LLM nudge generation) failed for them and the resulting records would skew an analysis. This page defines one marker that every export stage checks. It flags data, it never deletes anything.

## The `exportExclusions` collection

One document per excluded user in the top-level Firestore collection `exportExclusions`, keyed by the Firebase Auth uid (the same id as `users/{uid}`):

```json
{
  "scope": ["*", "nudges"],
  "decisions": [
    {
      "scope": ["nudges"],
      "reason": "nudge-generation-failure",
      "createdAt": "2026-11-20T09:12:40Z",
      "createdBy": "coordinator@example.edu"
    },
    {
      "scope": ["*"],
      "reason": "consent-withdrawn",
      "note": "withdrew by email on 2026-11-28",
      "createdAt": "2026-11-30T14:05:11Z",
      "createdBy": "coordinator@example.edu"
    }
  ]
}
```

| Field       | Required | Meaning                                                                                              |
| ----------- | -------- | ---------------------------------------------------------------------------------------------------- |
| `scope`     | yes      | Array of scope strings (see below). Data matching any entry is excluded. The only field pipelines read. |
| `decisions` | yes      | One entry per decision, append-only: the `scope` it added, a `reason` tag (e.g. `consent-withdrawn`, `nudge-generation-failure`), an optional `note`, `createdAt` and `createdBy`. |

Pipelines read only `scope`. `decisions` is the audit trail; editing it never changes what is exported.

The collection has no Firestore security rule, so clients can neither read nor change it. Only people with console access or a service account write to it. The documents are keyed by uid and never by the pseudonymous participant id, so the list cannot be joined against exported data.

### Scope strings

| Scope                     | Excludes                                                        |
| ------------------------- | --------------------------------------------------------------- |
| `*`                       | Everything about this user, in every pipeline.                  |
| `healthkit`               | All HealthKit samples.                                          |
| `healthkit/<type>`        | One HealthKit type, e.g. `healthkit/HKQuantityTypeIdentifierHeartRate`. |
| `nudges`                  | Planned and sent nudges (`nudges`, `notificationHistory`).      |
| `questionnaires`          | Questionnaire responses.                                        |
| `sensorkit`               | SensorKit streams.                                              |

Each pipeline checks only the scopes it owns plus `*`. A nudge-only exclusion leaves HealthKit flowing. Unknown scope strings are ignored, so a typo excludes nothing. The script below rejects them; the console does not, so prefer the script and check the run envelope (see below) after a console edit.

## How pipelines apply it

- The HealthKit export reads the collection at plan time together with the user documents and drops every unit of an excluded user and type before any worker runs. The run envelope counts the dropped users under the reason `excluded`, next to `withdrawn`, `deletion_requested` and `no_account`.
- Future nudge, questionnaire and SensorKit pipelines read the same collection and check their own scope.
- Exclusion only stops future runs. Rows published before the entry was added stay in the data lake until participant-level retraction exists.

## Relation to withdrawal and deletion

`markAccountForStudyWithdrawal` sets `hasWithdrawnFromStudy` on the user document. The export already skips those users, and users whose document has `toBeDeleted` set, a legacy flag that nothing here sets or processes anymore. Both flags live on a document the participant can update, and re-enrollment clears the withdrawal flag again. Add an `exportExclusions` entry whenever the decision must hold regardless of what the participant does in the app.

The marker does not change app behaviour: nudges are still generated and sent, data is still uploaded.

## Adding an entry

Adding is always additive: a new decision widens `scope` and never removes what an earlier decision excluded. Adding `nudges` for a user who already has `*` keeps `*`.

**Firebase console:** Firestore Database, collection `exportExclusions`, Add document, document id = uid, `scope` as an array and `decisions` as an array with one map. For an existing document, append the new scope strings to `scope` and a new map to `decisions`.

**Python:** sign in once with `gcloud auth application-default login` using an account that may write to the project, then:

```python
# add_export_exclusion.py <project> <uid> <reason> <created-by> [scope ...]
import sys
from datetime import datetime, timezone

from google.cloud import firestore  # pip install google-cloud-firestore

SCOPES = {"*", "healthkit", "nudges", "questionnaires", "sensorkit"}

project, uid, reason, created_by, *scope = sys.argv[1:]
scope = scope or ["*"]
bad = [s for s in scope if s not in SCOPES and not s.startswith("healthkit/HK")]
if bad:
    sys.exit(f"unknown scope: {bad}; allowed: {sorted(SCOPES)} or healthkit/<HK type>")
decision = {"scope": scope, "reason": reason, "createdAt": datetime.now(timezone.utc), "createdBy": created_by}
firestore.Client(project=project).collection("exportExclusions").document(uid).set(
    {"scope": firestore.ArrayUnion(scope), "decisions": firestore.ArrayUnion([decision])},
    merge=True,
)
print(f"excluded {uid} ({scope}) in {project}")
```

```sh
python add_export_exclusion.py myheart-counts-development abc123 nudge-generation-failure me@example.edu nudges
python add_export_exclusion.py myheart-counts-development abc123 consent-withdrawn me@example.edu
```

Narrowing and lifting are deliberate console steps that keep the document and its trail:

- **Narrowing:** first add every scope that must stay excluded (for example `nudges` when going from `*` to nudges only), then remove the broader string from `scope`, then append a decision that records why. Never remove first, or the user is briefly not excluded at all.
- **Lifting:** set `scope` to an empty array and append a decision with the reason. Do not delete the document, that would erase the decision trail.
