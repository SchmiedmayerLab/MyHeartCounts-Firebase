// This source file is part of the My Heart Counts Firebase open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
// SPDX-License-Identifier: MIT

import { type Firestore } from "firebase-admin/firestore";
import {
  fhirObservationConverter,
  fhirQuestionnaireConverter,
  fhirQuestionnaireResponseConverter,
  userConverter,
} from "../../models/index.js";
import { DatabaseConverter } from "./databaseConverter.js";

export class CollectionsService {
  // Properties

  readonly firestore: Firestore;

  // Constructor

  constructor(firestore: Firestore) {
    this.firestore = firestore;
  }

  // Methods

  get questionnaires() {
    return this.firestore
      .collection("questionnaires")
      .withConverter(new DatabaseConverter(fhirQuestionnaireConverter.value));
  }

  get users() {
    return this.firestore
      .collection("users")
      .withConverter(new DatabaseConverter(userConverter.value));
  }

  userDocumentSnapshots(userId: string) {
    // Server-only snapshot history (see firestore.rules).
    return this.firestore
      .collection("users")
      .doc(userId)
      .collection("documentSnapshots");
  }

  userQuestionnaireResponses(userId: string) {
    return this.firestore
      .collection("users")
      .doc(userId)
      .collection("questionnaireResponses")
      .withConverter(
        new DatabaseConverter(fhirQuestionnaireResponseConverter.value),
      );
  }

  userHealthObservations(userId: string, collectionName: string) {
    return this.firestore
      .collection("users")
      .doc(userId)
      .collection(collectionName)
      .withConverter(new DatabaseConverter(fhirObservationConverter.value));
  }

  // The same collection as `userHealthObservations`, without decoding: for reading documents written by any app version
  // as they are stored, e.g. with their original UTC offsets.
  userHealthObservationDocuments(userId: string, collectionName: string) {
    return this.firestore
      .collection("users")
      .doc(userId)
      .collection(collectionName);
  }

  // A monthly stats document; `month` is its `YYYY-MM` id.
  userStatsMonth(userId: string, metric: string, month: string) {
    return this.firestore
      .collection("users")
      .doc(userId)
      .collection("stats")
      .doc(metric)
      .collection("months")
      .doc(month);
  }

  pendingHealthSampleDeletions(userId: string) {
    return this.firestore
      .collection("users")
      .doc(userId)
      .collection("pendingHealthSampleDeletions");
  }

  get allPendingHealthSampleDeletions() {
    return this.firestore.collectionGroup("pendingHealthSampleDeletions");
  }
}
