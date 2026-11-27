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
