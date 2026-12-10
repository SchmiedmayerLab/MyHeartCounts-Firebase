// This source file is part of the My Heart Counts Firebase open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
// SPDX-License-Identifier: MIT

import { expect } from "chai";
import { it } from "mocha";
import { describeWithEmulators } from "../tests/functions/testEnvironment.js";
import {
  appLdlObservation,
  ldlCollection,
  serverObservation,
} from "../tests/services/stats/legacyObservations.js";
import { onUserLegacyLdlObservationWritten } from "./onUserLegacyLabObservationWritten.js";

describeWithEmulators("function: onUserLegacyLdlObservationWritten", (env) => {
  const userId = "legacy-observation-user";
  const observationId = "o1";
  const path = `users/${userId}/${ldlCollection}/${observationId}`;
  const statsPath = `users/${userId}/stats/ldl-cholesterol/months/2026-08`;

  const trigger = async (
    before: Record<string, unknown> | undefined,
    after: Record<string, unknown> | undefined,
  ) => {
    if (after !== undefined) {
      await env.firestore.doc(path).set(after);
    } else {
      await env.firestore.doc(path).delete();
    }
    const wrapped = env.wrapTrigger(onUserLegacyLdlObservationWritten);
    await wrapped({
      params: { userId, observationId },
      data: env.createChange(path, before, after),
    });
  };

  it("mirrors an LDL value an old app version wrote, and keeps it when the observation is deleted", async () => {
    const observation = appLdlObservation(140);
    await trigger(undefined, observation);
    const expected = {
      "legacy-observation": [
        { date: "2026-08-31T23:30:00-07:00", unit: "mg/dL", value: 140 },
      ],
    };
    expect(
      (await env.firestore.doc(statsPath).get()).get("samples"),
    ).to.deep.equal(expected);

    await trigger(observation, undefined);
    expect(
      (await env.firestore.doc(statsPath).get()).get("samples"),
    ).to.deep.equal(expected);
  });

  it("leaves an observation the server derived from a questionnaire response to the response's extraction", async () => {
    await trigger(undefined, serverObservation(132, "mg/dL", "r1"));
    expect((await env.firestore.doc(statsPath).get()).exists).to.equal(false);
  });
});
