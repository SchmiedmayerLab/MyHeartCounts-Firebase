// This source file is part of the My Heart Counts Firebase open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
// SPDX-License-Identifier: MIT

import { type FHIRQuantity } from "../fhir/baseTypes/fhirQuantity.js";
import { CodingSystem } from "./codes.js";

export class QuantityUnit {
  // Static Properties

  static readonly mg = new QuantityUnit("mg", "mg");
  static readonly lbs = new QuantityUnit("[lb_av]", "lbs");
  static readonly kg = new QuantityUnit("kg", "kg");
  static readonly bpm = new QuantityUnit("/min", "beats/minute");
  static readonly mmHg = new QuantityUnit("mm[Hg]", "mmHg");
  static readonly mg_dL = new QuantityUnit("mg/dL", "mg/dL");
  static readonly mEq_L = new QuantityUnit("meq/L", "mEq/L");
  static readonly mL_min_173m2 = new QuantityUnit(
    "mL/min/{1.73_m2}",
    "mL/min/1.73m2",
  );
  static readonly tablet = new QuantityUnit("{tbl}", "tbl.");
  static readonly score = new QuantityUnit("{count}", "count");

  // HealthKit mobility metrics
  static readonly flights = new QuantityUnit("flights", "flights");
  static readonly count = new QuantityUnit("count", "count");
  static readonly steps = new QuantityUnit("steps", "steps");
  static readonly meters = new QuantityUnit("m", "meters");
  static readonly kilometers = new QuantityUnit("km", "kilometers");
  static readonly miles = new QuantityUnit("[mi_i]", "miles");
  static readonly m_s = new QuantityUnit("m/s", "meters/second");
  static readonly cm = new QuantityUnit("cm", "centimeters");
  static readonly percent = new QuantityUnit("%", "percent");

  // HealthKit time metrics
  static readonly seconds = new QuantityUnit("s", "seconds");
  static readonly minutes = new QuantityUnit("min", "minutes");
  static readonly hours = new QuantityUnit("h", "hours");

  // HealthKit vital signs
  static readonly celsius = new QuantityUnit("Cel", "celsius");
  static readonly fahrenheit = new QuantityUnit("[degF]", "fahrenheit");
  static readonly mL_kg_min = new QuantityUnit("mL/kg/min", "mL/kg/min");
  static readonly resp_min = new QuantityUnit(
    "{Breaths}/min",
    "breaths/minute",
  );
  static readonly mg_dL_glu = new QuantityUnit("mg/dL", "mg/dL");
  // HbA1c in NGSP/DCCT percent, e.g. 6.5 for 6.5 %.
  static readonly percent_hba1c = new QuantityUnit("%", "%");

  // HealthKit body measurements
  static readonly cm_height = new QuantityUnit("cm", "centimeters");
  static readonly in_height = new QuantityUnit("[in_i]", "inches");
  static readonly kg_m2 = new QuantityUnit("kg/m2", "kg/m²");

  static readonly allValues = [
    QuantityUnit.mg,
    QuantityUnit.lbs,
    QuantityUnit.kg,
    QuantityUnit.bpm,
    QuantityUnit.mmHg,
    QuantityUnit.mg_dL,
    QuantityUnit.mEq_L,
    QuantityUnit.mL_min_173m2,
    QuantityUnit.tablet,

    // HealthKit mobility metrics
    QuantityUnit.flights,
    QuantityUnit.count,
    QuantityUnit.steps,
    QuantityUnit.meters,
    QuantityUnit.kilometers,
    QuantityUnit.miles,
    QuantityUnit.m_s,
    QuantityUnit.cm,
    QuantityUnit.percent,

    // HealthKit time metrics
    QuantityUnit.seconds,
    QuantityUnit.minutes,
    QuantityUnit.hours,

    // HealthKit vital signs
    QuantityUnit.celsius,
    QuantityUnit.fahrenheit,
    QuantityUnit.mL_kg_min,
    QuantityUnit.resp_min,
    QuantityUnit.mg_dL_glu,
    QuantityUnit.percent_hba1c,

    // HealthKit body measurements
    QuantityUnit.cm_height,
    QuantityUnit.in_height,
    QuantityUnit.kg_m2,
  ];

  // Properties

  readonly unit: string;
  readonly code: string;
  readonly system: string;

  // Constructor

  constructor(code: string, unit: string, system: string = CodingSystem.ucum) {
    this.unit = unit;
    this.code = code;
    this.system = system;
  }

  // Methods

  fhirQuantity(value: number): FHIRQuantity {
    return {
      system: this.system,
      code: this.code,
      value: value,
      unit: this.unit,
    };
  }
}
