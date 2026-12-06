// This source file is part of the My Heart Counts Firebase open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
// SPDX-License-Identifier: MIT

import { expect } from "chai";
import { it } from "mocha";
import { fhirQuestionnaireResponseConverter } from "../models/index.js";
import { describeWithEmulators } from "../tests/functions/testEnvironment.js";
import {
  groveQuestionnaireResponse,
  parQPlusGeneralItems,
} from "../tests/helpers/questionnaireResponses.js";
import { onUserQuestionnaireResponseWritten } from "./onUserQuestionnaireResponseWritten.js";

describeWithEmulators("function: onUserQuestionnaireResponseWritten", (env) => {
  const userId = "questionnaire-user";
  const responseId = "par-q-1";
  const path = `users/${userId}/questionnaireResponses/${responseId}`;
  const response = fhirQuestionnaireResponseConverter.value.encode(
    groveQuestionnaireResponse("parQplus", responseId, parQPlusGeneralItems()),
  ) as Record<string, unknown>;

  const trigger = async (
    before: Record<string, unknown> | undefined,
    after: Record<string, unknown> | undefined,
  ) => {
    const wrapped = env.wrapTrigger(onUserQuestionnaireResponseWritten);
    await wrapped({
      params: { userId, questionnaireResponseId: responseId },
      data: env.createChange(path, before, after),
    });
  };

  beforeEach(async () => {
    await env.firestore.doc(`users/${userId}`).set({});
  });

  it("derives user data from a newly written response", async () => {
    await trigger(undefined, response);

    const user = await env.firestore.doc(`users/${userId}`).get();
    expect(user.get("parQPlusCleared")).to.equal(true);
  });

  it("leaves the user untouched when a response is deleted", async () => {
    await trigger(response, undefined);

    const user = await env.firestore.doc(`users/${userId}`).get();
    expect(user.data()).to.deep.equal({});
  });
});
