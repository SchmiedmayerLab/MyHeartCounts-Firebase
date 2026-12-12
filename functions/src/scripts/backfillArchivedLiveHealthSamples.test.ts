// This source file is part of the My Heart Counts Firebase open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
// SPDX-License-Identifier: MIT

import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { zstdCompressSync } from "node:zlib";
import { expect } from "chai";
import admin from "firebase-admin";
import { it } from "mocha";
import { describeWithEmulators } from "../tests/functions/testEnvironment.js";

const script = fileURLToPath(
  new URL("./backfillArchivedLiveHealthSamples.js", import.meta.url),
);
const bucketName = "test-bucket";
const filePath = (userId: string) =>
  `users/${userId}/liveHealthSamples/HKQuantityTypeIdentifierStepCount_1.json.zstd`;

// firebase-functions-test points the environment at a placeholder project, so pass the one the emulators use.
const scriptEnv = (): NodeJS.ProcessEnv => {
  const { FIREBASE_CONFIG: _, ...env } = process.env;
  return { ...env, GCLOUD_PROJECT: admin.app().options.projectId };
};

const runScript = async (
  args: string[],
  env: NodeJS.ProcessEnv = scriptEnv(),
) => {
  try {
    const { stdout } = await promisify(execFile)(
      process.execPath,
      [script, ...args],
      { env },
    );
    return { code: 0, output: stdout };
  } catch (error) {
    const { code, stdout, stderr } = error as {
      code: number;
      stdout: string;
      stderr: string;
    };
    return { code, output: stdout + stderr };
  }
};

describeWithEmulators("script: backfillArchivedLiveHealthSamples", (env) => {
  const bucket = () => env.storage.bucket(bucketName);

  const uploadArchive = async (userId: string) => {
    await bucket()
      .file(filePath(userId))
      .save(zstdCompressSync(Buffer.from(JSON.stringify([{ id: "obs-1" }]))));
  };

  const fileExists = async (userId: string) =>
    (await bucket().file(filePath(userId)).exists())[0];

  const stepCounts = async (userId: string) =>
    env.firestore
      .collection("users")
      .doc(userId)
      .collection("HealthObservations_HKQuantityTypeIdentifierStepCount")
      .get();

  afterEach(async () => {
    await bucket().deleteFiles({ prefix: "users/" });
  });

  it("only lists archives in a dry run", async () => {
    await uploadArchive("user-a");
    await uploadArchive("user-b");

    const { code, output } = await runScript([`--bucket=${bucketName}`]);

    expect(code).to.equal(0);
    expect(output).to.include("Found 2 user folder(s) to scan.");
    expect(output).to.include("Total files matched:  2");
    expect(await fileExists("user-a")).to.equal(true);
    expect((await stepCounts("user-a")).size).to.equal(0);
  });

  it("processes only the archives of the given user with --apply", async () => {
    await uploadArchive("user-a");
    await uploadArchive("user-b");

    const { code, output } = await runScript([
      `--bucket=${bucketName}`,
      "--user=user-a",
      "--apply",
      "--concurrency=2",
    ]);

    expect(code).to.equal(0);
    expect(output).to.include("Total processed:      1");
    expect(
      (await stepCounts("user-a")).docs.map((doc) => doc.id),
    ).to.deep.equal(["obs-1"]);
    expect(await fileExists("user-a")).to.equal(false);
    expect(await fileExists("user-b")).to.equal(true);
  });

  it("refuses to run without an explicit project", async () => {
    const withoutProject = scriptEnv();
    delete withoutProject.GCLOUD_PROJECT;
    delete withoutProject.GOOGLE_CLOUD_PROJECT;

    const { code, output } = await runScript(
      [`--bucket=${bucketName}`],
      withoutProject,
    );

    expect(code).to.equal(1);
    expect(output).to.include("GCLOUD_PROJECT");
  });

  it("rejects unknown arguments and invalid concurrency", async () => {
    for (const arg of ["--force", "--concurrency=0", "--concurrency=51"]) {
      const { code } = await runScript([arg]);
      expect(code, arg).to.equal(1);
    }
  });
});
