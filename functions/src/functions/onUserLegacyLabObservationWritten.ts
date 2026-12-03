// This source file is part of the My Heart Counts Firebase open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
// SPDX-License-Identifier: MIT

import { logger } from "firebase-functions";
import {
  type DocumentSnapshot,
  onDocumentWritten,
} from "firebase-functions/v2/firestore";
import { getServiceFactory } from "../services/factory/getServiceFactory.js";
import {
  type LegacyLabObservationCollection,
  legacyLabObservationCollections,
} from "../services/stats/legacyObservationStatsService.js";
import { privilegedServiceAccount } from "./helpers.js";

// Bridges app versions up to 4.0.x, which write LDL cholesterol and HbA1c values into `HealthObservations_*` documents
// themselves, to the stats documents that newer app versions read these values from.
//
// Remove these functions once no supported app version writes these collections any more.
const onLegacyLabObservationWritten = (
  collection: LegacyLabObservationCollection,
) =>
  onDocumentWritten(
    {
      document: `users/{userId}/${collection.name}/{observationId}`,
      serviceAccount: privilegedServiceAccount,
    },
    async (event) => {
      const after = event.data?.after;
      // A deletion keeps the stats entry (see `LegacyObservationStatsService`).
      if (after?.exists !== true) return;
      const eventSnapshots = [event.data?.before, after]
        .filter(
          (snapshot): snapshot is DocumentSnapshot => snapshot?.exists === true,
        )
        .map((snapshot) => snapshot.data() as Record<string, unknown>);
      try {
        await getServiceFactory()
          .legacyObservationStats()
          .reconcile(
            event.params.userId,
            collection,
            event.params.observationId,
            eventSnapshots,
          );
      } catch (error) {
        logger.error(
          `onLegacyLabObservationWritten(${event.params.userId}, ${collection.name}/${event.params.observationId}): ${String(error)}`,
        );
        throw error;
      }
    },
  );

const [ldlCollection, hbA1cCollection] = legacyLabObservationCollections;

export const onUserLegacyLdlObservationWritten =
  onLegacyLabObservationWritten(ldlCollection);

export const onUserLegacyHbA1cObservationWritten =
  onLegacyLabObservationWritten(hbA1cCollection);
