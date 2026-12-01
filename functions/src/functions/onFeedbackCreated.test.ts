// This source file is part of the My Heart Counts Firebase open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
// SPDX-License-Identifier: MIT

import { expect } from "chai";
import { Timestamp } from "firebase-admin/firestore";
import { describe, it } from "mocha";
import { describeWithEmulators } from "../tests/functions/testEnvironment.js";
import {
  formatFeedbackEmail,
  lookupUserEmail,
  onFeedbackCreated,
} from "./onFeedbackCreated.js";

describe("function: onFeedbackCreated", () => {
  describe("formatFeedbackEmail()", () => {
    const submitted = Timestamp.fromDate(new Date("2026-03-01T17:30:00Z"));

    it("names the feedback, sender and email and lists the remaining fields", () => {
      const mail = formatFeedbackEmail(
        "feedback-1",
        {
          accountId: "user-1",
          message: "The app crashes on launch",
          appVersion: { version: "4.0.7", build: 12 },
        },
        "user@example.com",
      );

      expect(mail.subject).to.equal(
        "Secure: [MyHeartCounts] New Feedback Received (ID: feedback-1)",
      );
      const lines = mail.text.split("\n");
      expect(lines).to.include.members([
        "Feedback ID: feedback-1",
        "From user: user-1",
        "User email: user@example.com",
        "message: The app crashes on launch",
      ]);
      expect(mail.text).to.include('"build": 12');
      expect(
        lines.filter((line) => line.startsWith("accountId")),
      ).to.have.length(0);
    });

    it("falls back to unknown when sender or email are missing", () => {
      const mail = formatFeedbackEmail(
        "feedback-2",
        { accountId: 42 },
        undefined,
      );

      expect(mail.text).to.include("From user: unknown");
      expect(mail.text).to.include("User email: unknown");
    });

    it("formats timestamps in the time zone the feedback was sent from", () => {
      const mail = formatFeedbackEmail(
        "feedback-3",
        { date: submitted, timeZone: "America/Los_Angeles" },
        undefined,
      );

      expect(mail.text).to.match(/date: Mar 1, 2026, 9:30:00\sAM PST/);
    });

    it("formats timestamps in UTC without a time zone", () => {
      const mail = formatFeedbackEmail(
        "feedback-4",
        { date: submitted },
        undefined,
      );

      expect(mail.text).to.match(/date: Mar 1, 2026, 5:30:00\sPM UTC/);
    });

    it("falls back to ISO dates for an invalid time zone", () => {
      const mail = formatFeedbackEmail(
        "feedback-5",
        { date: submitted, timeZone: "Not/AZone" },
        undefined,
      );

      expect(mail.text).to.include("date: 2026-03-01T17:30:00.000Z");
    });
  });

  describeWithEmulators("with emulators", (env) => {
    it("looks up the email of an existing account", async () => {
      const { uid } = await env.auth.createUser({ email: "found@example.com" });

      expect(await lookupUserEmail(uid)).to.equal("found@example.com");
    });

    it("returns no email for unknown or malformed account ids", async () => {
      expect(await lookupUserEmail("missing-user")).to.equal(undefined);
      expect(await lookupUserEmail(undefined)).to.equal(undefined);
    });

    it("handles feedback from an unknown account without failing", async () => {
      const feedback = env.firestore.doc("feedback/feedback-6");
      await feedback.set({ accountId: "missing-user", message: "hello" });

      const wrapped = env.wrapTrigger(onFeedbackCreated);
      await wrapped({
        params: { feedbackId: "feedback-6" },
        data: await feedback.get(),
      });
    });
  });
});
