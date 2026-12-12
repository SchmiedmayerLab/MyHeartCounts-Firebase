// This source file is part of the My Heart Counts Firebase open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
// SPDX-License-Identifier: MIT

import { Timestamp } from "firebase-admin/firestore";
import { logger } from "firebase-functions";
import { onDocumentCreated } from "firebase-functions/v2/firestore";
import { feedbackEmailSecretParams } from "../env.js";
import { getServiceFactory } from "../services/factory/getServiceFactory.js";
import {
  type CoordinatorMail,
  sendCoordinatorMail,
} from "./coordinatorMail.js";
import { privilegedServiceAccount } from "./helpers.js";

// Renders in the submitter's timezone when the feedback carries one, e.g.
// "Jul 31, 2026, 12:33:47 PM PDT".
const formatTimestamp = (
  timestamp: Timestamp,
  timeZone: string | undefined,
): string => {
  const date = timestamp.toDate();
  try {
    return new Intl.DateTimeFormat("en-US", {
      dateStyle: "medium",
      timeStyle: "long",
      timeZone: timeZone ?? "UTC",
    }).format(date);
  } catch {
    // Invalid IANA timezone name in the feedback document
    return date.toISOString();
  }
};

export const lookupUserEmail = async (
  accountId: unknown,
): Promise<string | undefined> => {
  if (typeof accountId !== "string") return undefined;
  try {
    const auth = await getServiceFactory().user().getAuth(accountId);
    return auth.email;
  } catch (error) {
    logger.warn(
      `onFeedbackCreated: Could not look up email for ${accountId}: ${String(error)}`,
    );
    return undefined;
  }
};

export const formatFeedbackEmail = (
  feedbackId: string,
  data: Record<string, unknown>,
  userEmail: string | undefined,
): CoordinatorMail => {
  const subject = `Secure: [MyHeartCounts] New Feedback Received (ID: ${feedbackId})`;

  const { accountId, ...rest } = data;
  const lines: string[] = [
    `New feedback has been submitted.`,
    ``,
    `Feedback ID: ${feedbackId}`,
    `From user: ${typeof accountId === "string" ? accountId : "unknown"}`,
    `User email: ${userEmail ?? "unknown"}`,
    ``,
    `--- Feedback Content ---`,
  ];

  const timeZone =
    typeof rest.timeZone === "string" ? rest.timeZone : undefined;
  for (const [key, value] of Object.entries(rest)) {
    const formatted =
      typeof value === "string" ? value
      : value instanceof Timestamp ? formatTimestamp(value, timeZone)
      : JSON.stringify(value, null, 2);
    lines.push(`${key}: ${formatted}`);
  }

  return { subject, text: lines.join("\n") };
};

export const onFeedbackCreated = onDocumentCreated(
  {
    document: "feedback/{feedbackId}",
    serviceAccount: privilegedServiceAccount,
    secrets: feedbackEmailSecretParams,
  },
  async (event) => {
    const snapshot = event.data;
    if (!snapshot) {
      logger.warn("onFeedbackCreated: No data in event");
      return;
    }

    const feedbackId = event.params.feedbackId;
    const data = snapshot.data();
    const userEmail = await lookupUserEmail(data.accountId);
    await sendCoordinatorMail(formatFeedbackEmail(feedbackId, data, userEmail));
  },
);
