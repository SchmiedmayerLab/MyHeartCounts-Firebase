# This source file is part of the My Heart Counts Firebase open-source project
#
# SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
# SPDX-License-Identifier: MIT

terraform {
  backend "gcs" {
    bucket = "TODO"
    prefix = "imperial-production"
  }
}

module "variant" {
  source          = "../../modules/variant"
  project_id      = "mhc-imperial-production"
  org_id          = "TODO"
  billing_account = "TODO"
  region          = "europe-west2"
}

output "ios_google_service_info_plist" {
  value = module.variant.ios_google_service_info_plist
}

output "data_collection_bucket" {
  value = module.variant.data_collection_bucket
}

output "workload_identity_provider" {
  value = module.variant.workload_identity_provider
}
