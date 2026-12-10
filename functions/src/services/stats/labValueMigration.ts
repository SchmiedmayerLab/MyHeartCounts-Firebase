// This source file is part of the My Heart Counts Firebase open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
// SPDX-License-Identifier: MIT

import { logger } from "firebase-functions";
import { fhirQuestionnaireResponseConverter } from "../../models/index.js";
import { type DatabaseService } from "../database/databaseService.js";
import {
  DashboardEntryQuestionnaireResponseService,
  dashboardEntryQuestionnaireUrl,
  DashboardEntryQuestionnaire,
} from "../questionnaireResponse/dashboardEntryService.js";
import { HeartRiskHbA1cParsingQuestionnaireResponseService } from "../questionnaireResponse/heartRiskHbA1cParsingService.js";
import {
  HeartRiskLdlParsingQuestionnaireResponseService,
  heartRiskQuestionnaireUrl,
} from "../questionnaireResponse/heartRiskLdlParsingService.js";
import { type QuestionnaireResponseService } from "../questionnaireResponse/questionnaireResponseService.js";
import {
  isDerivedFromQuestionnaireResponse,
  legacyLabObservationCollections,
  legacyObservationStatsEntry,
  LegacyObservationStatsService,
} from "./legacyObservationStatsService.js";

export interface LabValueMigrationReport {
  // HeartRisk and dashboard entry responses whose LDL cholesterol and HbA1c values were (or would be) extracted again.
  responses: number;
  // Responses that couldn't be decoded or handled; their user's observations are never deleted.
  failedResponses: number;
  // Observations app versions wrote themselves, mirrored under `legacy-observation`.
  appWrittenObservations: number;
  // Observations the server derived from a questionnaire response, which the response's extraction replaces.
  serverDerivedObservations: number;
  // Observations without a readable value or date; they are kept.
  unreadableObservations: number;
  deletedObservations: number;
}

// Moves a participant's LDL cholesterol and HbA1c values out of the `HealthObservations_*` collections and into the
// monthly stats documents:
// - the values the server derived from HeartRisk (and dashboard entry) questionnaire responses are extracted from the
//   responses again, under the `questionnaire` source; a deleted response's value is not brought back;
// - the values app versions up to 4.0.x wrote themselves are mirrored under the `legacy-observation` source.
// Running it again changes nothing. Deleting the migrated observations is a separate option.
export class LabValueMigration {
  private readonly databaseService: DatabaseService;
  private readonly responseServices: QuestionnaireResponseService[];
  private readonly legacyObservationStats: LegacyObservationStatsService;

  constructor(input: {
    databaseService: DatabaseService;
    responseServices?: QuestionnaireResponseService[];
    legacyObservationStats?: LegacyObservationStatsService;
  }) {
    const { databaseService } = input;
    this.databaseService = databaseService;
    this.responseServices = input.responseServices ?? [
      new HeartRiskLdlParsingQuestionnaireResponseService({ databaseService }),
      new HeartRiskHbA1cParsingQuestionnaireResponseService({
        databaseService,
      }),
      new DashboardEntryQuestionnaireResponseService({ databaseService }),
    ];
    this.legacyObservationStats =
      input.legacyObservationStats ??
      new LegacyObservationStatsService({ databaseService });
  }

  async migrateUser(
    userId: string,
    options: { apply: boolean; deleteObservations: boolean },
  ): Promise<LabValueMigrationReport> {
    const report: LabValueMigrationReport = {
      responses: 0,
      failedResponses: 0,
      appWrittenObservations: 0,
      serverDerivedObservations: 0,
      unreadableObservations: 0,
      deletedObservations: 0,
    };

    const responses = await this.databaseService.getQuery((collections) =>
      collections.firestore
        .collection("users")
        .doc(userId)
        .collection("questionnaireResponses"),
    );
    for (const response of responses) {
      if (!isLabValueQuestionnaire(response.content)) continue;
      report.responses += 1;
      try {
        const content = fhirQuestionnaireResponseConverter.value.schema.parse(
          response.content,
        );
        if (!options.apply) continue;
        for (const service of this.responseServices) {
          await service.handle(
            userId,
            { ...response, content },
            { isNew: false },
          );
        }
      } catch (error) {
        report.failedResponses += 1;
        logger.error(
          `LabValueMigration: Failed to extract the values of ${response.path}: ${error instanceof Error ? error.name : typeof error}`,
        );
      }
    }

    const migrated: Array<{ collection: string; id: string }> = [];
    for (const collection of legacyLabObservationCollections) {
      const observations = await this.databaseService.getQuery((collections) =>
        collections.userHealthObservationDocuments(userId, collection.name),
      );
      for (const observation of observations) {
        const data = observation.content;
        if (isDerivedFromQuestionnaireResponse(data)) {
          report.serverDerivedObservations += 1;
        } else if (legacyObservationStatsEntry(collection, data) !== null) {
          report.appWrittenObservations += 1;
          if (options.apply) {
            await this.legacyObservationStats.reconcile(
              userId,
              collection,
              observation.id,
              [],
            );
          }
        } else {
          report.unreadableObservations += 1;
          continue;
        }
        migrated.push({ collection: collection.name, id: observation.id });
      }
    }

    if (options.deleteObservations && report.failedResponses === 0) {
      if (options.apply) {
        // A transaction holds at most 500 writes.
        for (let start = 0; start < migrated.length; start += 400) {
          const chunk = migrated.slice(start, start + 400);
          await this.databaseService.runTransaction(
            (collections, transaction) => {
              for (const { collection, id } of chunk) {
                transaction.delete(
                  collections
                    .userHealthObservationDocuments(userId, collection)
                    .doc(id),
                );
              }
            },
          );
        }
      }
      report.deletedObservations = migrated.length;
    }
    return report;
  }
}

// Whether a stored response (in either app generation's shape) answers a questionnaire that holds LDL cholesterol or
// HbA1c values.
const isLabValueQuestionnaire = (data: Record<string, unknown>): boolean => {
  const questionnaire = data.questionnaire;
  if (typeof questionnaire !== "string") return false;
  const url = questionnaire.split("|")[0];
  return (
    url === heartRiskQuestionnaireUrl ||
    url ===
      dashboardEntryQuestionnaireUrl(
        DashboardEntryQuestionnaire.bloodGlucose,
      ) ||
    url ===
      dashboardEntryQuestionnaireUrl(DashboardEntryQuestionnaire.bloodLipids)
  );
};
