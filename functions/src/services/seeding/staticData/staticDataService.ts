// This source file is part of the My Heart Counts Firebase open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
// SPDX-License-Identifier: MIT

import { type DatabaseService } from "../../database/databaseService.js";
import { SeedingService } from "../seedingService.js";

export class StaticDataService extends SeedingService {
  // Properties

  private databaseService: DatabaseService;

  // Constructor

  constructor(databaseService: DatabaseService) {
    super({ useIndicesAsKeys: true });
    this.databaseService = databaseService;
  }

  // Methods
}
