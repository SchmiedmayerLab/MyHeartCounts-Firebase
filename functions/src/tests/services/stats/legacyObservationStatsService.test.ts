// This source file is part of the My Heart Counts Firebase open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
// SPDX-License-Identifier: MIT

import { expect } from "chai";
import { type Firestore } from "firebase-admin/firestore";
import { describe, it } from "mocha";
import { FirestoreService } from "../../../services/database/firestoreService.js";
import {
  legacyLabObservationCollections,
  LegacyObservationStatsService,
} from "../../../services/stats/legacyObservationStatsService.js";
import { testUserId } from "../../helpers/questionnaireResponses.js";
import { MockFirestore } from "../../mocks/firestore.js";
import {
  appHbA1cObservation,
  appLdlObservation,
  hbA1cCollection,
  ldlCollection,
  legacyAppLdlObservation,
  serverObservation,
} from "./legacyObservations.js";

const [ldl, hbA1c] = legacyLabObservationCollections;

const makeService = () => {
  const firestore = new MockFirestore();
  const service = new LegacyObservationStatsService({
    databaseService: new FirestoreService(firestore as unknown as Firestore),
  });
  const write = (collection: string, id: string, data: unknown) =>
    firestore.doc(`users/${testUserId}/${collection}/${id}`).set(data);
  const samples = (metric: string, month: string) =>
    (
      firestore
        .doc(`users/${testUserId}/stats/${metric}/months/${month}`)
        .get()
        .data() as
        | { version: number; metric: string; samples: Record<string, unknown> }
        | undefined
    )?.samples;
  return { firestore, service, write, samples };
};

describe("LegacyObservationStatsService", () => {
  it("covers the two collections app versions write LDL cholesterol and HbA1c values into", () => {
    expect(legacyLabObservationCollections.map((c) => c.name)).to.deep.equal([
      ldlCollection,
      hbA1cCollection,
    ]);
  });

  it("mirrors an LDL observation the app wrote, in the participant's local month", async () => {
    const { service, write, samples } = makeService();
    write(ldlCollection, "o1", appLdlObservation(140));
    expect(await service.reconcile(testUserId, ldl, "o1", [])).to.equal(
      "mirrored",
    );
    // 23:30 on Aug 31 in UTC-7 is Sep 1 in UTC.
    expect(samples("ldl-cholesterol", "2026-08")).to.deep.equal({
      "legacy-observation": [
        { date: "2026-08-31T23:30:00-07:00", unit: "mg/dL", value: 140 },
      ],
    });
  });

  it("reads 4.0.x's LDL observations, which carry the LOINC code in the quantity", async () => {
    const { service, write, samples } = makeService();
    write(ldlCollection, "o1", legacyAppLdlObservation(150));
    await service.reconcile(testUserId, ldl, "o1", []);
    expect(samples("ldl-cholesterol", "2026-07")).to.deep.equal({
      "legacy-observation": [
        { date: "2026-07-04T10:00:00+02:00", unit: "mg/dL", value: 150 },
      ],
    });
  });

  it("mirrors an HbA1c observation the app wrote, in %", async () => {
    const { service, write, samples } = makeService();
    write(hbA1cCollection, "o1", appHbA1cObservation(6.5));
    await service.reconcile(testUserId, hbA1c, "o1", []);
    expect(samples("hba1c", "2026-08")).to.deep.equal({
      "legacy-observation": [
        { date: "2026-08-15T08:00:00-07:00", unit: "%", value: 6.5 },
      ],
    });
  });

  it("skips observations the server derived from a questionnaire response", async () => {
    const { service, write, samples } = makeService();
    write(ldlCollection, "o1", serverObservation(132, "mg/dL", "r1"));
    expect(await service.reconcile(testUserId, ldl, "o1", [])).to.equal(
      "skipped",
    );
    expect(samples("ldl-cholesterol", "2026-08")).to.equal(undefined);
  });

  it("stores an observation once, however often it is mirrored, and follows a rewrite", async () => {
    const { service, write, samples } = makeService();
    const before = appLdlObservation(140);
    write(ldlCollection, "o1", before);
    await service.reconcile(testUserId, ldl, "o1", [before]);
    await service.reconcile(testUserId, ldl, "o1", [before]);
    const after = appLdlObservation(125);
    write(ldlCollection, "o1", after);
    await service.reconcile(testUserId, ldl, "o1", [before, after]);
    expect(samples("ldl-cholesterol", "2026-08")).to.deep.equal({
      "legacy-observation": [
        { date: "2026-08-31T23:30:00-07:00", unit: "mg/dL", value: 125 },
      ],
    });
  });

  it("keeps the entry of a deleted observation", async () => {
    const { firestore, service, write, samples } = makeService();
    const observation = appLdlObservation(140);
    write(ldlCollection, "o1", observation);
    await service.reconcile(testUserId, ldl, "o1", [observation]);
    firestore.doc(`users/${testUserId}/${ldlCollection}/o1`).delete();
    expect(
      await service.reconcile(testUserId, ldl, "o1", [observation]),
    ).to.equal("missing");
    expect(
      samples("ldl-cholesterol", "2026-08")?.["legacy-observation"],
    ).to.have.length(1);
  });
});
