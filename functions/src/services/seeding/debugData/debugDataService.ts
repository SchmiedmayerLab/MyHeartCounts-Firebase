// This source file is part of the My Heart Counts Firebase open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
// SPDX-License-Identifier: MIT

import { type Auth } from "firebase-admin/auth";
import { type Storage } from "firebase-admin/storage";
import { logger } from "firebase-functions";
import {
  type CustomSeedingOptions,
  type UserSeedingOptions,
} from "../../../models/index.js";
import { type DatabaseService } from "../../database/databaseService.js";
import { SeedingService } from "../seedingService.js";

export class DebugDataService extends SeedingService {
  // Properties

  private readonly auth: Auth;
  private readonly storage: Storage;
  private readonly databaseService: DatabaseService;

  // Constructor

  constructor(auth: Auth, databaseService: DatabaseService, storage: Storage) {
    super({ useIndicesAsKeys: true });
    this.auth = auth;
    this.databaseService = databaseService;
    this.storage = storage;
  }

  // Methods

  async seedCustom(input: CustomSeedingOptions): Promise<string[]> {
    const userIds: string[] = [];
    for (const user of input.users) {
      try {
        userIds.push(await this.createUser(user));
      } catch (error) {
        logger.error(error);
      }
    }
    await this.databaseService.runTransaction((collections, transaction) => {
      for (const collectionName in input.firestore) {
        this.setCollection(
          collections.firestore.collection(collectionName),
          input.firestore[collectionName],
          transaction,
        );
      }
    });
    return userIds;
  }

  // Helpers

  private async createUser(user: UserSeedingOptions): Promise<string> {
    const authUser = await this.auth.createUser(user.auth);

    // Filter out undefined values from user.user to avoid Firestore errors
    const cleanUserData: Record<string, unknown> =
      user.user ?
        (JSON.parse(JSON.stringify(user.user)) as Record<string, unknown>)
      : {};

    // Create a clean user object with no undefined values
    await this.databaseService.runTransaction((collections, transaction) => {
      transaction.set(
        collections.users.doc(authUser.uid),
        cleanUserData,
        { merge: true }, // Use merge to prevent replacing existing fields
      );

      for (const collectionName in user.collections ?? {}) {
        this.setCollection(
          collections.firestore.collection(collectionName),
          user.collections?.[collectionName] ?? [],
          transaction,
        );
      }
    });
    return authUser.uid;
  }
}
