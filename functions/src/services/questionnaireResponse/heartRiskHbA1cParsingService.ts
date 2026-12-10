// This source file is part of the My Heart Counts Firebase open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
// SPDX-License-Identifier: MIT

import { type FHIRQuestionnaireResponse } from "../../models/index.js";
import { type Document } from "../database/databaseService.js";
import {
  hbA1cPercent,
  StatsMetric,
  statsEntryWrite,
  type StatsEntryWrite,
} from "../stats/statsEntries.js";
import { heartRiskQuestionnaireUrl } from "./heartRiskLdlParsingService.js";
import {
  answerValue,
  authoredDate,
  StatsExtractingQuestionnaireResponseService,
} from "./statsExtractingService.js";

export const heartRiskHbA1cLinkId = "ad91308f-3d7c-407e-b4eb-6dcbfade7497";

// Extracts the HbA1c value of the HeartRisk questionnaire into the `hba1c` stats documents, in NGSP percentage points,
// dated when the response was authored.
//
// The Imperial study asks for HbA1c in mmol/mol; an answer in any other unit, or without one, is taken to be in %.
export class HeartRiskHbA1cParsingQuestionnaireResponseService extends StatsExtractingQuestionnaireResponseService {
  protected readonly name = "HeartRiskHbA1cParsingService";

  protected readonly questionnaireUrls = [heartRiskQuestionnaireUrl];

  protected extract(
    response: Document<FHIRQuestionnaireResponse>,
  ): StatsEntryWrite[] {
    const value = answerValue(
      response.content,
      heartRiskHbA1cLinkId,
      hbA1cPercent,
      { plainUnit: "%", unknownUnitsAs: "%" },
    );
    return value === null ?
        []
      : [
          statsEntryWrite(StatsMetric.hbA1c, authoredDate(response.content), {
            unit: "%",
            value,
          }),
        ];
  }
}
