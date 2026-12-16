# This source file is part of the My Heart Counts Firebase open-source project
#
# SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
# SPDX-License-Identifier: MIT

terraform {
  required_providers {
    # The Firebase resources exist only in google-beta.
    google = {
      source  = "hashicorp/google-beta"
      version = "~> 8.0"
    }
  }
}

provider "google" {
  user_project_override = true
}

# Bills quota to the caller's ADC project while the new project cannot yet.
provider "google" {
  alias                 = "no_user_project_override"
  user_project_override = false
}

locals {
  apis = [
    "artifactregistry.googleapis.com",
    "cloudbuild.googleapis.com",
    "cloudfunctions.googleapis.com",
    "cloudscheduler.googleapis.com",
    "compute.googleapis.com",
    "eventarc.googleapis.com",
    "fcm.googleapis.com",
    "fcmregistrations.googleapis.com",
    "firebaseinstallations.googleapis.com",
    "firebaserules.googleapis.com",
    "firebasestorage.googleapis.com",
    "firestore.googleapis.com",
    "iam.googleapis.com",
    "iamcredentials.googleapis.com",
    "identitytoolkit.googleapis.com",
    "pubsub.googleapis.com",
    "run.googleapis.com",
    "secretmanager.googleapis.com",
    "storage.googleapis.com",
    "sts.googleapis.com",
  ]

  # SchmiedmayerLab and its MyHeartCounts-Firebase and MyHeartCounts-StudyDefinitions repos, by id so renames and look-alikes don't match.
  github_owner_id       = "286150337"
  github_repository_ids = ["945130969", "1057363915"]

  # Runtime account ids are hardcoded in functions/src/functions/helpers.ts.
  service_account_roles = {
    cloudfunctionsserviceaccount = [
      "roles/datastore.user",
      "roles/eventarc.eventReceiver",
      "roles/firebaseauth.admin",
      "roles/firebasecloudmessaging.admin",
      "roles/run.invoker",
      "roles/secretmanager.secretAccessor",
      "roles/storage.objectAdmin",
    ]
    limited-cloudfunction-sa = [
      "roles/datastore.user",
      "roles/firebaseauth.admin",
    ]
    firebase-deployer = [
      "roles/cloudfunctions.admin",
      "roles/cloudscheduler.admin",
      "roles/firebase.admin",
      "roles/run.admin",
      "roles/secretmanager.admin",
      "roles/storage.objectAdmin",
    ]
  }

  # Names from functions/src/env.ts; values are set outside OpenTofu so they never enter state.
  secrets = [
    "FEEDBACK_COORDINATOR_EMAIL",
    "FEEDBACK_SENDER_EMAIL",
    "LLM_API_BASE_URL",
    "LLM_API_KEY",
    "SMTP_HOST",
    "SMTP_PASSWORD",
    "SMTP_PORT",
    "SMTP_USERNAME",
  ]
}

resource "google_project" "this" {
  provider        = google.no_user_project_override
  project_id      = var.project_id
  name            = var.project_id
  org_id          = var.org_id
  folder_id       = var.folder_id
  billing_account = var.billing_account
  deletion_policy = "PREVENT"
  labels = {
    firebase = "enabled"
  }

  lifecycle {
    precondition {
      condition     = (var.org_id == null) != (var.folder_id == null)
      error_message = "Set exactly one of org_id and folder_id."
    }
  }
}

resource "google_project_service" "base" {
  provider = google.no_user_project_override
  for_each = toset([
    "cloudbilling.googleapis.com",
    "cloudresourcemanager.googleapis.com",
    "firebase.googleapis.com",
    "serviceusage.googleapis.com",
  ])
  project            = google_project.this.project_id
  service            = each.key
  disable_on_destroy = false
}

resource "google_firebase_project" "this" {
  project    = google_project.this.project_id
  depends_on = [google_project_service.base]
}

resource "google_project_service" "apis" {
  for_each           = toset(local.apis)
  project            = google_firebase_project.this.project
  service            = each.key
  disable_on_destroy = false
}

resource "google_firestore_database" "default" {
  project                 = google_firebase_project.this.project
  name                    = "(default)"
  location_id             = var.region
  type                    = "FIRESTORE_NATIVE"
  delete_protection_state = "DELETE_PROTECTION_ENABLED"
  depends_on              = [google_project_service.apis]
}

resource "google_firebase_storage_default_bucket" "this" {
  project    = google_firebase_project.this.project
  location   = var.region
  depends_on = [google_project_service.apis]
}

# The iOS app uploads HealthKit and SensorKit data here when its config names it under DATA_COLLECTION_BUCKET.
resource "google_storage_bucket" "data_collection" {
  project                     = google_firebase_project.this.project
  name                        = "${google_project.this.project_id}-datacollection"
  location                    = var.region
  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"
  depends_on                  = [google_project_service.apis]
}

resource "google_firebase_storage_bucket" "data_collection" {
  project   = google_firebase_project.this.project
  bucket_id = google_storage_bucket.data_collection.name
}

resource "google_identity_platform_config" "this" {
  project = google_firebase_project.this.project

  sign_in {
    email {
      enabled           = true
      password_required = true
    }
  }

  # firebase deploy registers the beforeUserCreated and beforeUserSignedIn triggers.
  lifecycle {
    ignore_changes = [blocking_functions]
  }

  depends_on = [google_project_service.apis]
}

resource "google_firebase_apple_app" "this" {
  project      = google_firebase_project.this.project
  display_name = "My Heart Counts"
  bundle_id    = "edu.stanford.MyHeartCounts"
}

data "google_firebase_apple_app_config" "this" {
  project    = google_firebase_project.this.project
  app_id     = google_firebase_apple_app.this.app_id
  depends_on = [google_firebase_storage_default_bucket.this]
}

resource "google_service_account" "this" {
  for_each   = local.service_account_roles
  project    = google_project.this.project_id
  account_id = each.key
  depends_on = [google_project_service.apis]
}

resource "google_project_iam_member" "service_accounts" {
  for_each = merge([
    for account, roles in local.service_account_roles : {
      for role in roles : "${account} ${role}" => { account = account, role = role }
    }
  ]...)
  project = google_project.this.project_id
  role    = each.value.role
  member  = google_service_account.this[each.value.account].member
}

resource "google_service_account_iam_member" "deployer_act_as" {
  for_each           = toset(["cloudfunctionsserviceaccount", "limited-cloudfunction-sa"])
  service_account_id = google_service_account.this[each.key].name
  role               = "roles/iam.serviceAccountUser"
  member             = google_service_account.this["firebase-deployer"].member
}

# CI impersonates firebase-deployer with GitHub's OIDC token instead of a key.
resource "google_iam_workload_identity_pool" "github" {
  project                   = google_project.this.project_id
  workload_identity_pool_id = "github"
  depends_on                = [google_project_service.apis]
}

resource "google_iam_workload_identity_pool_provider" "github" {
  project                            = google_project.this.project_id
  workload_identity_pool_id          = google_iam_workload_identity_pool.github.workload_identity_pool_id
  workload_identity_pool_provider_id = "github"
  attribute_mapping = {
    "google.subject"          = "assertion.sub"
    "attribute.repository_id" = "assertion.repository_id"
  }
  attribute_condition = "assertion.repository_owner_id == '${local.github_owner_id}' && assertion.repository_id in ${jsonencode(local.github_repository_ids)} && assertion.environment == 'production'"
  oidc {
    issuer_uri = "https://token.actions.githubusercontent.com"
  }
}

resource "google_service_account_iam_member" "deployer_github" {
  for_each           = toset(local.github_repository_ids)
  service_account_id = google_service_account.this["firebase-deployer"].name
  role               = "roles/iam.workloadIdentityUser"
  member             = "principalSet://iam.googleapis.com/${google_iam_workload_identity_pool.github.name}/attribute.repository_id/${each.key}"
}

# Functions builds run as the default compute account, which orgs without automatic Editor grants leave unprivileged.
resource "google_project_iam_member" "functions_build" {
  project    = google_project.this.project_id
  role       = "roles/cloudbuild.builds.builder"
  member     = "serviceAccount:${google_project.this.number}-compute@developer.gserviceaccount.com"
  depends_on = [google_project_service.apis]
}

resource "google_secret_manager_secret" "this" {
  for_each  = toset(local.secrets)
  project   = google_project.this.project_id
  secret_id = each.key

  replication {
    user_managed {
      replicas {
        location = var.region
      }
    }
  }

  depends_on = [google_project_service.apis]
}
