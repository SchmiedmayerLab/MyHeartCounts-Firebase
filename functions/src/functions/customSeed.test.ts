// This source file is part of the My Heart Counts Firebase open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
// SPDX-License-Identifier: MIT

import { readFileSync } from "node:fs";
import { expect } from "chai";
import { type Request } from "firebase-functions/v2/https";
import { it } from "mocha";
import { customSeedingOptionsSchema } from "../models/index.js";
import { describeWithEmulators } from "../tests/functions/testEnvironment.js";
import { customSeed } from "./customSeed.js";

const debugSeed = JSON.parse(readFileSync("data/debug/users.json", "utf8")) as {
  users: Array<{ auth: { uid: string; email: string } }>;
};

const callCustomSeed = async (body: unknown) => {
  const response = {
    statusCode: 200,
    body: undefined as unknown,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    send(body: unknown) {
      this.body = body;
      return this;
    },
    write(chunk: string) {
      this.body = chunk;
      return true;
    },
    end() {
      return this;
    },
  };
  await customSeed(
    { body, headers: {}, header: () => undefined } as unknown as Request,
    response as unknown as Parameters<typeof customSeed>[1],
  );
  return response;
};

describeWithEmulators("function: customSeed", (env) => {
  it("seeds the debug users that npm run serve:seeded uses", async () => {
    const response = await callCustomSeed(debugSeed);

    expect(response.body).to.equal("Success");
    for (const { auth } of debugSeed.users) {
      const authUser = await env.auth.getUser(auth.uid);
      expect(authUser.email).to.equal(auth.email);
      const userDoc = await env.firestore.doc(`users/${auth.uid}`).get();
      expect(userDoc.get("disabled")).to.equal(false);
    }
  });

  it("rejects malformed seed data", async () => {
    const response = await callCustomSeed({ users: [{ auth: {} }] });

    expect(response.statusCode).to.equal(400);
    const { users } = await env.auth.listUsers();
    expect(users).to.have.length(0);
  });

  it("refuses to seed outside the emulator", async () => {
    const original = process.env.FUNCTIONS_EMULATOR;
    process.env.FUNCTIONS_EMULATOR = "false";
    try {
      const response = await callCustomSeed(debugSeed);
      expect(response.statusCode).to.equal(500);
    } finally {
      process.env.FUNCTIONS_EMULATOR = original;
    }
    const { users } = await env.auth.listUsers();
    expect(users).to.have.length(0);
  });

  it("skips users that cannot be created and still seeds collections", async () => {
    await env.auth.createUser({ email: "taken@example.com" });

    const [template] = customSeedingOptionsSchema.parse(debugSeed).users;
    const userIds = await env.factory.debugData().seedCustom({
      users: [
        {
          ...template,
          auth: {
            ...template.auth,
            uid: "seeded-user",
            email: "seeded@example.com",
          },
          collections: { "users/seeded-user/notes": { first: { text: "hi" } } },
        },
        {
          ...template,
          auth: {
            ...template.auth,
            uid: "duplicate-user",
            email: "taken@example.com",
          },
        },
      ],
      firestore: {
        studies: [{ name: "first" }, { name: "second", unset: undefined }],
      },
    });

    expect(userIds).to.deep.equal(["seeded-user"]);
    const note = await env.firestore.doc("users/seeded-user/notes/first").get();
    expect(note.data()).to.deep.equal({ text: "hi" });
    const studies = await env.firestore.collection("studies").get();
    expect(
      Object.fromEntries(studies.docs.map((doc) => [doc.id, doc.data()])),
    ).to.deep.equal({ 0: { name: "first" }, 1: { name: "second" } });
  });
});
