// This source file is part of the My Heart Counts Firebase open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
// SPDX-License-Identifier: MIT

import { DateTime } from "luxon";
import { type FHIRQuestionnaireResponse } from "../../models/index.js";
import { type Document } from "../database/databaseService.js";
import {
  hbA1cPercent,
  ldlMilligramsPerDeciliter,
  StatsMetric,
  statsEntryWrite,
  type StatsEntry,
  type StatsEntryWrite,
} from "../stats/statsEntries.js";
import {
  answerOf,
  answerValue,
  authoredDate,
  StatsExtractingQuestionnaireResponseService,
} from "./statsExtractingService.js";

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

const identity = (value: number) => value;

// Converters into the stored unit, by the UCUM code of the entered unit.
const millimetersOfMercury = { "mm[Hg]": identity };
const glucoseMilligramsPerDeciliter = {
  "mg/dL": identity,
  // glucose's molar mass is 180.15588 g/mol (HealthKit's HKUnitMolarMassBloodGlucose)
  "mmol/L": (value: number) => value * 18.015588,
};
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

// Extracts the values participants enter on the Heart Health Dashboard, from the questionnaires the iOS app generates for
// it, into the monthly stats documents, under the `questionnaire` source, which the dashboard reads on iOS and Android
// alike: blood pressure, blood glucose readings, HbA1c, weight, height, BMI, and LDL cholesterol.
// The app's HealthKit stats skip the samples it saves into the Health app for these entries.
export class DashboardEntryQuestionnaireResponseService extends StatsExtractingQuestionnaireResponseService {
  protected readonly name = "DashboardEntryService";

  protected readonly questionnaireUrls = Object.values(
    DashboardEntryQuestionnaire,
  ).map(dashboardEntryQuestionnaireUrl);

  protected extract(
    response: Document<FHIRQuestionnaireResponse>,
  ): StatsEntryWrite[] {
    const content = response.content;
    const date = entryDate(content);
    const stats = (metric: StatsMetric, entry: StatsEntry) =>
      statsEntryWrite(metric, date, entry);
    const result: StatsEntryWrite[] = [];

    switch (content.questionnaireUrl) {
      case dashboardEntryQuestionnaireUrl(
        DashboardEntryQuestionnaire.bloodPressure,
      ): {
        const systolic = answerValue(content, "systolic", millimetersOfMercury);
        const diastolic = answerValue(
          content,
          "diastolic",
          millimetersOfMercury,
        );
        if (systolic !== null && diastolic !== null) {
          result.push(
            stats(StatsMetric.bloodPressure, {
              unit: "mmHg",
              systolic,
              diastolic,
            }),
          );
        }
        break;
      }
      case dashboardEntryQuestionnaireUrl(
        DashboardEntryQuestionnaire.bloodGlucose,
      ): {
        switch (codeOf(content, "glucose-kind")) {
          case "reading": {
            const value = answerValue(
              content,
              "glucose",
              glucoseMilligramsPerDeciliter,
            );
            const mealTime = codeOf(content, "meal-time");
            if (value !== null) {
              result.push(
                stats(StatsMetric.bloodGlucose, {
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
            const value = answerValue(content, "hba1c", hbA1cPercent);
            if (value !== null) {
              result.push(stats(StatsMetric.hbA1c, { unit: "%", value }));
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
          const bmi = answerValue(content, "bmi", bodyMassIndex, {
            plainUnit: "count",
          });
          if (bmi !== null) {
            result.push(stats(StatsMetric.bmi, { unit: "count", value: bmi }));
          }
          break;
        }
        const weight = answerValue(content, "weight", kilograms);
        const height = heightOf(content);
        // A height of 0 (or less) amounts to no BMI.
        const bmi =
          weight !== null && height !== null && height > 0 ?
            weight / (height / 100) ** 2
          : null;
        if (
          weight !== null &&
          height !== null &&
          bmi !== null &&
          Number.isFinite(bmi)
        ) {
          result.push(
            stats(StatsMetric.bmi, { unit: "count", value: bmi }),
            stats(StatsMetric.weight, { unit: "kg", value: weight }),
            stats(StatsMetric.height, { unit: "cm", value: height }),
          );
        }
        break;
      }
      case dashboardEntryQuestionnaireUrl(
        DashboardEntryQuestionnaire.bloodLipids,
      ): {
        const value = answerValue(content, "ldl", ldlMilligramsPerDeciliter);
        if (value !== null) {
          result.push(
            stats(StatsMetric.ldlCholesterol, { unit: "mg/dL", value }),
          );
        }
        break;
      }
    }
    return result;
  }
}

// Answers

const codeOf = (
  response: FHIRQuestionnaireResponse,
  linkId: string,
): string | null => answerOf(response, linkId)?.valueCoding?.code ?? null;

// The height in cm, entered either as a single value, or in feet and inches.
const heightOf = (response: FHIRQuestionnaireResponse): number | null => {
  const height = answerValue(response, "height", centimeters);
  if (height !== null) return height;
  const feet = answerValue(response, "height-feet", centimeters);
  if (feet === null) return null;
  return feet + (answerValue(response, "height-inches", centimeters) ?? 0);
};

// When the participant took the measurement, in their local time: the stats documents are organized by local calendar months.
const entryDate = (response: FHIRQuestionnaireResponse): DateTime => {
  const written = answerOf(response, "date")?.valueDateTime;
  if (written !== undefined) {
    const date = DateTime.fromISO(written, { setZone: true });
    if (date.isValid) return date.startOf("second");
  }
  return authoredDate(response);
};
