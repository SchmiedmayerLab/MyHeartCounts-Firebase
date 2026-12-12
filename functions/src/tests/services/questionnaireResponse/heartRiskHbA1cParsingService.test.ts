// This source file is part of the My Heart Counts Firebase open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
// SPDX-License-Identifier: MIT

import { expect } from "chai";
import { type Firestore } from "firebase-admin/firestore";
import { describe, it } from "mocha";
import {
  CodingSystem,
  type FHIRQuestionnaireResponse,
} from "../../../models/index.js";
import { CollectionsService } from "../../../services/database/collections.js";
import { FirestoreService } from "../../../services/database/firestoreService.js";
import {
  heartRiskHbA1cLinkId,
  HeartRiskHbA1cParsingQuestionnaireResponseService,
} from "../../../services/questionnaireResponse/heartRiskHbA1cParsingService.js";
import {
  groveQuestionnaireResponse,
  preGroveQuestionnaireResponse,
  questionnaireResponseDocument,
  testUserId,
} from "../../helpers/questionnaireResponses.js";
import { MockFirestore } from "../../mocks/firestore.js";

const hbA1cItem = (answer: unknown) => ({
  linkId: heartRiskHbA1cLinkId,
  answer,
});

const makeService = () => {
  const firestore = new MockFirestore();
  const service = new HeartRiskHbA1cParsingQuestionnaireResponseService({
    databaseService: new FirestoreService(firestore as unknown as Firestore),
  });
  const responses = new CollectionsService(
    firestore as unknown as Firestore,
  ).userQuestionnaireResponses(testUserId);
  // The `questionnaire` entries of the August 2026 `hba1c` stats document.
  const entries = () =>
    (
      firestore
        .doc(`users/${testUserId}/stats/hba1c/months/2026-08`)
        .get()
        .data() as { samples: Record<string, unknown[]> } | undefined
    )?.samples.questionnaire;
  // Writes the response, and handles the write event.
  const handle = async (id: string, content: FHIRQuestionnaireResponse) => {
    await responses.doc(id).set(content);
    return service.handle(
      testUserId,
      questionnaireResponseDocument(id, content),
      { isNew: true },
    );
  };
  return { service, responses, entries, handle };
};

// The entry an answer is stored as, authored at 2026-08-28T15:32:00Z.
const expectStored = async (
  content: FHIRQuestionnaireResponse,
  percent: number,
) => {
  const { handle, entries } = makeService();
  expect(await handle("r1", content)).to.equal(true);
  const stored = entries() as Array<Record<string, unknown>>;
  expect(stored).to.have.length(1);
  expect(
    Object.keys(stored[0]).sort((lhs, rhs) => lhs.localeCompare(rhs)),
  ).to.deep.equal(["date", "unit", "value"]);
  expect(stored[0].date).to.equal("2026-08-28T15:32:00+00:00");
  expect(stored[0].unit).to.equal("%");
  expect(stored[0].value).to.be.closeTo(percent, 0.01);
};

const expectNothingStored = async (content: FHIRQuestionnaireResponse) => {
  const { handle, entries } = makeService();
  await handle("r1", content);
  expect(entries()).to.equal(undefined);
};

describe("HeartRiskHbA1cParsingQuestionnaireResponseService", () => {
  it("ignores other questionnaires", async () => {
    const { handle, entries } = makeService();
    expect(
      await handle(
        "r1",
        groveQuestionnaireResponse("who5", "r1", [
          hbA1cItem([{ valueDecimal: 6.5 }]),
        ]),
      ),
    ).to.equal(false);
    expect(entries()).to.equal(undefined);
  });

  it("stores nothing for a response without an HbA1c answer", async () => {
    await expectNothingStored(
      groveQuestionnaireResponse("heartRisk", "r1", [hbA1cItem([])]),
    );
  });

  it("stores nothing for a non-numeric HbA1c answer", async () => {
    await expectNothingStored(
      groveQuestionnaireResponse("heartRisk", "r1", [
        hbA1cItem([{ valueString: "not a number" }]),
      ]),
    );
    await expectNothingStored(
      groveQuestionnaireResponse("heartRisk", "r1", [
        hbA1cItem([{ valueBoolean: true }]),
      ]),
    );
  });

  it("stores a Grove HbA1c answer in % unchanged", async () => {
    await expectStored(
      groveQuestionnaireResponse("heartRisk", "r1", [
        hbA1cItem([
          {
            valueQuantity: {
              value: 6.5,
              unit: "percent",
              system: CodingSystem.ucum,
              code: "%",
            },
          },
        ]),
      ]),
      6.5,
    );
  });

  it("stores a pre-Grove HbA1c answer in % unchanged", async () => {
    await expectStored(
      preGroveQuestionnaireResponse("heartRisk", "r1", [
        hbA1cItem([{ valueQuantity: { value: 5.4, unit: "%" } }]),
      ]),
      5.4,
    );
  });

  it("treats integer, decimal and numeric string answers as %", async () => {
    for (const [answer, percent] of [
      [{ valueInteger: 7 }, 7],
      [{ valueDecimal: 6.5 }, 6.5],
      [{ valueString: "5.7" }, 5.7],
    ] as const) {
      await expectStored(
        preGroveQuestionnaireResponse("heartRisk", "r1", [hbA1cItem([answer])]),
        percent,
      );
    }
  });

  it("converts an HbA1c answer given in mmol/mol to %", async () => {
    await expectStored(
      groveQuestionnaireResponse("heartRisk", "r1", [
        hbA1cItem([
          {
            valueQuantity: {
              value: 48,
              unit: "millimole per mole",
              system: CodingSystem.ucum,
              code: "mmol/mol",
            },
          },
        ]),
      ]),
      // Offset formula, not a factor of 10.
      6.54,
    );
  });

  it("stores a response only once, and removes it when the response is deleted", async () => {
    const { service, handle, responses, entries } = makeService();
    const content = groveQuestionnaireResponse("heartRisk", "r1", [
      hbA1cItem([{ valueDecimal: 6.5 }]),
    ]);
    await handle("r1", content);
    await handle("r1", content);
    expect(entries()).to.have.length(1);

    await responses.doc("r1").delete();
    await service.handleDeletion(
      testUserId,
      questionnaireResponseDocument("r1", content),
    );
    expect(entries()).to.equal(undefined);
  });

  it("rethrows database errors", async () => {
    const service = new HeartRiskHbA1cParsingQuestionnaireResponseService({
      databaseService: {
        runTransaction: () => Promise.reject(new Error("Database error")),
      } as unknown as FirestoreService,
    });
    let thrown: unknown;
    try {
      await service.handle(
        testUserId,
        questionnaireResponseDocument(
          "r1",
          groveQuestionnaireResponse("heartRisk", "r1", [
            hbA1cItem([{ valueDecimal: 6.5 }]),
          ]),
        ),
        { isNew: true },
      );
    } catch (error) {
      thrown = error;
    }
    expect((thrown as Error).message).to.equal("Database error");
  });
});
