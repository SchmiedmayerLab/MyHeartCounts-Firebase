<!--

This source file is part of the My Heart Counts Firebase open-source project

SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)

SPDX-License-Identifier: MIT

-->

# Setting Up a New Study Variant

The My Heart Counts study consists of several independent study variants (currently `stanford` and `imperial`), each defined by its own study bundle. The variants currently correspond to physical regions (`stanford` covers the United States, `imperial` the United Kingdom), but there is no requirement that each variant maps onto a distinct region.

Each variant has its own Firebase projects and deployments: one staging and one production. A single iOS binary is shared across all variants. The app decides which project to connect to from the participant's onboarding entries (currently only the selected country), and App Store builds connect to a production deployment.

Variants are not regions. A second US study with a physically separate backend is a new variant. The region is only an eligibility rule inside a variant's study definition.

Some places are still keyed by region today (plist keys, CI var names). They are marked **region-keyed today** below.

Current status for the backend (subject to change):
`stanford` is live. `imperial` currently runs on the `stanford` backend. Its own CI jobs exist but stay off until its project is configured.

`<VARIANT>` below stands for the variant name, e.g. `IMPERIAL`.

## Order

1. Create the Firebase project with OpenTofu
2. Set the secret values and upload the APNs key
3. Fix the functions listed below, then deploy the backend
4. Add and define the new study variant in [MyHeartCounts-StudyDefinitions](https://github.com/SchmiedmayerLab/MyHeartCounts-StudyDefinitions), and publish a new study bundle revision
5. Add the variant to the iOS app and release

## 1. Firebase Project

[`infra/`](../infra/README.md) creates each project with OpenTofu: Blaze billing, APIs, Firestore `(default)`, the default Storage bucket and the [data collection bucket](../README.md#data-collection-bucket) in the variant's location (e.g. `europe-west2` for `imperial`), Identity Platform with email/password sign-in (needed for the blocking functions), and the iOS app `edu.stanford.MyHeartCounts`. Firestore's location cannot be changed later. `stanford` is not managed there.

The steps it leaves manual, such as the APNs auth key (without it, nudges are never delivered), are listed in [After Apply](../infra/README.md#after-apply).

## 2. Service Accounts

OpenTofu creates the accounts and grants their roles, listed in [`infra/modules/variant/main.tf`](../infra/modules/variant/main.tf). The two runtime accounts are hardcoded in [`helpers.ts`](../functions/src/functions/helpers.ts):

- **`cloudfunctionsserviceaccount`**: scheduled jobs, Firestore triggers, deletions, nudges, feedback mail.
- **`limited-cloudfunction-sa`**: callables, auth blocking functions, `getStudyDefinition`.
- **`firebase-deployer`**: CI deploys and the study bundle upload.

These roles are derived from the code. Before go-live, compare them against `stanford` production with `gcloud projects get-iam-policy <stanford-project-id>`.

The deployer key is long-lived. Keep it only in the GitHub `production` environment, and rotate it when someone with access to that environment leaves.

## 3. Secrets

OpenTofu creates the secrets without values. Set them before the first deploy, which fails if one is missing. See [`env.ts`](../functions/src/env.ts).

- `LLM_API_KEY`, `LLM_API_BASE_URL`: OpenAI-compatible endpoint for nudges. Prompts include age, gender, conditions and education, so check the provider's data residency for the variant.
- `SMTP_HOST`, `SMTP_PORT`, `SMTP_USERNAME`, `SMTP_PASSWORD`, `FEEDBACK_SENDER_EMAIL`, `FEEDBACK_COORDINATOR_EMAIL`: feedback mails, usually sent to the variant's study team.

## 4. Functions

- **`processUserDeletions`** ([`processUserDeletions.ts`](../functions/src/functions/processUserDeletions.ts)): deletes `users/<uid>/` from the project's default bucket and from `DATA_COLLECTION_BUCKET`, if set. The functions service account needs list and delete access to both, e.g. `roles/storage.objectUser`.
- **`getStudyDefinition`** ([`index.ts:25`](../functions/src/index.ts#L25)): redirects to a fixed `stanford` bucket. The app does not use it. TODO: make the bucket configurable.
- **Functions region**: none is set, so everything deploys to `us-central1`, and the app calls `us-central1`. If the variant's data must stay in-country, set a region with `setGlobalOptions` and pass the same region to `Functions.functions(region:)` in iOS.
- **Nudges** ([`planNudges.ts`](../functions/src/functions/planNudges.ts), [`planPosttrialNudges.ts`](../functions/src/functions/planPosttrialNudges.ts)): only `en` and `es` (Latin American Spanish) are supported. A new language needs predefined nudges and prompt text. The hardcoded model names must also exist at the variant's LLM endpoint.
- **`onArchivedLiveHealthSampleUploaded`, `processPendingHealthSampleDeletions`**: disabled in [`index.ts`](../functions/src/index.ts). If you re-enable them, the Storage trigger needs `roles/pubsub.publisher` for the Cloud Storage service agent.

## 5. CI/CD

The backend and study definitions repos use the GitHub environment `production` with one pair per variant:

- var `FIREBASE_PROJECT_ID_PRODUCTION_<VARIANT>`
- secret `GOOGLE_APPLICATION_CREDENTIALS_BASE64_PRODUCTION_<VARIANT>` (base64 of the deployer JSON key)

**Region-keyed today:** the existing pairs are `_US` (`stanford`) and `_UK` (`imperial`). Name new ones after the variant.

## Repo Specifics

### MyHeartCounts-Firebase

- [`deployment.yml`](../.github/workflows/deployment.yml): expose the var in the `vars` job, then add a `deployfirebase-production-<variant>` job modeled on the UK job. Production deploys `stanford` first, then the other variants.
- `imperial` needs no workflow change. Its job starts running once `FIREBASE_PROJECT_ID_PRODUCTION_UK` is set to something other than `TODO`.
- A GitHub release triggers the production deploy via [`update-versions-on-release.yml`](../.github/workflows/update-versions-on-release.yml).

### MyHeartCounts-StudyDefinitions

- `Sources/MHCStudyDefinitionExporter/Study.swift`: `mhcStudyDefinition(for:)` builds one definition per variant. Add the variant there with its own eligibility (`participationCriterion`) and bump `studyRevision`.
- The exporter builds one bundle per variant: `mhcStudyBundle.studybundle.tar.zst` for `stanford` and `mhcStudyBundle-<variant>.studybundle.tar.zst` for the others. Add the new variant to the loops in `.github/workflows/publish-study-definition.yml`.
- Per-variant study resources are named `<Resource>~<variant>+<locale>.md`, e.g. `Consent~imperial+en-GB.md`. The locale selects among localizations of that variant's resource based on the device locale. Add consent, participant information, privacy notice and withdrawal documents for the new variant.
- `.github/workflows/publish-study-definition.yml`: add the variant's var and secret, then copy the three US steps (auth, upload, verify) in `authenticate-and-publish-production`. The UK steps already exist but are disabled with `if: ${{ false }}`. **Region-keyed today:** until then, every bundle is uploaded to the `stanford` project.
- Bundles are uploaded to `gs://<project>.firebasestorage.app/public/`. The upload runs `gsutil acl ch`, which fails on buckets with uniform bucket-level access.

### MyHeartCounts-iOS

- `MyHeartCounts/SharedContext/StudyVariant.swift`: add a case. It defines the variant's region (used for locale) and news path. Website and privacy URLs live in `MyHeartCounts/MyHeartCounts+Website.swift`.
- `MyHeartCounts/Supporting Files/GoogleService-Info.plist`: one entry per project. The committed file is a placeholder. Add an entry with the new project's config, making sure `STORAGE_BUCKET` is `<project>.firebasestorage.app`. Then update the `GOOGLE_SERVICE_INFO_PLIST_BASE64` secret in each GitHub environment. **Region-keyed today:** the keys are `US` and `UK`.
- `MyHeartCounts/Modules/DeferredConfigLoading.swift`: map the variant to its plist entry in `_firebaseOptions(for:)`. **Region-keyed today:** it maps a region via `FirebaseConfigSelector.region`.
- `MyHeartCounts/Onboarding/EligibilityScreening.swift`: decide which variant a participant enrolls in. **Region-keyed today:** it uses `enabledRegions` and `comingSoonRegions`, and `imperial` loads with `backendRegion: .unitedStates`.
- `MyHeartCounts/Modules/ConsentManager.swift` (`defaultLanguageFallbackLocale`) and `MyHeartCounts/Account/Demographics/`: add the variant.
- `MyHeartCounts/Modules/FirebaseFunctions.swift`: change this only if the functions region changes.
- App Store Connect: make the app available in every country the variant enrolls from.
