// This source file is part of the My Heart Counts Firebase open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
// SPDX-License-Identifier: MIT

import { Timestamp } from "firebase-admin/firestore";
import { logger } from "firebase-functions";
import { DateTime } from "luxon";
import {
  mhcSampleTypeCollection,
  MhcSampleTypeCode,
} from "../../models/index.js";
import { type DatabaseService } from "../database/databaseService.js";
import {
  applyStatsEntryChanges,
  hbA1cPercent,
  ldlMilligramsPerDeciliter,
  StatsMetric,
  StatsSource,
  statsEntryWrite,
  type StatsEntryWrite,
  type UnitConverters,
} from "./statsEntries.js";

// A `HealthObservations_*` collection that app versions up to 4.0.x write LDL cholesterol or HbA1c values into themselves.
export interface LegacyLabObservationCollection {
  name: string;
  metric: StatsMetric;
  unit: string;
  converters: UnitConverters;
}

export const legacyLabObservationCollections: LegacyLabObservationCollection[] =
  [
    {
      name: mhcSampleTypeCollection(MhcSampleTypeCode.bloodLipidMeasurement),
      metric: StatsMetric.ldlCholesterol,
      unit: "mg/dL",
      converters: ldlMilligramsPerDeciliter,
    },
    {
      name: mhcSampleTypeCollection(MhcSampleTypeCode.bloodGlucoseA1c),
      metric: StatsMetric.hbA1c,
      unit: "%",
      converters: hbA1cPercent,
    },
  ];

// Whether the server derived the observation from a questionnaire response. Every server version links the response;
// no app version does.
export const isDerivedFromQuestionnaireResponse = (
  data: Record<string, unknown>,
): boolean =>
  Array.isArray(data.derivedFrom) &&
  data.derivedFrom.some(
    (reference: unknown) =>
      typeof (reference as { reference?: unknown } | null)?.reference ===
        "string" &&
      (reference as { reference: string }).reference.startsWith(
        "QuestionnaireResponse/",
      ),
  );

// The stats entry an observation an app version wrote stands for, or `null` if the server derived the observation from
// a questionnaire response (the response itself is extracted instead), or if it has no readable value or date.
export const legacyObservationStatsEntry = (
  collection: LegacyLabObservationCollection,
  data: Record<string, unknown>,
): StatsEntryWrite | null => {
  if (isDerivedFromQuestionnaireResponse(data)) return null;
  const quantity = data.valueQuantity as Record<string, unknown> | undefined;
  const value = quantity?.value;
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  // The app writes the UCUM code; 4.0.x put LDL's LOINC code into `code`, and the unit into `unit`.
  const unit = [quantity?.code, quantity?.unit].find(
    (candidate): candidate is string =>
      typeof candidate === "string" && candidate in collection.converters,
  );
  if (unit === undefined) return null;
  const converted = collection.converters[unit](value);
  const date = effectiveDate(data);
  if (!Number.isFinite(converted) || date === null) return null;
  return statsEntryWrite(collection.metric, date, {
    unit: collection.unit,
    value: converted,
  });
};

// When the value was measured, keeping the UTC offset the app wrote it with.
const effectiveDate = (data: Record<string, unknown>): DateTime | null => {
  const parse = (value: unknown): DateTime | null => {
    if (typeof value === "string") {
      return DateTime.fromISO(value, { setZone: true });
    }
    if (value instanceof Timestamp) {
      return DateTime.fromJSDate(value.toDate(), { zone: "utc" });
    }
    return null;
  };
  const period = data.effectivePeriod as Record<string, unknown> | undefined;
  const date =
    parse(data.effectiveDateTime) ??
    parse(data.effectiveInstant) ??
    parse(period?.start);
  return date?.isValid === true ? date.startOf("second") : null;
};

// Mirrors the LDL cholesterol and HbA1c values that app versions up to 4.0.x write into `HealthObservations_*` documents
// themselves into the monthly stats documents, under the `legacy-observation` source.
//
// Deleting an observation leaves its stats entry in place: no app version can delete these values, so a deletion is the
// cleanup of the migrated collections, which must not remove what was migrated.
export class LegacyObservationStatsService {
  private readonly databaseService: DatabaseService;

  constructor(input: { databaseService: DatabaseService }) {
    this.databaseService = input.databaseService;
  }

  // Makes the stats entry of an observation match the observation document as it is now, if it still exists.
  //
  // `eventSnapshots` are the event's versions of the document; what they stand for is replaced, as a trigger event
  // may be outdated by the time it is handled.
  async reconcile(
    userId: string,
    collection: LegacyLabObservationCollection,
    observationId: string,
    eventSnapshots: Array<Record<string, unknown>>,
  ): Promise<"mirrored" | "skipped" | "missing"> {
    return this.databaseService.runTransaction(
      async (collections, transaction) => {
        const snapshot = await transaction.get(
          collections
            .userHealthObservationDocuments(userId, collection.name)
            .doc(observationId),
        );
        if (!snapshot.exists) return "missing";
        const current = legacyObservationStatsEntry(
          collection,
          snapshot.data() as Record<string, unknown>,
        );
        const add = current !== null ? [current] : [];
        const remove = eventSnapshots
          .map((data) => legacyObservationStatsEntry(collection, data))
          .filter((entry) => entry !== null);
        await applyStatsEntryChanges(
          collections,
          transaction,
          userId,
          StatsSource.legacyObservation,
          { add, remove },
        );
        if (current === null) {
          logger.info(
            `LegacyObservationStatsService: Observation ${collection.name}/${observationId} of user ${userId} is derived from a questionnaire response, or has no readable value`,
          );
          return "skipped";
        }
        return "mirrored";
      },
    );
  }
}
