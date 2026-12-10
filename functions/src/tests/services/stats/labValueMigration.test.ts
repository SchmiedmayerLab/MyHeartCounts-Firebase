// This source file is part of the My Heart Counts Firebase open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
// SPDX-License-Identifier: MIT

import { expect } from "chai";
import { type Firestore } from "firebase-admin/firestore";
import { describe, it } from "mocha";
import { CollectionsService } from "../../../services/database/collections.js";
import { FirestoreService } from "../../../services/database/firestoreService.js";
import { heartRiskHbA1cLinkId } from "../../../services/questionnaireResponse/heartRiskHbA1cParsingService.js";
import { heartRiskLdlLinkId } from "../../../services/questionnaireResponse/heartRiskLdlParsingService.js";
import { LabValueMigration } from "../../../services/stats/labValueMigration.js";
import {
  groveQuestionnaireResponse,
  testUserId,
} from "../../helpers/questionnaireResponses.js";
import { MockFirestore } from "../../mocks/firestore.js";
import {
  appLdlObservation,
  hbA1cCollection,
  ldlCollection,
  serverObservation,
} from "./legacyObservations.js";

// A participant with a HeartRisk response (r1), the observations an earlier server version derived from it, an
// observation derived from a response that was deleted since (r0), one LDL value the app wrote itself, and one
// observation without a readable value.
const makeMigration = async () => {
  const firestore = new MockFirestore();
  const migration = new LabValueMigration({
    databaseService: new FirestoreService(firestore as unknown as Firestore),
  });
  await new CollectionsService(firestore as unknown as Firestore)
    .userQuestionnaireResponses(testUserId)
    .doc("r1")
    .set(
      groveQuestionnaireResponse("heartRisk", "r1", [
        { linkId: heartRiskLdlLinkId, answer: [{ valueDecimal: 132 }] },
        { linkId: heartRiskHbA1cLinkId, answer: [{ valueDecimal: 6.5 }] },
      ]),
    );
  await new CollectionsService(firestore as unknown as Firestore)
    .userQuestionnaireResponses(testUserId)
    .doc("w1")
    .set(groveQuestionnaireResponse("who5", "w1", []));
  const write = (collection: string, id: string, data: unknown) =>
    firestore.doc(`users/${testUserId}/${collection}/${id}`).set(data);
  write(ldlCollection, "s1", serverObservation(132, "mg/dL", "r1"));
  write(ldlCollection, "s1-duplicate", serverObservation(132, "mg/dL", "r1"));
  write(ldlCollection, "s0", serverObservation(180, "mg/dL", "r0"));
  write(hbA1cCollection, "s2", serverObservation(6.5, "%", "r1"));
  write(ldlCollection, "a1", appLdlObservation(140));
  write(ldlCollection, "x1", { resourceType: "Observation" });
  const samples = (metric: string, month: string) =>
    (
      firestore
        .doc(`users/${testUserId}/stats/${metric}/months/${month}`)
        .get()
        .data() as { samples: Record<string, unknown> } | undefined
    )?.samples;
  const observationIds = (collection: string) =>
    Array.from(
      firestore.collections.get(`users/${testUserId}/${collection}`)?.keys() ??
        [],
    ).sort((lhs, rhs) => lhs.localeCompare(rhs));
  return { migration, samples, observationIds };
};

describe("LabValueMigration", () => {
  it("moves the values into the stats documents, and keeps the observations", async () => {
    const { migration, samples, observationIds } = await makeMigration();
    const report = await migration.migrateUser(testUserId, {
      apply: true,
      deleteObservations: false,
    });
    expect(report).to.deep.equal({
      responses: 1,
      failedResponses: 0,
      appWrittenObservations: 1,
      serverDerivedObservations: 4,
      unreadableObservations: 1,
      deletedObservations: 0,
    });
    expect(samples("ldl-cholesterol", "2026-08")).to.deep.equal({
      questionnaire: [
        { date: "2026-08-28T15:32:00+00:00", unit: "mg/dL", value: 132 },
      ],
      "legacy-observation": [
        { date: "2026-08-31T23:30:00-07:00", unit: "mg/dL", value: 140 },
      ],
    });
    expect(samples("hba1c", "2026-08")).to.deep.equal({
      questionnaire: [
        { date: "2026-08-28T15:32:00+00:00", unit: "%", value: 6.5 },
      ],
    });
    expect(observationIds(ldlCollection)).to.have.length(5);
  });

  it("writes nothing in a dry run", async () => {
    const { migration, samples, observationIds } = await makeMigration();
    const report = await migration.migrateUser(testUserId, {
      apply: false,
      deleteObservations: true,
    });
    expect(report.responses).to.equal(1);
    expect(report.deletedObservations).to.equal(5);
    expect(samples("ldl-cholesterol", "2026-08")).to.equal(undefined);
    expect(observationIds(ldlCollection)).to.have.length(5);
  });

  it("changes nothing when run again", async () => {
    const { migration, samples } = await makeMigration();
    const options = { apply: true, deleteObservations: false };
    await migration.migrateUser(testUserId, options);
    const first = samples("ldl-cholesterol", "2026-08");
    await migration.migrateUser(testUserId, options);
    expect(samples("ldl-cholesterol", "2026-08")).to.deep.equal(first);
  });

  it("deletes the migrated observations, and keeps the unreadable one", async () => {
    const { migration, samples, observationIds } = await makeMigration();
    const report = await migration.migrateUser(testUserId, {
      apply: true,
      deleteObservations: true,
    });
    expect(report.deletedObservations).to.equal(5);
    expect(observationIds(ldlCollection)).to.deep.equal(["x1"]);
    expect(observationIds(hbA1cCollection)).to.deep.equal([]);
    expect(
      samples("ldl-cholesterol", "2026-08")?.["legacy-observation"],
    ).to.have.length(1);
  });
});
