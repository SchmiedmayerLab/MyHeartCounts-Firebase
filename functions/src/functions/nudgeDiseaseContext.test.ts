// This source file is part of the My Heart Counts Firebase open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
// SPDX-License-Identifier: MIT

import { expect } from "chai";
import { logger } from "firebase-functions";
import { describe, it } from "mocha";
import sinon from "sinon";
import { buildDiseaseContext } from "./nudgeDiseaseContext.js";

describe("buildDiseaseContext", () => {
  afterEach(() => {
    sinon.restore();
  });

  it("joins the guidance of every mapped comorbidity in selection order", () => {
    const context = buildDiseaseContext({
      diabetes: "2020-01",
      heartFailure: "",
    });

    const [first, second] = context.split(" Additionally, ");
    expect(first).to.match(/^This participant has diabetes/);
    expect(second).to.match(/^This participant has heart failure/);
  });

  it("skips and warns about keys without guidance", () => {
    const warn = sinon.stub(logger, "warn");

    expect(buildDiseaseContext({ migraines: "", toString: "" })).to.equal("");
    expect(warn.callCount).to.equal(2);
    expect(String(warn.firstCall.args[0])).to.contain("migraines");
  });

  it("returns an empty context without comorbidities", () => {
    expect(buildDiseaseContext({})).to.equal("");
  });
});
