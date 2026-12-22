// This source file is part of the My Heart Counts Firebase open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
// SPDX-License-Identifier: MIT

import { Storage, type Bucket } from "@google-cloud/storage";
import { expect } from "chai";
import { restore, stub, type SinonStub } from "sinon";
import { removeDownloadTokens } from "./removeDownloadTokens.js";

const makeFile = (metadata?: Record<string, string>) => ({
  metadata: { metadata },
  setMetadata: stub().resolves(),
});

describe("function: removeDownloadTokens", () => {
  let bucketStub: SinonStub;
  let getFilesStub: SinonStub;

  beforeEach(() => {
    process.env.DATA_COLLECTION_BUCKET = "test-datacollection";
    getFilesStub = stub();
    bucketStub = stub(Storage.prototype, "bucket").returns({
      getFiles: getFilesStub,
    } as unknown as Bucket);
  });

  afterEach(() => {
    restore();
    delete process.env.DATA_COLLECTION_BUCKET;
  });

  it("removes only the token, on every page, and skips files without one", async () => {
    const first = makeFile({
      firebaseStorageDownloadTokens: "a",
      batchInfo: "{}",
    });
    const withoutToken = makeFile({ batchInfo: "{}" });
    const withoutMetadata = makeFile();
    const second = makeFile({ firebaseStorageDownloadTokens: "b,c" });
    getFilesStub
      .onFirstCall()
      .resolves([[first, withoutToken, withoutMetadata], { pageToken: "2" }]);
    getFilesStub.onSecondCall().resolves([[second], null]);

    await removeDownloadTokens();

    const update = { metadata: { firebaseStorageDownloadTokens: null } };
    expect(first.setMetadata.args).to.deep.equal([[update]]);
    expect(second.setMetadata.args).to.deep.equal([[update]]);
    expect(withoutToken.setMetadata.callCount).to.equal(0);
    expect(withoutMetadata.setMetadata.callCount).to.equal(0);
    expect(getFilesStub.callCount).to.equal(2);
    expect(getFilesStub.secondCall.args[0]).to.include({
      pageToken: "2",
      versions: true,
    });
    expect(bucketStub.alwaysCalledWith("test-datacollection")).to.equal(true);
  });

  it("continues after a failed file and reports it at the end", async () => {
    const failing = makeFile({ firebaseStorageDownloadTokens: "a" });
    failing.setMetadata.rejects(new Error("forbidden"));
    const next = makeFile({ firebaseStorageDownloadTokens: "b" });
    getFilesStub.onFirstCall().resolves([[failing], { pageToken: "2" }]);
    getFilesStub.onSecondCall().resolves([[next], null]);

    let caught: unknown;
    try {
      await removeDownloadTokens();
    } catch (error) {
      caught = error;
    }

    expect((caught as Error).message).to.include("1 files");
    expect(next.setMetadata.callCount).to.equal(1);
  });

  it("does nothing without a data collection bucket", async () => {
    delete process.env.DATA_COLLECTION_BUCKET;
    await removeDownloadTokens();
    expect(bucketStub.callCount).to.equal(0);
  });
});
