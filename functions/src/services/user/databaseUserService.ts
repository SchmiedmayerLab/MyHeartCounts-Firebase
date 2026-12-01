// This source file is part of the My Heart Counts Firebase open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
// SPDX-License-Identifier: MIT

import { type Auth } from "firebase-admin/auth";
import { https, logger } from "firebase-functions/v2";
import { dateConverter, User, type UserAuth } from "../../models/index.js";
import {
  type Document,
  type DatabaseService,
} from "../database/databaseService.js";
import { type EnrollUserOptions, type UserService } from "./userService.js";

export class DatabaseUserService implements UserService {
  // Properties

  private readonly auth: Auth;
  private readonly databaseService: DatabaseService;

  // Constructor

  constructor(auth: Auth, databaseService: DatabaseService) {
    this.auth = auth;
    this.databaseService = databaseService;
  }

  // Auth

  async getAuth(userId: string): Promise<UserAuth> {
    const authUser = await this.auth.getUser(userId);
    return {
      displayName: authUser.displayName,
      email: authUser.email,
      phoneNumber: authUser.phoneNumber,
      photoURL: authUser.photoURL,
    };
  }

  async updateAuth(userId: string, auth: UserAuth): Promise<void> {
    await this.auth.updateUser(userId, {
      displayName: auth.displayName ?? undefined,
      phoneNumber: auth.phoneNumber ?? undefined,
      photoURL: auth.photoURL ?? undefined,
    });
  }

  // Invitation-related methods have been removed

  async enrollUserDirectly(
    userId: string,
    options: EnrollUserOptions,
  ): Promise<Document<User>> {
    const user = await this.databaseService.runTransaction(
      async (collections, transaction) => {
        const user = await transaction.get(collections.users.doc(userId));

        if (user.exists) {
          logger.error(`User with id ${userId} already exists.`);
          throw new https.HttpsError(
            "already-exists",
            "User is already enrolled in the study.",
          );
        }

        const userRef = collections.users.doc(userId);
        const userData = new User({
          disabled: false,
          participantGroup: Math.random() < 0.5 ? 1 : 2, // This selects the participant group for a given user
          lastActiveDate: new Date(),
          lastUploadDate: new Date(),
          dateOfEnrollment: new Date(),
          extendedActivityNudgesOptIn: true,
        });
        transaction.set(userRef, userData);

        if (!options.isSingleSignOn) {
          await this.auth.setCustomUserClaims(userId, userData.claims);
        }

        return {
          id: userId,
          path: userRef.path,
          lastUpdate: new Date(),
          content: userData,
        };
      },
    );

    return user;
  }

  // Users

  async getAllPatients(): Promise<Array<Document<User>>> {
    return this.databaseService.getQuery<User>(
      (collections) => collections.users,
    );
  }

  async getUser(userId: string): Promise<Document<User> | undefined> {
    return this.databaseService.getDocument<User>((collections) =>
      collections.users.doc(userId),
    );
  }

  async markAccountForDeletion(userId: string, markedAt: Date): Promise<void> {
    await this.databaseService.runTransaction(
      async (collections, transaction) => {
        // Get raw document without converter to check toBeDeleted field
        const rawUserRef = collections.firestore
          .collection("users")
          .doc(userId);
        const userDoc = await transaction.get(rawUserRef);
        const userData = userDoc.data();

        if (
          userData &&
          typeof userData === "object" &&
          "toBeDeleted" in userData &&
          userData.toBeDeleted
        ) {
          throw new https.HttpsError(
            "already-exists",
            "Account is already marked for deletion",
          );
        }

        transaction.update(rawUserRef, {
          toBeDeleted: true,
          deletionRequest: {
            requestedAt: dateConverter.encode(markedAt),
            requestedBy: userId,
            status: "pending",
          },
        });
      },
    );
  }

  async markAccountForStudyWithdrawal(
    userId: string,
    withdrawnAt: Date,
  ): Promise<void> {
    await this.databaseService.runTransaction(
      async (collections, transaction) => {
        const rawUserRef = collections.firestore
          .collection("users")
          .doc(userId);
        const userDoc = await transaction.get(rawUserRef);
        const userData = userDoc.data();

        if (
          userData &&
          typeof userData === "object" &&
          "hasWithdrawnFromStudy" in userData &&
          userData.hasWithdrawnFromStudy
        ) {
          throw new https.HttpsError(
            "already-exists",
            "Account has already withdrawn from study",
          );
        }

        // Get existing history or initialize empty array
        const existingHistory: Array<{
          action: string;
          timestamp: unknown;
          requestedBy: string;
        }> =
          (
            userData &&
            typeof userData === "object" &&
            "studyEnrollmentHistory" in userData &&
            Array.isArray(userData.studyEnrollmentHistory)
          ) ?
            (userData.studyEnrollmentHistory as Array<{
              action: string;
              timestamp: unknown;
              requestedBy: string;
            }>)
          : [];

        // Add new withdrawal entry to history
        const newHistoryEntry = {
          action: "withdrawn",
          timestamp: dateConverter.encode(withdrawnAt),
          requestedBy: userId,
        };

        transaction.update(rawUserRef, {
          hasWithdrawnFromStudy: true,
          studyEnrollmentHistory: [...existingHistory, newHistoryEntry],
        });
      },
    );
  }

  async markAccountForStudyReenrollment(
    userId: string,
    reenrolledAt: Date,
  ): Promise<void> {
    await this.databaseService.runTransaction(
      async (collections, transaction) => {
        const rawUserRef = collections.firestore
          .collection("users")
          .doc(userId);
        const userDoc = await transaction.get(rawUserRef);
        const userData = userDoc.data();

        if (
          !userData ||
          typeof userData !== "object" ||
          !("hasWithdrawnFromStudy" in userData) ||
          !userData.hasWithdrawnFromStudy
        ) {
          throw new https.HttpsError(
            "failed-precondition",
            "Account has not withdrawn from study",
          );
        }

        // Get existing history or initialize empty array
        const existingHistory: Array<{
          action: string;
          timestamp: unknown;
          requestedBy: string;
        }> =
          (
            "studyEnrollmentHistory" in userData &&
            Array.isArray(userData.studyEnrollmentHistory)
          ) ?
            (userData.studyEnrollmentHistory as Array<{
              action: string;
              timestamp: unknown;
              requestedBy: string;
            }>)
          : [];

        // Add new re-enrollment entry to history
        const newHistoryEntry = {
          action: "re-enrolled",
          timestamp: dateConverter.encode(reenrolledAt),
          requestedBy: userId,
        };

        transaction.update(rawUserRef, {
          hasWithdrawnFromStudy: false,
          studyEnrollmentHistory: [...existingHistory, newHistoryEntry],
        });
      },
    );
  }

  async deleteUser(userId: string): Promise<void> {
    await this.databaseService.bulkWrite(async (collections, writer) => {
      await collections.firestore.recursiveDelete(
        collections.users.doc(userId),
        writer,
      );
      await this.auth.deleteUser(userId);
    });
  }
}
