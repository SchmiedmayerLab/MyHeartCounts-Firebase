// This source file is part of the My Heart Counts Firebase open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
// SPDX-License-Identifier: MIT

import { Completions } from "openai/resources/chat/completions";
import { stub, type SinonStub } from "sinon";

const llmEnvKeys = ["LLM_API_KEY", "LLM_API_BASE_URL"];
let originalLlmEnv: Array<string | undefined> = [];

export const stubLlmCompletion = (content: unknown): SinonStub => {
  originalLlmEnv = llmEnvKeys.map((key) => process.env[key]);
  process.env.LLM_API_KEY = "test-key";
  process.env.LLM_API_BASE_URL = "http://127.0.0.1:9/v1";
  return stub(Completions.prototype, "create").resolves({
    model: "test-model",
    choices: [{ message: { content: JSON.stringify(content) } }],
    usage: { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 },
  } as never);
};

export const restoreLlmCompletion = (completion: SinonStub) => {
  completion.restore();
  llmEnvKeys.forEach((key, index) => {
    const value = originalLlmEnv[index];
    if (value === undefined) Reflect.deleteProperty(process.env, key);
    else process.env[key] = value;
  });
};

export const comorbidityPromptContexts: Record<string, string> = {
  heartFailure: "This participant has heart failure",
  pulmonaryArterialHypertension: "Pulmonary Arterial Hypertension (PAH)",
  diabetes: "This participant has diabetes",
  coronaryArteryDisease: "This participant has Coronary Artery Disease",
  adultCongenitalHeartDisease: "complex congenital heart disease physiology",
  congenitalHeartDisease2:
    "low- to moderate-complexity congenital heart disease",
};

export const higherEducationPromptContext = "12th grade reading comprehension";
export const schoolEducationPromptContext = "sixth-grade reading level";
