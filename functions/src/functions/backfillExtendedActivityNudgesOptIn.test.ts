// This source file is part of the My Heart Counts Firebase open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
// SPDX-License-Identifier: MIT

import { expect } from "chai";
import { type ScheduledEvent } from "firebase-functions/v2/scheduler";
import { it } from "mocha";
import { describeWithEmulators } from "../tests/functions/testEnvironment.js";
import {
  backfillExtendedActivityNudgesOptIn,
  backfillExtendedActivityNudgesOptInScheduled,
} from "./backfillExtendedActivityNudgesOptIn.js";

describeWithEmulators(
  "function: backfillExtendedActivityNudgesOptIn",
  (env) => {
    const users = () => env.firestore.collection("users");

    const optIns = async () =>
      Object.fromEntries(
        (await users().get()).docs.map((doc) => [
          doc.id,
          doc.get("extendedActivityNudgesOptIn") as unknown,
        ]),
      );

    it("opts in users without a value and keeps explicit choices", async () => {
      await users().doc("missing").set({ language: "en" });
      await users()
        .doc("opted-out")
        .set({ extendedActivityNudgesOptIn: false });
      await users().doc("opted-in").set({ extendedActivityNudgesOptIn: true });

      await backfillExtendedActivityNudgesOptIn();

      expect(await optIns()).to.deep.equal({
        missing: true,
        "opted-in": true,
        "opted-out": false,
      });
      expect((await users().doc("missing").get()).get("language")).to.equal(
        "en",
      );
    });

    it("updates more users than fit into one batch", async () => {
      const count = 401;
      const writer = env.firestore.bulkWriter();
      for (let index = 0; index < count; index++) {
        void writer.set(users().doc(`user-${index}`), {});
      }
      await writer.close();

      await backfillExtendedActivityNudgesOptIn();

      const values = Object.values(await optIns());
      expect(values).to.have.length(count);
      expect(values.every((value) => value === true)).to.equal(true);
    });

    it("runs the backfill on schedule", async () => {
      await users().doc("missing").set({});

      await backfillExtendedActivityNudgesOptInScheduled.run(
        {} as ScheduledEvent,
      );

      expect(await optIns()).to.deep.equal({ missing: true });
    });
  },
);
