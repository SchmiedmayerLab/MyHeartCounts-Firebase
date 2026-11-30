<!--

This source file is part of the My Heart Counts Firebase open-source project

SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)

SPDX-License-Identifier: MIT

-->

# Infrastructure

OpenTofu config for the Firebase projects of the study variants we administer. `stanford` is not managed here.

[`modules/variant`](modules/variant/main.tf) creates one project: billing, APIs, Firebase, Firestore `(default)`, the default Storage bucket, Identity Platform with email/password sign-in, the iOS app, the service accounts with their roles, and empty Secret Manager secrets. Each folder in `envs/` is one project with its own state.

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
