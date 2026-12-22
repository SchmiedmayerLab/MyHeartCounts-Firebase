// This source file is part of the My Heart Counts Firebase open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
// SPDX-License-Identifier: MIT

import { z } from "zod";
import { dateConverterISO } from "../helpers/dateConverter.js";
import { Lazy } from "../helpers/lazy.js";
import { optionalish } from "../helpers/optionalish.js";
import { SchemaConverter } from "../helpers/schemaConverter.js";
import {
  type FHIRCodeableConcept,
  fhirCodeableConceptConverter,
} from "./baseTypes/fhirCodeableConcept.js";
import {
  FHIRResource,
  fhirResourceConverter,
  type FHIRResourceInput,
} from "./baseTypes/fhirElement.js";
import {
  fhirPeriodConverter,
  type FHIRPeriod,
} from "./baseTypes/fhirPeriod.js";
import {
  type FHIRQuantity,
  fhirQuantityConverter,
} from "./baseTypes/fhirQuantity.js";
import {
  type FHIRReference,
  fhirReferenceConverter,
} from "./baseTypes/fhirReference.js";

export enum FHIRObservationStatus {
  registered = "registered",
  preliminary = "preliminary",
  final = "final",
  amended = "amended",
  corrected = "corrected",
  cancelled = "cancelled",
  entered_in_error = "entered-in-error",
  unknown = "unknown",
}

export const fhirObservationComponentConverter = new Lazy(
  () =>
    new SchemaConverter({
      schema: z.object({
        code: z.lazy(() => fhirCodeableConceptConverter.value.schema),
        valueQuantity: optionalish(
          z.lazy(() => fhirQuantityConverter.value.schema),
        ),
      }),
      encode: (object) => {
        const result: Record<string, unknown> = {
          code: fhirCodeableConceptConverter.value.encode(object.code),
        };

        if (object.valueQuantity) {
          result.valueQuantity = fhirQuantityConverter.value.encode(
            object.valueQuantity,
          );
        }

        return result;
      },
    }),
);

export type FHIRObservationComponent = z.output<
  typeof fhirObservationComponentConverter.value.schema
>;

export const fhirObservationConverter = new Lazy(
  () =>
    new SchemaConverter({
      schema: fhirResourceConverter.value.schema
        .extend({
          status: z.nativeEnum(FHIRObservationStatus),
          code: z.lazy(() => fhirCodeableConceptConverter.value.schema),
          subject: z.lazy(() => fhirReferenceConverter.value.schema),
          component: optionalish(
            z
              .lazy(() => fhirObservationComponentConverter.value.schema)
              .array(),
          ),
          valueQuantity: optionalish(
            z.lazy(() => fhirQuantityConverter.value.schema),
          ),
          effectivePeriod: optionalish(
            z.lazy(() => fhirPeriodConverter.value.schema),
          ),
          effectiveDateTime: optionalish(dateConverterISO.schema),
          effectiveInstant: optionalish(dateConverterISO.schema),
          issued: optionalish(dateConverterISO.schema),
          derivedFrom: optionalish(
            z.lazy(() => fhirReferenceConverter.value.schema).array(),
          ),
        })
        .transform((values) => new FHIRObservation(values)),
      encode: (object) => {
        const resourceBase = fhirResourceConverter.value.encode(object);

        const result: Record<string, unknown> = { ...resourceBase };

        result.resourceType = "Observation";
        result.status = object.status;
        result.code = fhirCodeableConceptConverter.value.encode(object.code);
        // Ensure clean subject encoding to prevent field leakage
        result.subject = {
          reference: object.subject.reference,
          ...(object.subject.type !== undefined && {
            type: object.subject.type,
          }),
          ...(object.subject.display !== undefined && {
            display: object.subject.display,
          }),
          ...(object.subject.identifier !== undefined && {
            identifier: object.subject.identifier,
          }),
        };

        // Only include optional fields that have values...
        if (object.component && object.component.length > 0) {
          result.component = object.component.map(
            fhirObservationComponentConverter.value.encode,
          );
        }

        if (object.valueQuantity) {
          result.valueQuantity = fhirQuantityConverter.value.encode(
            object.valueQuantity,
          );
        }

        if (object.issued) {
          result.issued = dateConverterISO.encode(object.issued);
        }

        if (object.derivedFrom && object.derivedFrom.length > 0) {
          result.derivedFrom = object.derivedFrom.map((ref) => {
            // Create an explicitly clean reference object to prevent any field leakage
            const cleanRef: Record<string, unknown> = {
              reference: ref.reference,
            };
            if (ref.type !== undefined) cleanRef.type = ref.type;
            if (ref.display !== undefined) cleanRef.display = ref.display;
            if (ref.identifier !== undefined)
              cleanRef.identifier = ref.identifier;
            return cleanRef;
          });
        }

        // and only include one of the mutually exclusive effective fields
        if (object.effectivePeriod) {
          result.effectivePeriod = fhirPeriodConverter.value.encode(
            object.effectivePeriod,
          );
        } else if (object.effectiveDateTime) {
          result.effectiveDateTime = dateConverterISO.encode(
            object.effectiveDateTime,
          );
        } else if (object.effectiveInstant) {
          result.effectiveInstant = dateConverterISO.encode(
            object.effectiveInstant,
          );
        }

        return result;
      },
    }),
);

export class FHIRObservation extends FHIRResource {
  // Stored Properties

  readonly resourceType: string = "Observation";
  readonly status: FHIRObservationStatus;
  readonly code: FHIRCodeableConcept;
  readonly subject: FHIRReference;
  readonly component?: FHIRObservationComponent[];
  readonly valueQuantity?: FHIRQuantity;
  readonly effectivePeriod?: FHIRPeriod;
  readonly effectiveDateTime?: Date;
  readonly effectiveInstant?: Date;
  readonly issued?: Date;
  readonly derivedFrom?: FHIRReference[];

  // Constructor

  constructor(
    input: FHIRResourceInput & {
      status: FHIRObservationStatus;
      code: FHIRCodeableConcept;
      subject: FHIRReference;
      component?: FHIRObservationComponent[];
      valueQuantity?: FHIRQuantity;
      effectivePeriod?: FHIRPeriod;
      effectiveDateTime?: Date;
      effectiveInstant?: Date;
      issued?: Date;
      derivedFrom?: FHIRReference[];
    },
  ) {
    super(input);
    this.status = input.status;
    this.code = input.code;
    this.subject = input.subject;
    this.component = input.component;
    this.valueQuantity = input.valueQuantity;
    this.effectivePeriod = input.effectivePeriod;
    this.effectiveDateTime = input.effectiveDateTime;
    this.effectiveInstant = input.effectiveInstant;
    this.issued = input.issued;
    this.derivedFrom = input.derivedFrom;
  }
}
