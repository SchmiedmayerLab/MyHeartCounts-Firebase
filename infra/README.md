<!--

This source file is part of the My Heart Counts Firebase open-source project

SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)

SPDX-License-Identifier: MIT

-->

# Infrastructure

OpenTofu config for the Firebase projects of the study variants we administer. `stanford` is not managed here.

[`modules/variant`](modules/variant/main.tf) creates one project: billing, APIs, Firebase, Firestore `(default)`, the default Storage bucket, the data collection bucket linked to Firebase, Identity Platform with email/password sign-in, the iOS app, the service accounts with their roles, the Workload Identity pool CI deploys through, and empty Secret Manager secrets. Each folder in `envs/` is one project with its own state.

Functions, rules and indexes stay with `firebase deploy`. Do not add them here.

## One-Time Setup

You need Project Creator on the org or folder and Billing Account User on the billing account. Create an admin project that holds the state bucket and serves as the quota project for your credentials:

```sh
gcloud auth application-default login
gcloud projects create <admin-project> --organization <org-id>
gcloud billing projects link <admin-project> --billing-account <billing-account>
gcloud services enable cloudresourcemanager.googleapis.com cloudbilling.googleapis.com serviceusage.googleapis.com --project <admin-project>
gcloud auth application-default set-quota-project <admin-project>
gcloud storage buckets create gs://<state-bucket> --project <admin-project> --location europe-west2 --uniform-bucket-level-access
gcloud storage buckets update gs://<state-bucket> --versioning
```

Then replace the `TODO`s in `envs/*/main.tf`. Use `folder_id` instead of `org_id` if the projects go into a folder.

## Apply

```sh
cd infra/envs/imperial-staging
tofu init
tofu apply
```

If the first apply fails on the `-compute@developer.gserviceaccount.com` member, that account is still being created. Run `tofu apply` again.

To add a variant, copy an `envs/` folder and change the state `prefix`, `project_id` and `region`.

## After Apply

1. Set each secret listed in [`env.ts`](../functions/src/env.ts): `firebase functions:secrets:set <NAME> --project <project-id>`.
2. Upload the APNs auth key: Firebase console, Project settings, Cloud Messaging.
3. Map the data collection bucket (`tofu output -raw data_collection_bucket`) as described in steps 2 and 3 of [Data Collection Bucket](../README.md#data-collection-bucket). OpenTofu already linked it to Firebase.
4. Deploy once as a project owner: `firebase deploy --project <project-id>`. The CLI grants the service agent roles that v2 triggers need and registers the blocking functions. The CI deployer cannot grant roles.
5. In the GitHub `production` environment of MyHeartCounts-Firebase and MyHeartCounts-StudyDefinitions, set the variables `GCP_WORKLOAD_IDENTITY_PROVIDER_PRODUCTION_<VARIANT>` to `tofu output -raw workload_identity_provider` and `GCP_SERVICE_ACCOUNT_PRODUCTION_<VARIANT>` to `firebase-deployer@<project-id>.iam.gserviceaccount.com`.
   CI impersonates the deployer with GitHub's OIDC token, so there is no key to create.
   If the org restricts `iam.workloadIdentityPoolProviders`, it must allow `https://token.actions.githubusercontent.com`.
6. Get the iOS config entry for `GoogleService-Info.plist`: `tofu output -raw ios_google_service_info_plist`. Add `DATA_COLLECTION_BUCKET` with the bucket name to it, or uploads go to the default bucket.
