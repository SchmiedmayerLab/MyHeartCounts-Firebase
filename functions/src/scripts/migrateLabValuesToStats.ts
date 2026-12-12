// This source file is part of the My Heart Counts Firebase open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
// SPDX-License-Identifier: MIT

// One-shot maintenance script. Moves LDL cholesterol and HbA1c values out of the
// `HealthObservations_MHCCustomSampleTypeBloodLipidMeasurement` and
// `HealthObservations_MHCCustomSampleTypeBloodGlucoseA1c` collections and into
// the monthly stats documents (`users/{uid}/stats/{ldl-cholesterol,hba1c}/months/{YYYY-MM}`):
// - values the server derived from HeartRisk (and dashboard entry) questionnaire
//   responses are extracted from the responses again, under the `questionnaire`
//   source;
// - values app versions up to 4.0.x wrote themselves are mirrored under the
//   `legacy-observation` source.
// Running it again changes nothing.
//
// Rollout: deploy the functions first (so that the HeartRisk parsers write stats
// documents, and `onUserLegacy*ObservationWritten` mirrors what old app versions
// keep writing), then run this script with --apply, then release the app version
// that reads these values from the stats documents.
//
// --delete-observations additionally deletes the migrated observation documents
// (never those without a readable value, and nothing of a participant whose
// responses couldn't all be extracted). Only run it once no supported app version
// reads these collections any more.
//
// Default mode is DRY-RUN (counts only). Pass --apply to write.
//
// Usage:
//   npm run build
//   GCLOUD_PROJECT=<project-id> \
//     node lib/scripts/migrateLabValuesToStats.js \
//     [--user=<uid>] \
//     [--concurrency=N] \
//     [--delete-observations] \
//     [--apply]
//
// Credentials: Application Default Credentials. Either set
// GOOGLE_APPLICATION_CREDENTIALS=/path/to/sa.json or run
// `gcloud auth application-default login` first.

import admin from "firebase-admin";
import { FirestoreService } from "../services/database/firestoreService.js";
import {
  LabValueMigration,
  type LabValueMigrationReport,
} from "../services/stats/labValueMigration.js";

interface Options {
  user: string | null;
  concurrency: number;
  deleteObservations: boolean;
  apply: boolean;
}

const parseArgs = (argv: string[]): Options => {
  const opts: Options = {
    user: null,
    concurrency: 5,
    deleteObservations: false,
    apply: false,
  };
  for (const arg of argv.slice(2)) {
    if (arg === "--apply") {
      opts.apply = true;
    } else if (arg === "--delete-observations") {
      opts.deleteObservations = true;
    } else if (arg.startsWith("--user=")) {
      opts.user = arg.slice("--user=".length);
    } else if (arg.startsWith("--concurrency=")) {
      const v = Number(arg.slice("--concurrency=".length));
      if (!Number.isInteger(v) || v < 1 || v > 50) {
        throw new Error(`--concurrency must be an integer in [1, 50]`);
      }
      opts.concurrency = v;
    } else {
      throw new Error(`Unknown argument: '${arg}'`);
    }
  }
  return opts;
};

const runWithConcurrency = async <T>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<void>,
): Promise<void> => {
  let cursor = 0;
  const runners: Array<Promise<void>> = [];
  for (let i = 0; i < concurrency; i++) {
    runners.push(
      (async () => {
        for (;;) {
          const idx = cursor++;
          if (idx >= items.length) return;
          await worker(items[idx]);
        }
      })(),
    );
  }
  await Promise.all(runners);
};

const main = async (): Promise<void> => {
  const opts = parseArgs(process.argv);

  const projectId =
    process.env.GCLOUD_PROJECT ?? process.env.GOOGLE_CLOUD_PROJECT;
  if (projectId === undefined || projectId === "") {
    console.error(
      "GCLOUD_PROJECT (or GOOGLE_CLOUD_PROJECT) must be set so we don't accidentally run against the wrong Firebase project.",
    );
    process.exit(1);
  }

  admin.initializeApp();
  // Match the runtime triggers' behavior — see index.ts.
  admin.firestore().settings({ ignoreUndefinedProperties: true });
  const migration = new LabValueMigration({
    databaseService: new FirestoreService(admin.firestore()),
  });

  console.log(`Project:     ${projectId}`);
  console.log(
    `Mode:        ${opts.apply ? "APPLY (will write Firestore)" : "DRY-RUN (counts only)"}`,
  );
  console.log(
    `Delete:      ${opts.deleteObservations ? "migrated observation documents" : "nothing"}`,
  );
  console.log(`User scope:  ${opts.user ?? "(all users)"}`);
  console.log(`Concurrency: ${opts.concurrency}`);
  console.log("");

  const userIds =
    opts.user !== null ?
      [opts.user]
    : (await admin.firestore().collection("users").listDocuments()).map(
        (ref) => ref.id,
      );
  console.log(`Found ${userIds.length} user(s) to scan.`);

  const totals: LabValueMigrationReport = {
    responses: 0,
    failedResponses: 0,
    appWrittenObservations: 0,
    serverDerivedObservations: 0,
    unreadableObservations: 0,
    deletedObservations: 0,
  };
  let failedUsers = 0;
  const startedAt = Date.now();

  await runWithConcurrency(userIds, opts.concurrency, async (userId) => {
    try {
      const report = await migration.migrateUser(userId, {
        apply: opts.apply,
        deleteObservations: opts.deleteObservations,
      });
      for (const key of Object.keys(totals) as Array<
        keyof LabValueMigrationReport
      >) {
        totals[key] += report[key];
      }
      if (
        report.responses +
          report.appWrittenObservations +
          report.serverDerivedObservations +
          report.unreadableObservations >
        0
      ) {
        console.log(`[${userId}] ${JSON.stringify(report)}`);
      }
    } catch (err) {
      failedUsers++;
      console.error(`[${userId}] failed:`, err);
    }
  });

  const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(1);
  console.log("");
  console.log(`Responses extracted:          ${totals.responses}`);
  console.log(`Responses failed:             ${totals.failedResponses}`);
  console.log(`App-written observations:     ${totals.appWrittenObservations}`);
  console.log(
    `Server-derived observations:  ${totals.serverDerivedObservations}`,
  );
  console.log(`Unreadable observations:      ${totals.unreadableObservations}`);
  console.log(`Observations deleted:         ${totals.deletedObservations}`);
  console.log(`Users failed:                 ${failedUsers}`);
  if (!opts.apply) console.log(`Dry-run: pass --apply to write.`);
  console.log(`Elapsed:                      ${elapsedSec}s`);
  if (failedUsers > 0) process.exitCode = 1;
};

main().catch((err: unknown) => {
  console.error("Migration script failed:", err);
  process.exit(1);
});
