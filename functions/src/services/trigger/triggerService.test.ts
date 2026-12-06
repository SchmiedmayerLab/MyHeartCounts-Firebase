// This source file is part of the My Heart Counts Firebase open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
// SPDX-License-Identifier: MIT

import { expect } from "chai";
import {
  FHIRQuestionnaireResponse,
  QuestionnaireReference,
} from "../../models/index.js";
import { TriggerServiceImpl } from "../../services/trigger/triggerService.js";
import { describeWithEmulators } from "../../tests/functions/testEnvironment.js";

describeWithEmulators("TriggerService", (env) => {
  let patientId: string;

  beforeEach(async () => {
    patientId = await env.createUser({});
  });

  describe("service functionality", () => {
    it("should be constructable with a service factory", () => {
      // This covers the constructor branch - use the imported class directly
      const triggerService = new TriggerServiceImpl(env.factory);

      // Verify it's the correct type
      // eslint-disable-next-line @typescript-eslint/no-unused-expressions
      expect(triggerService).to.not.be.undefined;
      // Can't access private property, just verify it exists
      expect(triggerService).to.be.instanceOf(TriggerServiceImpl);
    });
  });

  describe("userEnrolled", () => {
    it("should handle user enrollment", async () => {
      const triggerService = env.factory.trigger();
      const userDocument = await env.factory.user().getUser(patientId);

      if (!userDocument) {
        throw new Error("User not found");
      }

      // This should handle user enrollment (message functionality removed)
      await triggerService.userEnrolled(userDocument);

      const messagesSnapshot = await env.firestore
        .collection(`users/${patientId}/messages`)
        .get();
      // No messages should be created
      expect(messagesSnapshot.docs.length).to.equal(0);
    });
  });

  describe("userCreated", () => {
    it("should handle user creation", async () => {
      const triggerService = env.factory.trigger();

      // This shouldn't throw an error
      await triggerService.userCreated(patientId);
    });
  });

  describe("questionnaire responses", () => {
    it("should process questionnaire responses", async () => {
      // Create a questionnaire response
      const questionnaireResponse = new FHIRQuestionnaireResponse({
        questionnaire: QuestionnaireReference.enUS,
        authored: new Date(),
        item: [],
      });

      // Create the document
      const responseRef = env.collections
        .userQuestionnaireResponses(patientId)
        .doc();
      await responseRef.set(questionnaireResponse);

      // Get the document
      const responseDoc = await responseRef.get();

      const triggerService = env.factory.trigger();

      // Process the response
      await triggerService.questionnaireResponseWritten(
        patientId,
        responseRef.id,
        undefined,
        {
          id: responseRef.id,
          path: responseRef.path,
          lastUpdate: new Date(),
          content:
            responseDoc.data() ??
            new FHIRQuestionnaireResponse({
              questionnaire: QuestionnaireReference.enUS,
              authored: new Date(),
              item: [],
            }),
        },
      );

      // This triggers questionnaire response processing which should at least not throw errors
    });
  });

  describe("helper methods", () => {
    it("should handle questionnaireResponseWritten with both before and after values", async () => {
      const triggerService = env.factory.trigger();

      // Create a questionnaire response
      const questionnaireResponse = new FHIRQuestionnaireResponse({
        questionnaire: QuestionnaireReference.enUS,
        authored: new Date(),
        item: [],
      });

      // Create the document
      const responseRef = env.collections
        .userQuestionnaireResponses(patientId)
        .doc();
      await responseRef.set(questionnaireResponse);

      // Get the document
      const responseDoc = await responseRef.get();
      const document = {
        id: responseRef.id,
        path: responseRef.path,
        lastUpdate: new Date(),
        content:
          responseDoc.data() ??
          new FHIRQuestionnaireResponse({
            questionnaire: QuestionnaireReference.enUS,
            authored: new Date(),
            item: [],
          }),
      };

      // Create an updated version with a small change
      const updatedResponse = new FHIRQuestionnaireResponse({
        questionnaire: questionnaireResponse.questionnaire,
        authored: new Date(Date.now() + 1000), // 1 second later
        item: questionnaireResponse.item,
      });

      // Call questionnaireResponseWritten with both before and after
      await triggerService.questionnaireResponseWritten(
        patientId,
        responseRef.id,
        document, // Before
        {
          ...document,
          content: updatedResponse,
        }, // After
      );

      // Success is just not throwing an exception
    });

    it("should handle error in userCreated", async () => {
      // Get the trigger service
      const triggerService = env.factory.trigger() as unknown;

      // Modify the service's factory to throw when message.addMessage is called
      // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-explicit-any
      const originalMessageService = (triggerService as any).factory.message;

      // Replace message service with one that throws an error
      // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-explicit-any
      (triggerService as any).factory.message = () => {
        return {
          addMessage: () => {
            throw new Error("Test error");
          },
        };
      };

      // This should now hit the error handling path but not throw
      // eslint-disable-next-line @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-explicit-any
      await (triggerService as any).userCreated(patientId);

      // Restore the original service
      // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-explicit-any
      (triggerService as any).factory.message = originalMessageService;

      // Success is just not throwing an exception
    });
  });
});
