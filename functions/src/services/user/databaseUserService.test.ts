// This source file is part of the My Heart Counts Firebase open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
// SPDX-License-Identifier: MIT

/* eslint-disable @typescript-eslint/no-unused-expressions */

import { expect } from "chai";
import admin from "firebase-admin";
import { describe } from "mocha";
import { type UserAuth } from "../../models/index.js";
import { type MockFirestore } from "../../tests/mocks/firestore.js";
import { cleanupMocks, setupMockFirebase } from "../../tests/setup.js";
import { CollectionsService } from "../database/collections.js";
import { getServiceFactory } from "../factory/getServiceFactory.js";
import { type UserService } from "./userService.js";

describe("DatabaseUserService", () => {
  let _mockFirestore: MockFirestore;
  let userService: UserService;
  let collectionsService: CollectionsService;

  beforeEach(() => {
    _mockFirestore = setupMockFirebase().firestore;
    collectionsService = new CollectionsService(admin.firestore());
    userService = getServiceFactory().user();
  });

  afterEach(() => {
    cleanupMocks();
  });

  describe("auth methods", () => {
    it("gets and updates auth data", async () => {
      const userId = "mockAuthUser";

      // First create a user document to work with
      await userService.enrollUserDirectly(userId, {
        isSingleSignOn: false,
      });

      // Test getAuth
      const auth = await userService.getAuth(userId);
      expect(auth).to.exist;

      // Test updateAuth
      const newAuth: UserAuth = {
        displayName: "Test User",
        phoneNumber: "+1234567890",
      };

      await userService.updateAuth(userId, newAuth);
    });
  });

  describe("enrollUserDirectly", () => {
    it("enrolls a patient directly", async () => {
      const userId = "mockPatientUserId";

      await userService.enrollUserDirectly(userId, {
        isSingleSignOn: false,
      });

      const userSnapshot = await collectionsService.users.doc(userId).get();
      expect(userSnapshot.exists).to.be.true;
      const userData = userSnapshot.data();
      expect(userData).to.exist;
      expect(userData?.dateOfEnrollment).to.exist;
      expect(userData?.extendedActivityNudgesOptIn).to.equal(true);
      expect(userData?.claims).to.deep.equal({
        disabled: false,
      });
    });
  });
});
