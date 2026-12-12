// This source file is part of the My Heart Counts Firebase open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
// SPDX-License-Identifier: MIT

import { CodingSystem } from "../../../models/index.js";

export const ldlCollection =
  "HealthObservations_MHCCustomSampleTypeBloodLipidMeasurement";
export const hbA1cCollection =
  "HealthObservations_MHCCustomSampleTypeBloodGlucoseA1c";

// An LDL cholesterol observation, as the Grove builds of the app write it for a dashboard entry.
export const appLdlObservation = (
  value: number,
  effectiveDateTime = "2026-08-31T23:30:00-07:00",
) => ({
  resourceType: "Observation",
  status: "final",
  code: {
    coding: [
      { system: CodingSystem.loinc, code: "18262-6" },
      {
        system: CodingSystem.mhcSampleType,
        code: "MHCCustomSampleTypeBloodLipidMeasurement",
      },
    ],
  },
  valueQuantity: {
    value,
    unit: "mg/dL",
    system: CodingSystem.ucum,
    code: "mg/dL",
  },
  effectiveDateTime,
});

// An LDL cholesterol observation, as iOS 4.0.x writes it: with the LOINC code in the quantity.
export const legacyAppLdlObservation = (value: number) => ({
  resourceType: "Observation",
  status: "final",
  code: { coding: [{ system: CodingSystem.loinc, code: "18262-6" }] },
  valueQuantity: {
    value,
    unit: "mg/dL",
    system: CodingSystem.loinc,
    code: "18262-6",
  },
  effectivePeriod: {
    start: "2026-07-04T10:00:00+02:00",
    end: "2026-07-04T10:00:00+02:00",
  },
});

// An HbA1c observation, as the Grove builds of the app write it for a dashboard entry.
export const appHbA1cObservation = (percent: number) => ({
  resourceType: "Observation",
  status: "final",
  code: {
    coding: [
      { system: CodingSystem.loinc, code: "4548-4" },
      {
        system: CodingSystem.mhcSampleType,
        code: "MHCCustomSampleTypeBloodGlucoseA1c",
      },
    ],
  },
  valueQuantity: {
    value: percent,
    unit: "%",
    system: CodingSystem.ucum,
    code: "%",
  },
  effectiveDateTime: "2026-08-15T08:00:00-07:00",
});

// An observation the server derived from a questionnaire response.
export const serverObservation = (
  value: number,
  unit: string,
  questionnaireResponseId: string,
) => ({
  resourceType: "Observation",
  status: "final",
  code: { coding: [{ system: CodingSystem.loinc, code: "18262-6" }] },
  valueQuantity: { value, unit, system: CodingSystem.ucum, code: unit },
  effectiveDateTime: "2026-08-28T15:32:00.000Z",
  derivedFrom: [
    { reference: `QuestionnaireResponse/${questionnaireResponseId}` },
  ],
});
