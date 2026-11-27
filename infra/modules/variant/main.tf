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
