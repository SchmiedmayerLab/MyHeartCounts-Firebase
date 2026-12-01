// This source file is part of the My Heart Counts Firebase open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
// SPDX-License-Identifier: MIT

export enum CodingSystem {
  loinc = "http://loinc.org",
  rxNorm = "http://www.nlm.nih.gov/research/umls/rxnorm",
  snomedCt = "http://snomed.info/sct",
  ucum = "http://unitsofmeasure.org",
  mhcSampleType = "https://myheartcounts.stanford.edu/fhir/CodeSystem/sampleType",
  // iOS 4.0.x only recognises this superseded spelling; Grove builds accept both.
  mhcSampleTypeSuperseded = "https://spezi.stanford.edu",
}
