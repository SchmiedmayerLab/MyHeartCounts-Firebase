// This source file is part of the My Heart Counts Firebase open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
// SPDX-License-Identifier: MIT

import { expect } from "chai";
import { type Firestore } from "firebase-admin/firestore";
import { describe, it } from "mocha";
import {
  CodingSystem,
  fhirQuestionnaireResponseConverter,
  type FHIRQuestionnaireResponse,
} from "../../../models/index.js";
import { CollectionsService } from "../../../services/database/collections.js";
import { FirestoreService } from "../../../services/database/firestoreService.js";
import { DashboardEntryQuestionnaireResponseService } from "../../../services/questionnaireResponse/dashboardEntryService.js";
import {
  groveQuestionnaireResponse,
  questionnaireResponseDocument,
  testUserId,
} from "../../helpers/questionnaireResponses.js";
import { MockFirestore } from "../../mocks/firestore.js";

const healthKitSource = "com.apple.HealthKit";

// The generated questionnaires' answers, inside the section group Grove exports them in.
const entryResponse = (
  kind: string,
  id: string,
  items: Array<{ linkId: string; answer: unknown[] }>,
  date = "2026-08-31T23:30:00-07:00",
): FHIRQuestionnaireResponse =>
  groveQuestionnaireResponse(`dashboardEntry/${kind}`, id, [
    {
      linkId: "entry",
      item: [{ linkId: "date", answer: [{ valueDateTime: date }] }, ...items],
    },
  ]);

const quantity = (linkId: string, value: number, code: string) => ({
  linkId,
  answer: [
    { valueQuantity: { value, unit: code, system: CodingSystem.ucum, code } },
  ],
});

const coding = (linkId: string, code: string) => ({
  linkId,
  answer: [{ valueCoding: { code } }],
});

// The response as the app marks it when the participant deletes the entry.
const markedEnteredInError = (
  response: FHIRQuestionnaireResponse,
): FHIRQuestionnaireResponse =>
  fhirQuestionnaireResponseConverter.value.schema.parse({
    ...fhirQuestionnaireResponseConverter.value.encode(response),
    status: "entered-in-error",
  });

const makeService = () => {
  const firestore = new MockFirestore();
  const databaseService = new FirestoreService(
    firestore as unknown as Firestore,
  );
  const service = new DashboardEntryQuestionnaireResponseService({
    databaseService,
  });
  const statsDocument = (metric: string, month: string) =>
    firestore
      .doc(`users/${testUserId}/stats/${metric}/months/${month}`)
      .get()
      .data() as
      | { version: number; metric: string; samples: Record<string, unknown[]> }
      | undefined;
  const responses = new CollectionsService(
    firestore as unknown as Firestore,
  ).userQuestionnaireResponses(testUserId);
  // Writes the response, and handles the write event.
  const handle = async (id: string, content: FHIRQuestionnaireResponse) => {
    await responses.doc(id).set(content);
    return service.handle(
      testUserId,
      questionnaireResponseDocument(id, content),
      { isNew: true },
    );
  };
  // Deletes the response, and handles the deletion event.
  const handleDeletion = async (
    id: string,
    content: FHIRQuestionnaireResponse,
  ) => {
    await responses.doc(id).delete();
    return service.handleDeletion(
      testUserId,
      questionnaireResponseDocument(id, content),
    );
  };
  return {
    firestore,
    service,
    responses,
    statsDocument,
    handle,
    handleDeletion,
  };
};

describe("DashboardEntryQuestionnaireResponseService", () => {
  it("ignores other questionnaires", async () => {
    const { handle, statsDocument } = makeService();
    const handled = await handle(
      "r1",
      groveQuestionnaireResponse("heartRisk", "r1", [
        quantity("systolic", 120, "mm[Hg]"),
      ]),
    );
    expect(handled).to.equal(false);
    expect(statsDocument("blood-pressure", "2026-08")).to.equal(undefined);
  });

  it("stores blood pressure in the participant's local month, next to the HealthKit entries", async () => {
    const { firestore, handle, statsDocument } = makeService();
    const healthKitEntry = {
      date: "2026-08-10T08:41:00-07:00",
      unit: "mmHg",
      systolic: 121,
      diastolic: 79,
    };
    firestore.replaceAll({
      [`users/${testUserId}/stats/blood-pressure/months`]: {
        "2026-08": {
          version: 0,
          metric: "blood-pressure",
          samples: { [healthKitSource]: [healthKitEntry] },
        },
      },
    });
    const handled = await handle(
      "r1",
      entryResponse("bloodPressure", "r1", [
        quantity("systolic", 130, "mm[Hg]"),
        quantity("diastolic", 85, "mm[Hg]"),
      ]),
    );
    expect(handled).to.equal(true);
    // 23:30 on Aug 31 in UTC-7 is Sep 1 in UTC; the documents are organized by local calendar months.
    expect(statsDocument("blood-pressure", "2026-08")).to.deep.equal({
      version: 0,
      metric: "blood-pressure",
      samples: {
        [healthKitSource]: [healthKitEntry],
        questionnaire: [
          {
            date: "2026-08-31T23:30:00-07:00",
            unit: "mmHg",
            systolic: 130,
            diastolic: 85,
          },
        ],
      },
    });
    expect(statsDocument("blood-pressure", "2026-09")).to.equal(undefined);
  });

  it("stores a response only once, however often it is handled", async () => {
    const { handle, statsDocument } = makeService();
    const content = entryResponse("bloodPressure", "r1", [
      quantity("systolic", 130, "mm[Hg]"),
      quantity("diastolic", 85, "mm[Hg]"),
    ]);
    await handle("r1", content);
    await handle("r1", content);
    expect(
      statsDocument("blood-pressure", "2026-08")?.samples.questionnaire,
    ).to.have.length(1);
  });

  it("stores a blood glucose reading in mg/dL, with its meal time", async () => {
    const { handle, statsDocument } = makeService();
    await handle(
      "r1",
      entryResponse("bloodGlucose", "r1", [
        coding("glucose-kind", "reading"),
        quantity("glucose", 5.5, "mmol/L"),
        coding("meal-time", "beforeMeal"),
      ]),
    );
    const [entry] = statsDocument("blood-glucose", "2026-08")?.samples
      .questionnaire as Array<Record<string, unknown>>;
    expect(entry.unit).to.equal("mg/dL");
    expect(entry.value).to.be.closeTo(99.09, 0.01);
    expect(entry.userEntered).to.equal(true);
    expect(entry.mealTime).to.equal("beforeMeal");
  });

  it("stores an HbA1c value in %", async () => {
    const { handle, statsDocument } = makeService();
    await handle(
      "r1",
      entryResponse("bloodGlucose", "r1", [
        coding("glucose-kind", "hba1c"),
        quantity("hba1c", 48, "mmol/mol"),
      ]),
    );
    const [entry] = statsDocument("hba1c", "2026-08")?.samples
      .questionnaire as Array<Record<string, unknown>>;
    expect(
      Object.keys(entry).sort((lhs, rhs) => lhs.localeCompare(rhs)),
    ).to.deep.equal(["date", "unit", "value"]);
    expect(entry.date).to.equal("2026-08-31T23:30:00-07:00");
    expect(entry.unit).to.equal("%");
    // Offset formula, not a factor of 10.
    expect(entry.value).to.be.closeTo(6.54, 0.01);
    expect(statsDocument("blood-glucose", "2026-08")).to.equal(undefined);
  });

  it("stores weight, height, and the BMI they amount to", async () => {
    const { handle, statsDocument } = makeService();
    await handle(
      "r1",
      entryResponse("bodyMassIndex", "r1", [
        coding("bmi-input-mode", "weightAndHeight"),
        quantity("weight", 147.7, "[lb_av]"),
        quantity("height-feet", 6, "[ft_i]"),
        quantity("height-inches", 1, "[in_i]"),
      ]),
    );
    const value = (metric: string) =>
      (
        statsDocument(metric, "2026-08")?.samples.questionnaire as Array<{
          value: number;
          unit: string;
        }>
      )[0];
    expect(value("weight").unit).to.equal("kg");
    expect(value("weight").value).to.be.closeTo(67.0, 0.01);
    expect(value("height").unit).to.equal("cm");
    expect(value("height").value).to.be.closeTo(185.42, 0.01);
    expect(value("bmi").unit).to.equal("count");
    expect(value("bmi").value).to.be.closeTo(19.49, 0.01);
  });

  it("stores no weight, height, or BMI for a height of 0", async () => {
    const { handle, statsDocument } = makeService();
    await handle(
      "r1",
      entryResponse("bodyMassIndex", "r1", [
        coding("bmi-input-mode", "weightAndHeight"),
        quantity("weight", 70, "kg"),
        quantity("height", 0, "cm"),
      ]),
    );
    for (const metric of ["bmi", "weight", "height"]) {
      expect(statsDocument(metric, "2026-08")).to.equal(undefined);
    }
  });

  it("stores a BMI entered directly", async () => {
    const { handle, statsDocument } = makeService();
    await handle(
      "r1",
      entryResponse("bodyMassIndex", "r1", [
        coding("bmi-input-mode", "bmi"),
        { linkId: "bmi", answer: [{ valueDecimal: 23 }] },
      ]),
    );
    expect(
      statsDocument("bmi", "2026-08")?.samples.questionnaire,
    ).to.deep.equal([
      { date: "2026-08-31T23:30:00-07:00", unit: "count", value: 23 },
    ]);
    expect(statsDocument("weight", "2026-08")).to.equal(undefined);
  });

  it("stores LDL cholesterol in mg/dL", async () => {
    const { handle, statsDocument } = makeService();
    await handle(
      "r1",
      entryResponse("bloodLipids", "r1", [quantity("ldl", 3, "mmol/L")]),
    );
    const [entry] = statsDocument("ldl-cholesterol", "2026-08")?.samples
      .questionnaire as Array<Record<string, unknown>>;
    expect(
      Object.keys(entry).sort((lhs, rhs) => lhs.localeCompare(rhs)),
    ).to.deep.equal(["date", "unit", "value"]);
    expect(entry.unit).to.equal("mg/dL");
    expect(entry.value).to.be.closeTo(116.01, 0.01);
  });

  it("ignores values in units it doesn't know", async () => {
    const { handle, statsDocument } = makeService();
    await handle(
      "r1",
      entryResponse("bloodPressure", "r1", [
        quantity("systolic", 16, "kPa"),
        quantity("diastolic", 11, "kPa"),
      ]),
    );
    expect(statsDocument("blood-pressure", "2026-08")).to.equal(undefined);
  });

  it("removes what it extracted when the response is deleted", async () => {
    const { firestore, handle, handleDeletion, statsDocument } = makeService();
    const healthKitEntry = {
      date: "2026-08-10T08:41:00-07:00",
      unit: "kg",
      value: 72.5,
    };
    firestore.replaceAll({
      [`users/${testUserId}/stats/weight/months`]: {
        "2026-08": {
          version: 0,
          metric: "weight",
          samples: { [healthKitSource]: [healthKitEntry] },
        },
      },
    });
    const bmi = entryResponse("bodyMassIndex", "r1", [
      coding("bmi-input-mode", "weightAndHeight"),
      quantity("weight", 70, "kg"),
      quantity("height", 180, "cm"),
    ]);
    const ldl = entryResponse("bloodLipids", "r2", [
      quantity("ldl", 120, "mg/dL"),
    ]);
    await handle("r1", bmi);
    await handle("r2", ldl);
    expect(
      statsDocument("ldl-cholesterol", "2026-08")?.samples.questionnaire,
    ).to.have.length(1);

    expect(await handleDeletion("r1", bmi)).to.equal(true);
    expect(await handleDeletion("r2", ldl)).to.equal(true);
    expect(statsDocument("weight", "2026-08")?.samples).to.deep.equal({
      [healthKitSource]: [healthKitEntry],
    });
    expect(statsDocument("bmi", "2026-08")?.samples).to.deep.equal({});
    expect(statsDocument("ldl-cholesterol", "2026-08")?.samples).to.deep.equal(
      {},
    );
  });

  it("restores nothing when a deleted response's write event arrives again", async () => {
    const { service, handle, handleDeletion, statsDocument } = makeService();
    const bloodPressure = entryResponse("bloodPressure", "r1", [
      quantity("systolic", 130, "mm[Hg]"),
      quantity("diastolic", 85, "mm[Hg]"),
    ]);
    const ldl = entryResponse("bloodLipids", "r2", [
      quantity("ldl", 120, "mg/dL"),
    ]);
    await handle("r1", bloodPressure);
    await handle("r2", ldl);
    await handleDeletion("r1", bloodPressure);
    await handleDeletion("r2", ldl);
    // Firestore may deliver a trigger event late, or more than once.
    await service.handle(
      testUserId,
      questionnaireResponseDocument("r1", bloodPressure),
      { isNew: true },
    );
    await service.handle(testUserId, questionnaireResponseDocument("r2", ldl), {
      isNew: true,
    });
    expect(statsDocument("blood-pressure", "2026-08")?.samples).to.deep.equal(
      {},
    );
    expect(statsDocument("ldl-cholesterol", "2026-08")?.samples).to.deep.equal(
      {},
    );
  });

  it("removes what it extracted when the response is marked entered-in-error", async () => {
    const { service, responses, handle, statsDocument } = makeService();
    const bloodPressure = entryResponse("bloodPressure", "r1", [
      quantity("systolic", 130, "mm[Hg]"),
      quantity("diastolic", 85, "mm[Hg]"),
    ]);
    const ldl = entryResponse("bloodLipids", "r2", [
      quantity("ldl", 120, "mg/dL"),
    ]);
    await handle("r1", bloodPressure);
    await handle("r2", ldl);
    expect(
      statsDocument("ldl-cholesterol", "2026-08")?.samples.questionnaire,
    ).to.have.length(1);

    for (const [id, response] of [
      ["r1", bloodPressure],
      ["r2", ldl],
    ] as const) {
      const marked = markedEnteredInError(response);
      await responses.doc(id).set(marked);
      expect(
        await service.handle(
          testUserId,
          questionnaireResponseDocument(id, marked),
          {
            isNew: false,
            previous: questionnaireResponseDocument(id, response),
          },
        ),
      ).to.equal(true);
      // the first write's event, delivered late, doesn't bring the entry back
      await service.handle(
        testUserId,
        questionnaireResponseDocument(id, response),
        { isNew: true },
      );
    }
    expect(statsDocument("blood-pressure", "2026-08")?.samples).to.deep.equal(
      {},
    );
    expect(statsDocument("ldl-cholesterol", "2026-08")?.samples).to.deep.equal(
      {},
    );
    // the response stays, as the record of what the participant entered
    const stored = await responses.doc("r1").get();
    expect(stored.data()?.status).to.equal("entered-in-error");
  });

  it("replaces what it extracted when a response is rewritten with other answers", async () => {
    const { service, responses, statsDocument } = makeService();
    const before = entryResponse("bloodPressure", "r1", [
      quantity("systolic", 130, "mm[Hg]"),
      quantity("diastolic", 85, "mm[Hg]"),
    ]);
    const after = entryResponse("bloodPressure", "r1", [
      quantity("systolic", 125, "mm[Hg]"),
      quantity("diastolic", 80, "mm[Hg]"),
    ]);
    await responses.doc("r1").set(before);
    await service.handle(
      testUserId,
      questionnaireResponseDocument("r1", before),
      { isNew: true },
    );
    await responses.doc("r1").set(after);
    await service.handle(
      testUserId,
      questionnaireResponseDocument("r1", after),
      { isNew: false, previous: questionnaireResponseDocument("r1", before) },
    );
    // the first write's event, delivered late, doesn't bring the old answers back
    await service.handle(
      testUserId,
      questionnaireResponseDocument("r1", before),
      { isNew: true },
    );
    expect(
      statsDocument("blood-pressure", "2026-08")?.samples.questionnaire,
    ).to.deep.equal([
      {
        date: "2026-08-31T23:30:00-07:00",
        unit: "mmHg",
        systolic: 125,
        diastolic: 80,
      },
    ]);
  });

  it("removes what it extracted when a response is rewritten into another questionnaire", async () => {
    const { service, responses, statsDocument } = makeService();
    const before = entryResponse("bloodPressure", "r1", [
      quantity("systolic", 130, "mm[Hg]"),
      quantity("diastolic", 85, "mm[Hg]"),
    ]);
    const after = groveQuestionnaireResponse("heartRisk", "r1", [
      quantity("systolic", 120, "mm[Hg]"),
    ]);
    await responses.doc("r1").set(before);
    await service.handle(
      testUserId,
      questionnaireResponseDocument("r1", before),
      { isNew: true },
    );
    await responses.doc("r1").set(after);
    const handled = await service.handle(
      testUserId,
      questionnaireResponseDocument("r1", after),
      { isNew: false, previous: questionnaireResponseDocument("r1", before) },
    );
    expect(handled).to.equal(true);
    expect(
      statsDocument("blood-pressure", "2026-08")?.samples.questionnaire,
    ).to.equal(undefined);
  });
});
