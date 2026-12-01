// This source file is part of the My Heart Counts Firebase open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
// SPDX-License-Identifier: MIT

import { expect } from "chai";
import { type DocumentSnapshot } from "firebase-admin/firestore";
import { logger } from "firebase-functions";
import { describe, it } from "mocha";
import sinon from "sinon";
import { z } from "zod";
import { SchemaConverter } from "../../models/index.js";
import { DatabaseConverter } from "./databaseConverter.js";

describe("DatabaseConverter", () => {
  const converter = new DatabaseConverter(
    new SchemaConverter({
      schema: z.object({ questionnaire: z.string(), answer: z.string() }),
      encode: (value) => value,
    }),
  );

  const snapshot = (data: unknown) =>
    ({
      data: () => data,
      ref: { path: "users/user/questionnaireResponses/response" },
    }) as unknown as DocumentSnapshot;

  afterEach(() => {
    sinon.restore();
  });

  it("logs the document path and issues but not the document content", () => {
    const errorLog = sinon.stub(logger, "error");

    expect(() =>
      converter.fromFirestore(snapshot({ answer: "private answer" })),
    ).to.throw(z.ZodError);

    expect(errorLog.calledOnce).to.equal(true);
    const message = String(errorLog.firstCall.args[0]);
    expect(message).to.contain("users/user/questionnaireResponses/response");
    expect(message).to.contain(
      "questionnaire: expected string, received undefined",
    );
    expect(message).not.to.contain("private answer");
  });

  it("decodes valid documents without logging", () => {
    const errorLog = sinon.stub(logger, "error");

    expect(
      converter.fromFirestore(snapshot({ questionnaire: "q", answer: "a" })),
    ).to.deep.equal({ questionnaire: "q", answer: "a" });
    expect(errorLog.called).to.equal(false);
  });
});
