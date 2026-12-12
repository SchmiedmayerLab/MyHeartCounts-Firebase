// This source file is part of the My Heart Counts Firebase open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
// SPDX-License-Identifier: MIT

import { logger } from "firebase-functions";
import {
  type FHIRQuestionnaireResponse,
  type User,
} from "../../models/index.js";
import { type Document } from "../database/databaseService.js";
import { type ServiceFactory } from "../factory/serviceFactory.js";

export interface TriggerService {
  // Event triggers
  userEnrolled(user: Document<User>): Promise<void>;
  userCreated(userId: string): Promise<void>;

  questionnaireResponseWritten(
    userId: string,
    questionnaireResponseId: string,
    before?: Document<FHIRQuestionnaireResponse>,
    after?: Document<FHIRQuestionnaireResponse>,
  ): Promise<void>;
}

export class TriggerServiceImpl implements TriggerService {
  // Properties

  private readonly factory: ServiceFactory;

  // Constructor

  constructor(factory: ServiceFactory) {
    this.factory = factory;
  }

  // Implementation of interface methods

  async userEnrolled(user: Document<User>): Promise<void> {
    await this.userCreated(user.id);
  }

  // Methods - Events

  async userCreated(_userId: string): Promise<void> {
    // no-op
  }

  // Helpers - Implements TriggerService interface

  async questionnaireResponseWritten(
    userId: string,
    questionnaireResponseId: string,
    before?: Document<FHIRQuestionnaireResponse>,
    after?: Document<FHIRQuestionnaireResponse>,
  ): Promise<void> {
    try {
      const questionnaireResponseService = this.factory.questionnaireResponse();
      if (after !== undefined) {
        await questionnaireResponseService.handle(
          userId,
          {
            id: questionnaireResponseId,
            path: `users/${userId}/questionnaireResponses/${questionnaireResponseId}`,
            lastUpdate: new Date(),
            content: after.content,
          },
          { isNew: before === undefined, previous: before },
        );
      } else if (before !== undefined) {
        await questionnaireResponseService.handleDeletion(userId, before);
      }
    } catch (error) {
      logger.error(
        `TriggerService.questionnaireResponseWritten(${userId}, ${questionnaireResponseId}): Error handling questionnaire response: ${String(error)}`,
      );
    }
  }
}
