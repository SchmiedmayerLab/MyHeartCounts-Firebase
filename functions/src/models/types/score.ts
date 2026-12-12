// This source file is part of the My Heart Counts Firebase open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
// SPDX-License-Identifier: MIT

export class Score {
  readonly questionnaireResponseId?: string;
  readonly date: Date;
  readonly overallScore: number;
  readonly domainScores: Record<string, number | undefined>;

  constructor(input: {
    questionnaireResponseId?: string;
    date: Date;
    overallScore: number;
    domainScores: Record<string, number | undefined>;
  }) {
    this.questionnaireResponseId = input.questionnaireResponseId;
    this.date = input.date;
    this.overallScore = input.overallScore;
    this.domainScores = input.domainScores;
  }
}
