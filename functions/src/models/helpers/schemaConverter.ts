// This source file is part of the My Heart Counts Firebase open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
// SPDX-License-Identifier: MIT

import { type z } from "zod";

export class SchemaConverter<Schema extends z.ZodTypeAny, Encoded> {
  // Properties

  readonly schema: Schema;
  readonly encode: (value: z.output<Schema>) => Encoded;

  get value(): this {
    return this;
  }

  // Constructor

  constructor(input: {
    schema: Schema;
    encode: (value: z.output<Schema>) => Encoded;
  }) {
    this.schema = input.schema;
    this.encode = input.encode;
  }
}
