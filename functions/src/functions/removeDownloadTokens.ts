// This source file is part of the My Heart Counts Firebase open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
// SPDX-License-Identifier: MIT

import { type File, Storage } from "@google-cloud/storage";
import { logger } from "firebase-functions/v2";
import { onSchedule } from "firebase-functions/v2/scheduler";
import { forEachWithConcurrency } from "../helpers/forEachWithConcurrency.js";
import { privilegedServiceAccount } from "./helpers.js";

const storage = new Storage();

/**
 * Firebase adds a download token to every file a client uploads. Anyone with
 * the token can download the file without signing in, past the storage rules
 * and public access prevention, so we remove it from the data collection bucket.
 */
export const removeDownloadTokens = async (): Promise<void> => {
  const bucketName = process.env.DATA_COLLECTION_BUCKET;
  if (!bucketName) return;

  let removed = 0;
  let failed = 0;
  let pageToken: string | undefined;

  do {
    const [files, nextQuery] = (await storage.bucket(bucketName).getFiles({
      autoPaginate: false,
      versions: true,
      fields:
        "items(name,generation,metadata/firebaseStorageDownloadTokens),nextPageToken",
      pageToken,
    })) as [File[], { pageToken?: string } | null, unknown];
    await forEachWithConcurrency(
      files.filter(
        (file) => file.metadata.metadata?.firebaseStorageDownloadTokens,
      ),
      50,
      async (file) => {
        try {
          await file.setMetadata({
            metadata: { firebaseStorageDownloadTokens: null },
          });
          removed++;
        } catch (error) {
          failed++;
          logger.error(
            `Failed to remove download token of ${file.name}:`,
            error,
          );
        }
      },
    );
    pageToken = nextQuery?.pageToken;
  } while (pageToken);

  logger.info(`Removed download tokens from ${removed} files`);
  if (failed > 0) {
    throw new Error(`Failed to remove download tokens from ${failed} files`);
  }
};

export const removeDownloadTokensScheduled = onSchedule(
  {
    schedule: "every day 03:00",
    timeZone: "UTC",
    timeoutSeconds: 1800,
    serviceAccount: privilegedServiceAccount,
  },
  async (_event) => {
    await removeDownloadTokens();
  },
);
