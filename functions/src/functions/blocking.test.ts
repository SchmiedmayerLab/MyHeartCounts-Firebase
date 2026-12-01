// This source file is part of the My Heart Counts Firebase open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
// SPDX-License-Identifier: MIT

import { expect } from "chai";
import { https } from "firebase-functions";
import { type AuthBlockingEvent } from "firebase-functions/v2/identity";
import { it } from "mocha";
import { describeWithEmulators } from "../tests/functions/testEnvironment.js";
import {
  beforeUserCreatedFunction,
  beforeUserSignedInFunction,
} from "./blocking.js";

type BlockingHandler = (event: AuthBlockingEvent) => Promise<unknown>;
// BlockingFunction's type omits the raw handler firebase-functions exposes as `run`.
const beforeUserCreated = (
  beforeUserCreatedFunction as unknown as { run: BlockingHandler }
).run;
const beforeUserSignedIn = (
  beforeUserSignedInFunction as unknown as { run: BlockingHandler }
).run;

const blockingEvent = (
  data: AuthBlockingEvent["data"],
  credential?: AuthBlockingEvent["credential"],
) => ({ data, credential }) as AuthBlockingEvent;

const expectHttpsError = async (promise: Promise<unknown>, code: string) => {
  try {
    await promise;
    expect.fail("expected an HttpsError");
  } catch (error) {
    expect(error).to.be.instanceOf(https.HttpsError);
    expect((error as https.HttpsError).code).to.equal(code);
  }
};

describeWithEmulators("function: blocking", (env) => {
  describe("beforeUserCreated", () => {
    it("rejects sign-ups without an email address", async () => {
      await expectHttpsError(
        beforeUserCreated(
          blockingEvent({ uid: "no-email" } as AuthBlockingEvent["data"]),
        ),
        "invalid-argument",
      );
      const userDoc = await env.collections.users.doc("no-email").get();
      expect(userDoc.exists).to.equal(false);
    });

    it("rejects events without user data", async () => {
      await expectHttpsError(
        beforeUserCreated(blockingEvent(undefined)),
        "invalid-argument",
      );
    });

    it("enrolls a new email user and stores their claims in auth", async () => {
      const { uid } = await env.auth.createUser({
        email: "new@example.com",
      });

      const result = await beforeUserCreated(
        blockingEvent({
          uid,
          email: "new@example.com",
        } as AuthBlockingEvent["data"]),
      );

      expect(result).to.deep.equal({ customClaims: {} });
      const user = (await env.collections.users.doc(uid).get()).data();
      expect(user?.disabled).to.equal(false);
      expect(user?.extendedActivityNudgesOptIn).to.equal(true);
      expect(user?.participantGroup).to.be.oneOf([1, 2]);
      const authUser = await env.auth.getUser(uid);
      expect(authUser.customClaims).to.deep.equal({ disabled: false });
    });

    it("enrolls single sign-on users before their auth record exists", async () => {
      const result = await beforeUserCreated(
        blockingEvent(
          {
            uid: "sso-user",
            email: "sso@example.com",
          } as AuthBlockingEvent["data"],
          { providerId: "apple.com" } as AuthBlockingEvent["credential"],
        ),
      );

      expect(result).to.deep.equal({ customClaims: {} });
      const userDoc = await env.collections.users.doc("sso-user").get();
      expect(userDoc.exists).to.equal(true);
    });

    it("still allows sign-up without overwriting an existing user document", async () => {
      const uid = await env.createUser({
        email: "existing@example.com",
        disabled: true,
      });

      const result = await beforeUserCreated(
        blockingEvent({
          uid,
          email: "existing@example.com",
        } as AuthBlockingEvent["data"]),
      );

      expect(result).to.deep.equal({ customClaims: {} });
      const user = (await env.collections.users.doc(uid).get()).data();
      expect(user?.disabled).to.equal(true);
    });
  });

  describe("beforeUserSignedIn", () => {
    it("passes the stored claims of a disabled user into the session", async () => {
      const uid = await env.createUser({
        email: "disabled@example.com",
        disabled: true,
      });

      const result = await beforeUserSignedIn(
        blockingEvent({ uid } as AuthBlockingEvent["data"]),
      );

      expect(result).to.deep.equal({
        customClaims: { disabled: true },
        sessionClaims: { disabled: true },
      });
    });

    it("returns empty claims for users without a user document", async () => {
      const result = await beforeUserSignedIn(
        blockingEvent({ uid: "unknown" } as AuthBlockingEvent["data"]),
      );

      expect(result).to.deep.equal({ customClaims: {} });
    });

    it("rejects events without user data", async () => {
      await expectHttpsError(
        beforeUserSignedIn(blockingEvent(undefined)),
        "invalid-argument",
      );
    });
  });
});
