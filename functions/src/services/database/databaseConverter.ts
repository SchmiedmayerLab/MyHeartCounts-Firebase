// This source file is part of the My Heart Counts Firebase open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
// SPDX-License-Identifier: MIT

import {
  type DocumentData,
  type DocumentSnapshot,
  type FirestoreDataConverter,
} from "firebase-admin/firestore";
import { logger } from "firebase-functions";
import { z } from "zod";
import { type SchemaConverter } from "../../models/index.js";

export class DatabaseConverter<
  Schema extends z.ZodTypeAny,
  Encoded,
> implements FirestoreDataConverter<z.output<Schema>> {
  // Properties

  private readonly converter: SchemaConverter<Schema, Encoded>;

  // Constructor

  constructor(converter: SchemaConverter<Schema, Encoded>) {
    this.converter = converter;
  }

  // Methods

  fromFirestore(snapshot: DocumentSnapshot): z.output<Schema> {
    try {
      // eslint-disable-next-line @typescript-eslint/no-unsafe-return
      return this.converter.schema.parse(snapshot.data());
    } catch (error) {
      // Documents can hold participant answers, so only paths and issue codes are logged.
      const details =
        error instanceof z.ZodError ?
          error.issues
            .map((issue) =>
              issue.code === z.ZodIssueCode.invalid_type ?
                `${issue.path.join(".")}: expected ${issue.expected}, received ${issue.received}`
              : `${issue.path.join(".")}: ${issue.code}`,
            )
            .join("; ")
        : error instanceof Error ? error.name
        : typeof error;
      logger.error(
        `DatabaseDecoder: Failed to decode ${snapshot.ref.path} (${details}).`,
      );
      throw error;
    }
  }

  toFirestore(modelObject: z.output<Schema>): DocumentData {
    try {
      return this.converter.encode(modelObject) as DocumentData;
    } catch (error) {
      logger.error(
        `DatabaseDecoder(${typeof modelObject}): Failed to encode object ${modelObject} due to ${String(error)}.`,
      );
      throw error;
    }
  }
}
