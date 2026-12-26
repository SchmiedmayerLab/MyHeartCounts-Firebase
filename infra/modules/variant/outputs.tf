# This source file is part of the My Heart Counts Firebase open-source project
#
# SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
# SPDX-License-Identifier: MIT

output "ios_google_service_info_plist" {
  value = base64decode(data.google_firebase_apple_app_config.this.config_file_contents)
}

output "data_collection_bucket" {
  value = google_storage_bucket.data_collection.name
}

output "workload_identity_provider" {
  value = google_iam_workload_identity_pool_provider.github.name
}
