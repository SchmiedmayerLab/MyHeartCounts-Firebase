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
  heartRiskLdlLinkId,
  HeartRiskLdlParsingQuestionnaireResponseService,
} from "../../../services/questionnaireResponse/heartRiskLdlParsingService.js";
import {
  groveQuestionnaireResponse,
  preGroveQuestionnaireResponse,
  questionnaireResponseDocument,
  testUserId,
} from "../../helpers/questionnaireResponses.js";
import { MockFirestore } from "../../mocks/firestore.js";

const ldlItem = (answer: unknown) => ({ linkId: heartRiskLdlLinkId, answer });

const ucumQuantity = (value: number, code: string, unit: string) => ({
  valueQuantity: { value, unit, system: CodingSystem.ucum, code },
});

const makeService = () => {
  const firestore = new MockFirestore();
  const databaseService = new FirestoreService(
    firestore as unknown as Firestore,
  );
  const service = new HeartRiskLdlParsingQuestionnaireResponseService({
    databaseService,
  });
  const responses = new CollectionsService(
    firestore as unknown as Firestore,
  ).userQuestionnaireResponses(testUserId);
  const document = () =>
    firestore
      .doc(`users/${testUserId}/stats/ldl-cholesterol/months/2026-08`)
      .get()
      .data() as { samples: Record<string, unknown[]> } | undefined;
  // The `questionnaire` entries of the August 2026 `ldl-cholesterol` stats document.
  const entries = () => document()?.samples.questionnaire;
  // Writes the response, and handles the write event.
  const handle = async (id: string, content: FHIRQuestionnaireResponse) => {
    await responses.doc(id).set(content);
    return service.handle(
      testUserId,
      questionnaireResponseDocument(id, content),
      { isNew: true },
    );
  };
  return { firestore, service, responses, document, entries, handle };
};

// The entry an answer is stored as, authored at 2026-08-28T15:32:00Z.
const expectStored = async (
  content: FHIRQuestionnaireResponse,
  milligramsPerDeciliter: number,
) => {
  const { handle, entries } = makeService();
  expect(await handle("r1", content)).to.equal(true);
  const stored = entries() as Array<Record<string, unknown>>;
  expect(stored).to.have.length(1);
  expect(
    Object.keys(stored[0]).sort((lhs, rhs) => lhs.localeCompare(rhs)),
  ).to.deep.equal(["date", "unit", "value"]);
  expect(stored[0].date).to.equal("2026-08-28T15:32:00+00:00");
  expect(stored[0].unit).to.equal("mg/dL");
  expect(stored[0].value).to.be.closeTo(milligramsPerDeciliter, 1e-9);
};

const expectNothingStored = async (content: FHIRQuestionnaireResponse) => {
  const { handle, entries } = makeService();
  await handle("r1", content);
  expect(entries()).to.equal(undefined);
};

describe("HeartRiskLdlParsingQuestionnaireResponseService", () => {
  it("ignores other questionnaires", async () => {
    const { handle, entries } = makeService();
    expect(
      await handle(
        "r1",
        groveQuestionnaireResponse("who5", "r1", [
          ldlItem([{ valueDecimal: 120 }]),
        ]),
      ),
    ).to.equal(false);
    expect(entries()).to.equal(undefined);
  });

  it("stores nothing for a response without an LDL answer", async () => {
    await expectNothingStored(
      groveQuestionnaireResponse("heartRisk", "r1", [ldlItem([])]),
    );
    await expectNothingStored(
      groveQuestionnaireResponse("heartRisk", "r1", []),
    );
  });

  it("stores nothing for a non-numeric LDL answer", async () => {
    await expectNothingStored(
      groveQuestionnaireResponse("heartRisk", "r1", [
        ldlItem([{ valueString: "not a number" }]),
      ]),
    );
    await expectNothingStored(
      groveQuestionnaireResponse("heartRisk", "r1", [
        ldlItem([{ valueBoolean: true }]),
      ]),
    );
  });

  it("stores a Grove LDL answer in mg/dL", async () => {
    await expectStored(
      groveQuestionnaireResponse("heartRisk", "r1", [
        ldlItem([ucumQuantity(132, "mg/dL", "milligram per deciliter")]),
      ]),
      132,
    );
  });

  it("stores a pre-Grove LDL answer in mg/dL", async () => {
    await expectStored(
      preGroveQuestionnaireResponse("heartRisk", "r1", [
        ldlItem([{ valueQuantity: { value: 118, unit: "mg/dL" } }]),
      ]),
      118,
    );
  });

  it("treats integer, decimal and numeric string answers, and unknown units, as mg/dL", async () => {
    for (const [answer, value] of [
      [{ valueInteger: 130 }, 130],
      [{ valueDecimal: 128.5 }, 128.5],
      [{ valueString: "125" }, 125],
      [{ valueQuantity: { value: 140, unit: "mg/dl" } }, 140],
    ] as const) {
      await expectStored(
        preGroveQuestionnaireResponse("heartRisk", "r1", [ldlItem([answer])]),
        value,
      );
    }
  });

  it("converts an LDL answer given in mmol/L to mg/dL", async () => {
    await expectStored(
      groveQuestionnaireResponse("heartRisk", "r1", [
        ldlItem([ucumQuantity(3, "mmol/L", "millimole per litre")]),
      ]),
      3 * 38.67,
    );
  });

  it("stores a response only once, however often it is handled", async () => {
    const { handle, entries } = makeService();
    const content = groveQuestionnaireResponse("heartRisk", "r1", [
      ldlItem([{ valueDecimal: 120 }]),
    ]);
    await handle("r1", content);
    await handle("r1", content);
    expect(entries()).to.have.length(1);
  });

  it("keeps the other sources' entries, and removes its own when the response is deleted", async () => {
    const { firestore, service, handle, responses, document } = makeService();
    const legacyEntry = {
      date: "2026-08-02T09:00:00-07:00",
      unit: "mg/dL",
      value: 140,
    };
    firestore.replaceAll({
      [`users/${testUserId}/stats/ldl-cholesterol/months`]: {
        "2026-08": {
          version: 0,
          metric: "ldl-cholesterol",
          samples: { "legacy-observation": [legacyEntry] },
        },
      },
    });
    const content = groveQuestionnaireResponse("heartRisk", "r1", [
      ldlItem([{ valueDecimal: 120 }]),
    ]);
    await handle("r1", content);
    expect(document()?.samples["legacy-observation"]).to.deep.equal([
      legacyEntry,
    ]);
    expect(document()?.samples.questionnaire).to.have.length(1);

    await responses.doc("r1").delete();
    expect(
      await service.handleDeletion(
        testUserId,
        questionnaireResponseDocument("r1", content),
      ),
    ).to.equal(true);
    expect(document()?.samples).to.deep.equal({
      "legacy-observation": [legacyEntry],
    });
  });

  it("rethrows database errors", async () => {
    const service = new HeartRiskLdlParsingQuestionnaireResponseService({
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
            ldlItem([{ valueDecimal: 120 }]),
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
