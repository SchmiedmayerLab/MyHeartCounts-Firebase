# This source file is part of the My Heart Counts Firebase open-source project
#
# SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
# SPDX-License-Identifier: MIT

variable "project_id" {
  type = string
}

variable "org_id" {
  type    = string
  default = null
}

variable "folder_id" {
  type    = string
  default = null
}

variable "billing_account" {
  type = string
}

variable "region" {
  description = "Location of Firestore, the default bucket and secrets. Firestore's cannot be changed later."
  type        = string
}
