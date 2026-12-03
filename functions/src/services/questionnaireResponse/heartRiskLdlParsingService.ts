// This source file is part of the My Heart Counts Firebase open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
// SPDX-License-Identifier: MIT

import { randomUUID } from "crypto";
import { logger } from "firebase-functions";
import {
  CodingSystem,
  mhcSampleTypeCollection,
  MhcSampleTypeCode,
  type FHIRQuestionnaireResponse,
} from "../../models/index.js";
import {
  type Document,
  type DatabaseService,
} from "../database/databaseService.js";
import {
  getLdlObservationConfig,
  questionnaireObservation,
} from "./fhirObservationConverter.js";
import { QuestionnaireResponseService } from "./questionnaireResponseService.js";

// LDL cholesterol: 1 mmol/L corresponds to 38.67 mg/dL (cholesterol's molar mass is 386.65 g/mol).
export const ldlMgPerDlPerMmolPerL = 38.67;

export class HeartRiskLdlParsingQuestionnaireResponseService extends QuestionnaireResponseService {
  private readonly databaseService: DatabaseService;

  constructor(input: { databaseService: DatabaseService }) {
    super();
    this.databaseService = input.databaseService;
  }

  async handle(
    userId: string,
    response: Document<FHIRQuestionnaireResponse>,
    _options: { isNew: boolean },
  ): Promise<boolean> {
    const targetQuestionnaireUrls = [
      "https://myheartcounts.stanford.edu/fhir/survey/heartRisk",
    ];

    if (!this.targetsQuestionnaire(response.content, targetQuestionnaireUrls)) {
      return false;
    }

    try {
      const ldlValue = this.extractLdlValue(response.content);
      if (ldlValue === null) {
        logger.info(
          `HeartRiskLdlParsingService: No LDL value found for user ${userId}`,
        );
        return false;
      }

      await this.storeLdlObservation(
        userId,
        response.id,
        ldlValue,
        new Date(response.content.authored),
      );

      logger.info(
        `HeartRiskLdlParsingService: Processed heart risk questionnaire for user ${userId}, LDL: ${ldlValue} mg/dL`,
      );

      return true;
    } catch (error) {
      logger.error(
        `HeartRiskLdlParsingService: Error processing heart risk questionnaire for user ${userId}: ${String(error)}`,
      );
      throw error;
    }
  }

  private extractLdlValue(response: FHIRQuestionnaireResponse): number | null {
    const ldlQuestionId = "1574e238-8804-4a17-fa5e-a764f094bd2b";

    try {
      const responseItem = response.leafResponseItem(ldlQuestionId);
      if (!responseItem?.answer || responseItem.answer.length === 0) {
        return null;
      }

      const answer = responseItem.answer[0];

      if (answer.valueQuantity?.value !== undefined) {
        const { value, code, unit } = answer.valueQuantity;
        // The Imperial study asks for LDL in mmol/L; the stored observation is always in mg/dL.
        return code === "mmol/L" || unit === "mmol/L" ?
            value * ldlMgPerDlPerMmolPerL
          : value;
      }

      if (answer.valueInteger !== undefined) {
        return answer.valueInteger;
      }

      if (answer.valueDecimal !== undefined) {
        return answer.valueDecimal;
      }

      if (answer.valueString !== undefined) {
        const numericValue = parseFloat(answer.valueString);
        if (!isNaN(numericValue)) {
          return numericValue;
        }
      }

      logger.warn(`No numeric LDL value found for linkId '${ldlQuestionId}'`);
      return null;
    } catch (error) {
      logger.error(`Failed to extract LDL value: ${String(error)}`);
      return null;
    }
  }

  private async storeLdlObservation(
    userId: string,
    questionnaireResponseId: string,
    ldlValue: number,
    authoredDateTime: Date,
  ): Promise<void> {
    const observationId = randomUUID();
    const observation = questionnaireObservation({
      config: getLdlObservationConfig(),
      value: ldlValue,
      date: authoredDateTime,
      questionnaireResponseId,
      observationId,
      userId,
      extraCodings: [{ code: "18262-6", system: CodingSystem.loinc }],
    });

    const collectionName = mhcSampleTypeCollection(
      MhcSampleTypeCode.bloodLipidMeasurement,
    );

    return this.databaseService.runTransaction((collections, transaction) => {
      const ref = collections
        .userHealthObservations(userId, collectionName)
        .doc(observationId);
      transaction.set(ref, observation);
    });
  }
}
