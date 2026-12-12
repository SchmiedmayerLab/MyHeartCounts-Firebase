// This source file is part of the My Heart Counts Firebase open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
// SPDX-License-Identifier: MIT

import { type CollectionReference } from "firebase-admin/firestore";

export interface SeedingOptions {
  useIndicesAsKeys: boolean;
}

export class SeedingService {
  private useIndicesAsKeys: boolean;

  constructor(options: SeedingOptions) {
    this.useIndicesAsKeys = options.useIndicesAsKeys;
  }

  protected setCollection<T>(
    collection: CollectionReference<T>,
    data: T[] | Record<string, T>,
    transaction: FirebaseFirestore.Transaction,
  ) {
    // Helper function to clean data objects
    const cleanObject = <T>(obj: T): T => {
      // Parse and stringify to remove undefined values
      return JSON.parse(JSON.stringify(obj)) as T;
    };

    if (Array.isArray(data)) {
      for (let index = 0; index < data.length; index++) {
        const document =
          this.useIndicesAsKeys ?
            collection.doc(String(index))
          : collection.doc();

        // Clean the data object to remove undefined values
        const cleanData = cleanObject(data[index]);
        transaction.set(document, cleanData, { merge: true });
      }
    } else {
      for (const key of Object.keys(data)) {
        // Clean the data object to remove undefined values
        const cleanData = cleanObject(data[key]);
        transaction.set(collection.doc(key), cleanData, { merge: true });
      }
    }
  }
}
