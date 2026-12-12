// This source file is part of the My Heart Counts Firebase open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
// SPDX-License-Identifier: MIT

import { type Transaction } from "firebase-admin/firestore";
import { type DateTime } from "luxon";
import { type CollectionsService } from "../database/collections.js";

// The stats metrics the server writes entries for (see the data spec's Metrics table in the iOS repository).
export enum StatsMetric {
  bloodPressure = "blood-pressure",
  bloodGlucose = "blood-glucose",
  weight = "weight",
  height = "height",
  bmi = "bmi",
  // LDL cholesterol, in mg/dL.
  ldlCholesterol = "ldl-cholesterol",
  // HbA1c, in NGSP percentage points (`6.5` for 6.5 %).
  hbA1c = "hba1c",
}

// The sources under which the server stores entries in the stats documents.
export enum StatsSource {
  // Values extracted from a questionnaire response that still exists.
  questionnaire = "questionnaire",
  // LDL cholesterol and HbA1c values that app versions up to 4.0.x wrote into `HealthObservations_*` documents themselves.
  legacyObservation = "legacy-observation",
}

export type StatsEntry = Record<string, string | number | boolean>;

export interface StatsEntryWrite {
  metric: StatsMetric;
  month: string;
  entry: StatsEntry;
}

// An individual reading taken at `date`, in the shape the app reads.
//
// The stats documents are organized by the participant's local calendar months, so `date` should carry the offset the
// participant was in; the entry keeps it.
export const statsEntryWrite = (
  metric: StatsMetric,
  date: DateTime,
  entry: StatsEntry,
): StatsEntryWrite => ({
  metric,
  month: date.toFormat("yyyy-MM"),
  entry: { date: date.toFormat("yyyy-MM-dd'T'HH:mm:ssZZ"), ...entry },
});

// Compares entries regardless of their keys' order, which Firestore doesn't preserve.
export const canonicalJSON = (entry: StatsEntry): string =>
  JSON.stringify(
    Object.keys(entry)
      .sort((lhs, rhs) => lhs.localeCompare(rhs))
      .map((key) => [key, entry[key]]),
  );

// Adds and removes entries of one source, inside a transaction that has not written anything yet.
//
// Entries are identified by their content: an entry is stored at most once, and an entry that is both removed and
// added (e.g., a response rewritten with the same answers) stays where it is. Every other source's entries are kept as
// the transaction read them.
export const applyStatsEntryChanges = async (
  collections: CollectionsService,
  transaction: Transaction,
  userId: string,
  source: StatsSource,
  changes: { add: StatsEntryWrite[]; remove: StatsEntryWrite[] },
): Promise<void> => {
  const months = new Map<
    string,
    {
      metric: StatsMetric;
      month: string;
      add: StatsEntry[];
      remove: StatsEntry[];
    }
  >();
  const monthOf = (write: StatsEntryWrite) => {
    const key = `${write.metric}/${write.month}`;
    const existing = months.get(key);
    if (existing !== undefined) return existing;
    const created = {
      metric: write.metric,
      month: write.month,
      add: [] as StatsEntry[],
      remove: [] as StatsEntry[],
    };
    months.set(key, created);
    return created;
  };
  for (const write of changes.add) monthOf(write).add.push(write.entry);
  for (const write of changes.remove) monthOf(write).remove.push(write.entry);

  const documents = Array.from(months.values()).map((month) => ({
    ...month,
    ref: collections.userStatsMonth(userId, month.metric, month.month),
  }));
  // A transaction reads everything before it writes anything.
  const snapshots = await Promise.all(
    documents.map((document) => transaction.get(document.ref)),
  );
  documents.forEach((document, index) => {
    const snapshot = snapshots[index];
    const data =
      snapshot.exists ?
        (snapshot.data() as Record<string, unknown>)
      : undefined;
    const samples =
      (data?.samples as Record<string, unknown> | undefined) ?? {};
    const sourceKey: string = source;
    const stored = samples[sourceKey];
    const before = Array.isArray(stored) ? (stored as StatsEntry[]) : [];
    const added = new Set(document.add.map(canonicalJSON));
    const removed = new Set(
      document.remove.map(canonicalJSON).filter((key) => !added.has(key)),
    );
    const entries = before.filter(
      (entry) => !removed.has(canonicalJSON(entry)),
    );
    for (const entry of document.add) {
      if (
        !entries.some(
          (existing) => canonicalJSON(existing) === canonicalJSON(entry),
        )
      ) {
        entries.push(entry);
      }
    }
    if (
      entries.length === before.length &&
      entries.every(
        (entry, i) => canonicalJSON(entry) === canonicalJSON(before[i]),
      )
    ) {
      return;
    }
    const updatedSamples: Record<string, unknown> = Object.fromEntries(
      Object.entries(samples).filter(([key]) => key !== sourceKey),
    );
    if (entries.length > 0) {
      updatedSamples[sourceKey] = entries;
    }
    transaction.set(document.ref, {
      ...(data ?? {}),
      version: 0,
      metric: document.metric,
      samples: updatedSamples,
    });
  });
};

// Converters into a metric's stored unit, keyed by the UCUM code (or the unit string) of the given unit.
export type UnitConverters = Record<string, (value: number) => number>;

// LDL cholesterol: 1 mmol/L corresponds to 38.67 mg/dL (cholesterol's molar mass is 386.65 g/mol).
export const ldlMgPerDlPerMmolPerL = 38.67;

export const ldlMilligramsPerDeciliter: UnitConverters = {
  "mg/dL": (value) => value,
  "mmol/L": (value) => value * ldlMgPerDlPerMmolPerL,
};

// Inverse of the IFCC-NGSP master equation; the scales differ by an offset, not a factor.
export const hbA1cPercentFromMmolPerMol = (mmolPerMol: number): number =>
  mmolPerMol / 10.929 + 2.15;

export const hbA1cPercent: UnitConverters = {
  "%": (value) => value,
  "mmol/mol": hbA1cPercentFromMmolPerMol,
};
