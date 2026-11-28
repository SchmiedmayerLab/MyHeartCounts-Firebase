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
    "identitytoolkit.googleapis.com",
    "pubsub.googleapis.com",
    "run.googleapis.com",
    "secretmanager.googleapis.com",
    "storage.googleapis.com",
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
