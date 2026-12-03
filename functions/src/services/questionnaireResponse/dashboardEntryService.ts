// This source file is part of the My Heart Counts Firebase open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
// SPDX-License-Identifier: MIT

import { createHash } from "crypto";
import { type Transaction } from "firebase-admin/firestore";
import { logger } from "firebase-functions";
import { DateTime } from "luxon";
import {
  CodingSystem,
  type FHIRCoding,
  type FHIRQuestionnaireResponse,
  mhcSampleTypeCollection,
  MhcSampleTypeCode,
} from "../../models/index.js";
import { type CollectionsService } from "../database/collections.js";
import {
  type DatabaseService,
  type Document,
} from "../database/databaseService.js";
import {
  getHbA1cObservationConfig,
  getLdlObservationConfig,
  questionnaireObservation,
  type QuestionnaireObservationConfig,
} from "./fhirObservationConverter.js";
import { hbA1cPercentFromMmolPerMol } from "./heartRiskHbA1cParsingService.js";
import { ldlMgPerDlPerMmolPerL } from "./heartRiskLdlParsingService.js";
import { QuestionnaireResponseService } from "./questionnaireResponseService.js";

// The questionnaires the iOS app generates for data entry on the Heart Health Dashboard (`DashboardEntryQuestionnaire`).
// Their URLs, linkIds, answer codes, and unit codes are a contract with the app.
export enum DashboardEntryQuestionnaire {
  bloodPressure = "bloodPressure",
  bloodGlucose = "bloodGlucose",
  bodyMassIndex = "bodyMassIndex",
  bloodLipids = "bloodLipids",
}

export const dashboardEntryQuestionnaireUrl = (
  questionnaire: DashboardEntryQuestionnaire,
): string =>
  `https://myheartcounts.stanford.edu/fhir/survey/dashboardEntry/${questionnaire}`;

// The source under which the extracted values are stored in the stats documents.
export const dashboardEntryStatsSourceId = "questionnaire";

// The `QuestionnaireResponse.status` the app sets when the participant deletes an entry.
const enteredInErrorStatus = "entered-in-error";

type StatsEntry = Record<string, string | number | boolean>;

interface StatsEntryWrite {
  metric: string;
  month: string;
  entry: StatsEntry;
}

interface ObservationWrite {
  collection: string;
  observationId: string;
  questionnaireResponseId: string;
  config: QuestionnaireObservationConfig;
  value: number;
  date: Date;
  extraCodings: FHIRCoding[];
}

interface Extraction {
  stats: StatsEntryWrite[];
  observations: ObservationWrite[];
}

const identity = (value: number) => value;

// Converters into the stored unit, by the UCUM code of the entered unit.
const millimetersOfMercury = { "mm[Hg]": identity };
const glucoseMilligramsPerDeciliter = {
  "mg/dL": identity,
  // glucose's molar mass is 180.15588 g/mol (HealthKit's HKUnitMolarMassBloodGlucose)
  "mmol/L": (value: number) => value * 18.015588,
};
const hbA1cPercent = { "%": identity, "mmol/mol": hbA1cPercentFromMmolPerMol };
const kilograms = {
  kg: identity,
  "[lb_av]": (value: number) => value * 0.45359237,
};
const centimeters = {
  cm: identity,
  m: (value: number) => value * 100,
  "[ft_i]": (value: number) => value * 30.48,
  "[in_i]": (value: number) => value * 2.54,
};
const bodyMassIndex = { count: identity, "kg/m2": identity };
const ldlMilligramsPerDeciliter = {
  "mg/dL": identity,
  "mmol/L": (value: number) => value * ldlMgPerDlPerMmolPerL,
};

// Extracts the values participants enter on the Heart Health Dashboard, from the questionnaires the iOS app generates for
// it, into what the dashboard reads on iOS and Android alike:
// - blood pressure, blood glucose readings, weight, height, and BMI into the monthly stats documents, under the
//   `questionnaire` source; the app's HealthKit stats skip the samples it saves for these entries;
// - LDL cholesterol and HbA1c into their `HealthObservations_*` collections.
// Handling a response again changes nothing, and deleting a response, or marking it `entered-in-error` (as the app does when
// the participant deletes the entry), removes what was extracted from it.
export class DashboardEntryQuestionnaireResponseService extends QuestionnaireResponseService {
  private readonly databaseService: DatabaseService;

  constructor(input: { databaseService: DatabaseService }) {
    super();
    this.databaseService = input.databaseService;
  }

  async handle(
    userId: string,
    response: Document<FHIRQuestionnaireResponse>,
    options: {
      isNew: boolean;
      previous?: Document<FHIRQuestionnaireResponse>;
    },
  ): Promise<boolean> {
    if (!this.targetsDashboardEntryQuestionnaire(response.content)) {
      return false;
    }
    // A response that was rewritten with different answers no longer stands for what was extracted from the old ones.
    await this.reconcile(
      userId,
      response.id,
      [response, options.previous].filter((stale) => stale !== undefined),
    );
    return true;
  }

  override async handleDeletion(
    userId: string,
    response: Document<FHIRQuestionnaireResponse>,
  ): Promise<boolean> {
    if (!this.targetsDashboardEntryQuestionnaire(response.content)) {
      return false;
    }
    await this.reconcile(userId, response.id, [response]);
    return true;
  }

  // Whether the response stands for entries: a response marked `entered-in-error` stays as the record of what the participant
  // entered, but stands for nothing.
  private standsForEntries(response: FHIRQuestionnaireResponse): boolean {
    return (
      this.targetsDashboardEntryQuestionnaire(response) &&
      response.status !== enteredInErrorStatus
    );
  }

  private targetsDashboardEntryQuestionnaire(
    response: FHIRQuestionnaireResponse,
  ): boolean {
    return this.targetsQuestionnaire(
      response,
      Object.values(DashboardEntryQuestionnaire).map(
        dashboardEntryQuestionnaireUrl,
      ),
    );
  }

  // Extraction

  private extract(response: Document<FHIRQuestionnaireResponse>): Extraction {
    const content = response.content;
    const date = entryDate(content);
    const stats = (metric: string, entry: StatsEntry): StatsEntryWrite => ({
      metric,
      month: date.toFormat("yyyy-MM"),
      entry: { date: date.toFormat("yyyy-MM-dd'T'HH:mm:ssZZ"), ...entry },
    });
    const observation = (
      linkId: string,
      collection: string,
      config: QuestionnaireObservationConfig,
      value: number,
      extraCodings: FHIRCoding[],
    ): ObservationWrite => ({
      collection,
      observationId: observationId(response.id, linkId),
      questionnaireResponseId: response.id,
      config,
      value,
      date: date.toJSDate(),
      extraCodings,
    });
    const result: Extraction = { stats: [], observations: [] };

    switch (content.questionnaireUrl) {
      case dashboardEntryQuestionnaireUrl(
        DashboardEntryQuestionnaire.bloodPressure,
      ): {
        const systolic = valueOf(content, "systolic", millimetersOfMercury);
        const diastolic = valueOf(content, "diastolic", millimetersOfMercury);
        if (systolic !== null && diastolic !== null) {
          result.stats.push(
            stats("blood-pressure", { unit: "mmHg", systolic, diastolic }),
          );
        }
        break;
      }
      case dashboardEntryQuestionnaireUrl(
        DashboardEntryQuestionnaire.bloodGlucose,
      ): {
        switch (codeOf(content, "glucose-kind")) {
          case "reading": {
            const value = valueOf(
              content,
              "glucose",
              glucoseMilligramsPerDeciliter,
            );
            const mealTime = codeOf(content, "meal-time");
            if (value !== null) {
              result.stats.push(
                stats("blood-glucose", {
                  unit: "mg/dL",
                  value,
                  userEntered: true,
                  ...(mealTime === "beforeMeal" || mealTime === "afterMeal" ?
                    { mealTime }
                  : {}),
                }),
              );
            }
            break;
          }
          case "hba1c": {
            const value = valueOf(content, "hba1c", hbA1cPercent);
            if (value !== null) {
              result.observations.push(
                observation(
                  "hba1c",
                  mhcSampleTypeCollection(MhcSampleTypeCode.bloodGlucoseA1c),
                  getHbA1cObservationConfig(),
                  value,
                  [
                    {
                      code: "4548-4",
                      display: "Hemoglobin A1c/Hemoglobin.total in Blood",
                      system: CodingSystem.loinc,
                    },
                  ],
                ),
              );
            }
            break;
          }
        }
        break;
      }
      case dashboardEntryQuestionnaireUrl(
        DashboardEntryQuestionnaire.bodyMassIndex,
      ): {
        if (codeOf(content, "bmi-input-mode") === "bmi") {
          const bmi = valueOf(content, "bmi", bodyMassIndex, "count");
          if (bmi !== null) {
            result.stats.push(stats("bmi", { unit: "count", value: bmi }));
          }
          break;
        }
        const weight = valueOf(content, "weight", kilograms);
        const height = heightOf(content);
        if (weight !== null && height !== null) {
          result.stats.push(
            stats("bmi", {
              unit: "count",
              value: weight / (height / 100) ** 2,
            }),
            stats("weight", { unit: "kg", value: weight }),
            stats("height", { unit: "cm", value: height }),
          );
        }
        break;
      }
      case dashboardEntryQuestionnaireUrl(
        DashboardEntryQuestionnaire.bloodLipids,
      ): {
        const value = valueOf(content, "ldl", ldlMilligramsPerDeciliter);
        if (value !== null) {
          result.observations.push(
            observation(
              "ldl",
              mhcSampleTypeCollection(MhcSampleTypeCode.bloodLipidMeasurement),
              getLdlObservationConfig(),
              value,
              [],
            ),
          );
        }
        break;
      }
    }
    return result;
  }

  // Writing

  // Makes what was extracted from a response match the response document as it is now.
  //
  // Firestore triggers can arrive late, repeated, or out of order, so an event's own snapshot of the response may be
  // outdated: what the event's snapshots (and a rewritten response's previous version) stand for is removed, and what
  // the current document stands for, if it still exists, is added.
  private async reconcile(
    userId: string,
    questionnaireResponseId: string,
    eventResponses: Array<Document<FHIRQuestionnaireResponse>>,
  ): Promise<void> {
    await this.databaseService.runTransaction(
      async (collections, transaction) => {
        const snapshot = await transaction.get(
          collections
            .userQuestionnaireResponses(userId)
            .doc(questionnaireResponseId),
        );
        const current = snapshot.exists ? snapshot.data() : undefined;
        const add =
          current !== undefined && this.standsForEntries(current) ?
            this.extract({
              id: questionnaireResponseId,
              path: snapshot.ref.path,
              lastUpdate: new Date(),
              content: current,
            })
          : { stats: [], observations: [] };
        const stale = eventResponses
          .filter((response) =>
            this.targetsDashboardEntryQuestionnaire(response.content),
          )
          .map((response) => this.extract(response));
        const remove: Extraction = {
          stats: stale.flatMap((extraction) => extraction.stats),
          observations: stale.flatMap((extraction) => extraction.observations),
        };
        await this.apply(collections, transaction, userId, { add, remove });
        logger.info(
          `DashboardEntryService: Questionnaire response ${questionnaireResponseId} of user ${userId} ${current === undefined ? "no longer exists" : "exists"}; it stands for ${add.stats.length} stats entries and ${add.observations.length} observations`,
        );
      },
    );
  }

  private async apply(
    collections: CollectionsService,
    transaction: Transaction,
    userId: string,
    changes: { add: Extraction; remove: Extraction },
  ): Promise<void> {
    const months = new Map<
      string,
      { metric: string; month: string; add: StatsEntry[]; remove: StatsEntry[] }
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
    for (const write of changes.add.stats) monthOf(write).add.push(write.entry);
    for (const write of changes.remove.stats)
      monthOf(write).remove.push(write.entry);
    const addedObservationIds = new Set(
      changes.add.observations.map((write) => write.observationId),
    );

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
      const stored = samples[dashboardEntryStatsSourceId];
      const before = Array.isArray(stored) ? (stored as StatsEntry[]) : [];
      // An entry that is both removed and added (a response rewritten with the same answers) stays where it is.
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
      // Only this source's entries change; the transaction keeps every other source's entries as they were read.
      const updatedSamples: Record<string, unknown> = Object.fromEntries(
        Object.entries(samples).filter(
          ([source]) => source !== dashboardEntryStatsSourceId,
        ),
      );
      if (entries.length > 0) {
        updatedSamples[dashboardEntryStatsSourceId] = entries;
      }
      transaction.set(document.ref, {
        ...(data ?? {}),
        version: 0,
        metric: document.metric,
        samples: updatedSamples,
      });
    });

    for (const write of changes.remove.observations) {
      if (addedObservationIds.has(write.observationId)) continue;
      transaction.delete(
        collections
          .userHealthObservations(userId, write.collection)
          .doc(write.observationId),
      );
    }
    for (const write of changes.add.observations) {
      transaction.set(
        collections
          .userHealthObservations(userId, write.collection)
          .doc(write.observationId),
        questionnaireObservation({
          config: write.config,
          value: write.value,
          date: write.date,
          questionnaireResponseId: write.questionnaireResponseId,
          observationId: write.observationId,
          userId,
          extraCodings: write.extraCodings,
        }),
      );
    }
  }
}

// Answers

const answerOf = (response: FHIRQuestionnaireResponse, linkId: string) =>
  response.leafResponseItems(linkId)[0]?.answer?.[0] ?? null;

const codeOf = (
  response: FHIRQuestionnaireResponse,
  linkId: string,
): string | null => answerOf(response, linkId)?.valueCoding?.code ?? null;

// The answer's value in the stored unit, or `null` if the question wasn't answered, or was answered in an unknown unit.
// An answer without a unit (a plain decimal or integer) is taken to be in `plainUnit`.
const valueOf = (
  response: FHIRQuestionnaireResponse,
  linkId: string,
  converters: Record<string, (value: number) => number>,
  plainUnit?: string,
): number | null => {
  const answer = answerOf(response, linkId);
  if (answer === null) return null;
  const quantity = answer.valueQuantity;
  const [value, unit] =
    quantity?.value !== undefined ?
      [quantity.value, quantity.code ?? quantity.unit]
    : [answer.valueDecimal ?? answer.valueInteger, plainUnit];
  if (value === undefined) return null;
  const convert = unit !== undefined ? converters[unit] : undefined;
  if (convert === undefined) {
    logger.warn(
      `DashboardEntryService: Unsupported unit '${String(unit)}' for '${linkId}'`,
    );
    return null;
  }
  const result = convert(value);
  return Number.isFinite(result) ? result : null;
};

// The height in cm, entered either as a single value, or in feet and inches.
const heightOf = (response: FHIRQuestionnaireResponse): number | null => {
  const height = valueOf(response, "height", centimeters);
  if (height !== null) return height;
  const feet = valueOf(response, "height-feet", centimeters);
  if (feet === null) return null;
  return feet + (valueOf(response, "height-inches", centimeters) ?? 0);
};

// When the participant took the measurement, in their local time: the stats documents are organized by local calendar months.
const entryDate = (response: FHIRQuestionnaireResponse): DateTime => {
  const written = answerOf(response, "date")?.valueDateTime;
  if (written !== undefined) {
    const date = DateTime.fromISO(written, { setZone: true });
    if (date.isValid) return date.startOf("second");
  }
  return DateTime.fromJSDate(response.authored, { zone: "utc" }).startOf(
    "second",
  );
};

// A stable observation id for the value `linkId` extracted from a response, formatted as a UUID (version 8).
const observationId = (questionnaireResponseId: string, linkId: string) => {
  const hash = createHash("sha256")
    .update(`${questionnaireResponseId}/${linkId}`)
    .digest();
  hash[6] = (hash[6] & 0x0f) | 0x80;
  hash[8] = (hash[8] & 0x3f) | 0x80;
  const hex = hash.subarray(0, 16).toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
};

// Compares entries regardless of their keys' order, which Firestore doesn't preserve.
const canonicalJSON = (entry: StatsEntry): string =>
  JSON.stringify(
    Object.keys(entry)
      .sort((lhs, rhs) => lhs.localeCompare(rhs))
      .map((key) => [key, entry[key]]),
  );
