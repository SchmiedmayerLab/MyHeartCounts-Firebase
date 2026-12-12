// This source file is part of the My Heart Counts Firebase open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
// SPDX-License-Identifier: MIT

import { logger } from "firebase-functions";
import { DateTime } from "luxon";
import { type FHIRQuestionnaireResponse } from "../../models/index.js";
import {
  type DatabaseService,
  type Document,
} from "../database/databaseService.js";
import {
  applyStatsEntryChanges,
  StatsSource,
  type StatsEntryWrite,
  type UnitConverters,
} from "../stats/statsEntries.js";
import { QuestionnaireResponseService } from "./questionnaireResponseService.js";

// The `QuestionnaireResponse.status` of a response that stands for nothing; the app sets it when the participant deletes
// a dashboard entry.
const enteredInErrorStatus = "entered-in-error";

// A questionnaire response service that extracts values from responses into the monthly stats documents, under the
// `questionnaire` source.
//
// Handling a response again changes nothing, a rewritten response replaces what was extracted from its old answers,
// and deleting a response, or marking it `entered-in-error` (as the app does when the participant deletes a dashboard
// entry), removes what was extracted from it.
export abstract class StatsExtractingQuestionnaireResponseService extends QuestionnaireResponseService {
  protected readonly databaseService: DatabaseService;

  constructor(input: { databaseService: DatabaseService }) {
    super();
    this.databaseService = input.databaseService;
  }

  // The name the service logs under.
  protected abstract readonly name: string;

  // The questionnaires whose responses the service extracts values from.
  protected abstract readonly questionnaireUrls: string[];

  // The stats entries a response stands for.
  protected abstract extract(
    response: Document<FHIRQuestionnaireResponse>,
  ): StatsEntryWrite[];

  async handle(
    userId: string,
    response: Document<FHIRQuestionnaireResponse>,
    options: {
      isNew: boolean;
      previous?: Document<FHIRQuestionnaireResponse>;
    },
  ): Promise<boolean> {
    // A response rewritten into another questionnaire still has to give up what was extracted from its previous version.
    if (
      !this.targets(response.content) &&
      !(
        options.previous !== undefined && this.targets(options.previous.content)
      )
    ) {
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
    if (!this.targets(response.content)) return false;
    await this.reconcile(userId, response.id, [response]);
    return true;
  }

  private targets(response: FHIRQuestionnaireResponse): boolean {
    return this.targetsQuestionnaire(response, this.questionnaireUrls);
  }

  // Whether a response stands for stats entries: a response marked `entered-in-error` stays as the record of what was
  // entered, but stands for nothing.
  private standsForEntries(response: FHIRQuestionnaireResponse): boolean {
    return this.targets(response) && response.status !== enteredInErrorStatus;
  }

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
          : [];
        const remove = eventResponses
          .filter((response) => this.targets(response.content))
          .flatMap((response) => this.extract(response));
        await applyStatsEntryChanges(
          collections,
          transaction,
          userId,
          StatsSource.questionnaire,
          { add, remove },
        );
        logger.info(
          `${this.name}: Questionnaire response ${questionnaireResponseId} of user ${userId} ${current === undefined ? "no longer exists" : "exists"}; it stands for ${add.length} stats entries`,
        );
      },
    );
  }
}

// Answers

export const answerOf = (response: FHIRQuestionnaireResponse, linkId: string) =>
  response.leafResponseItems(linkId)[0]?.answer?.[0] ?? null;

// The answer's value in the stored unit, or `null` if the question wasn't answered, or was answered in an unknown unit.
// - An answer without a unit (a plain decimal, integer, or numeric string) is taken to be in `plainUnit`.
// - A quantity in a unit the converters don't know is taken to be in `unknownUnitsAs`, if given.
export const answerValue = (
  response: FHIRQuestionnaireResponse,
  linkId: string,
  converters: UnitConverters,
  options: { plainUnit?: string; unknownUnitsAs?: string } = {},
): number | null => {
  const answer = answerOf(response, linkId);
  if (answer === null) return null;
  const quantity = answer.valueQuantity;
  const plainValue =
    answer.valueDecimal ??
    answer.valueInteger ??
    (answer.valueString !== undefined ?
      parseFloat(answer.valueString)
    : undefined);
  const [value, givenUnit] =
    quantity?.value !== undefined ?
      [quantity.value, quantity.code ?? quantity.unit ?? options.plainUnit]
    : [plainValue, options.plainUnit];
  if (value === undefined || !Number.isFinite(value)) return null;
  const unit =
    givenUnit !== undefined && givenUnit in converters ?
      givenUnit
    : (options.unknownUnitsAs ?? givenUnit);
  const convert = unit !== undefined ? converters[unit] : undefined;
  if (convert === undefined) {
    logger.warn(`Unsupported unit '${String(unit)}' for '${linkId}'`);
    return null;
  }
  const result = convert(value);
  return Number.isFinite(result) ? result : null;
};

// When the response was authored. The response model keeps only the instant, so this is in UTC.
export const authoredDate = (response: FHIRQuestionnaireResponse): DateTime =>
  DateTime.fromJSDate(response.authored, { zone: "utc" }).startOf("second");
