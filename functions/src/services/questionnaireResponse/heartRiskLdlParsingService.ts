// This source file is part of the My Heart Counts Firebase open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
// SPDX-License-Identifier: MIT

import { type FHIRQuestionnaireResponse } from "../../models/index.js";
import { type Document } from "../database/databaseService.js";
import {
  ldlMilligramsPerDeciliter,
  StatsMetric,
  statsEntryWrite,
  type StatsEntryWrite,
} from "../stats/statsEntries.js";
import {
  answerValue,
  authoredDate,
  StatsExtractingQuestionnaireResponseService,
} from "./statsExtractingService.js";

export const heartRiskQuestionnaireUrl =
  "https://myheartcounts.stanford.edu/fhir/survey/heartRisk";

export const heartRiskLdlLinkId = "1574e238-8804-4a17-fa5e-a764f094bd2b";

// Extracts the LDL cholesterol value of the HeartRisk questionnaire into the `ldl-cholesterol` stats documents, in mg/dL,
// dated when the response was authored.
//
// The Imperial study asks for LDL in mmol/L; an answer in any other unit, or without one, is taken to be in mg/dL.
export class HeartRiskLdlParsingQuestionnaireResponseService extends StatsExtractingQuestionnaireResponseService {
  protected readonly name = "HeartRiskLdlParsingService";

  protected readonly questionnaireUrls = [heartRiskQuestionnaireUrl];

  protected extract(
    response: Document<FHIRQuestionnaireResponse>,
  ): StatsEntryWrite[] {
    const value = answerValue(
      response.content,
      heartRiskLdlLinkId,
      ldlMilligramsPerDeciliter,
      { plainUnit: "mg/dL", unknownUnitsAs: "mg/dL" },
    );
    return value === null ?
        []
      : [
          statsEntryWrite(
            StatsMetric.ldlCholesterol,
            authoredDate(response.content),
            { unit: "mg/dL", value },
          ),
        ];
  }
}
