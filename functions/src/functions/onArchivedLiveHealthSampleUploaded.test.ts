// This source file is part of the My Heart Counts Firebase open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
// SPDX-License-Identifier: MIT

import { zstdCompressSync } from "node:zlib";
import { expect } from "chai";
import { it } from "mocha";
import {
  describeWithEmulators,
  type EmulatorTestEnvironment,
} from "../tests/functions/testEnvironment.js";
import {
  onArchivedLiveHealthSampleUploaded,
  processArchivedLiveHealthSampleObject,
} from "./onArchivedLiveHealthSampleUploaded.js";

const bucketName = "test-bucket";
const userId = "archive-user";
const heartRatePath = `users/${userId}/liveHealthSamples/HKQuantityTypeIdentifierHeartRate_5D3A6F0E-1C2B-4A9D-8E7F-0123456789AB.json.zstd`;

const compressed = (data: unknown) =>
  zstdCompressSync(Buffer.from(JSON.stringify(data)));

describeWithEmulators(
  "function: onArchivedLiveHealthSampleUploaded",
  (env: EmulatorTestEnvironment) => {
    const bucket = () => env.storage.bucket(bucketName);

    const upload = async (path: string, contents: Buffer) => {
      await bucket().file(path).save(contents);
    };

    const fileExists = async (path: string) =>
      (await bucket().file(path).exists())[0];

    const observations = async (collection: string) =>
      env.firestore
        .collection("users")
        .doc(userId)
        .collection(collection)
        .get();

    afterEach(async () => {
      await bucket().deleteFiles({ prefix: "users/" });
    });

    it("stores each HealthKit observation under its id and deletes the archive", async () => {
      await upload(
        heartRatePath,
        compressed([
          { id: "obs-1", valueQuantity: { value: 61 } },
          { id: "obs-2", valueQuantity: { value: 72 } },
        ]),
      );

      await processArchivedLiveHealthSampleObject(bucketName, heartRatePath);

      const snapshot = await observations(
        "HealthObservations_HKQuantityTypeIdentifierHeartRate",
      );
      expect(snapshot.docs.map((doc) => doc.id)).to.deep.equal([
        "obs-1",
        "obs-2",
      ]);
      expect(snapshot.docs[1].data()).to.deep.equal({
        id: "obs-2",
        valueQuantity: { value: 72 },
      });
      expect(await fileExists(heartRatePath)).to.equal(false);
    });

    it("routes SensorKit archives to a SensorKit collection", async () => {
      const path = `users/${userId}/liveHealthSamples/com.apple.SensorKit.ambientLightSensor_5d3a6f0e-1c2b-4a9d-8e7f-0123456789ab.json.zstd`;
      await upload(path, compressed([{ id: "light-1", lux: 120 }]));

      await processArchivedLiveHealthSampleObject(bucketName, path);

      const snapshot = await observations(
        "SensorKitObservations_ambientLightSensor",
      );
      expect(snapshot.docs.map((doc) => doc.id)).to.deep.equal(["light-1"]);
    });

    it("skips entries without a string id but keeps the valid ones", async () => {
      await upload(
        heartRatePath,
        compressed([
          { id: "obs-1" },
          { value: 1 },
          { id: 42 },
          null,
          "obs-3",
          { id: "obs-4" },
        ]),
      );

      await processArchivedLiveHealthSampleObject(bucketName, heartRatePath);

      const snapshot = await observations(
        "HealthObservations_HKQuantityTypeIdentifierHeartRate",
      );
      expect(snapshot.docs.map((doc) => doc.id)).to.deep.equal([
        "obs-1",
        "obs-4",
      ]);
    });

    it("writes archives larger than one Firestore batch completely", async () => {
      const count = 501;
      await upload(
        heartRatePath,
        compressed(
          Array.from({ length: count }, (_, index) => ({
            id: `obs-${String(index).padStart(3, "0")}`,
          })),
        ),
      );

      await processArchivedLiveHealthSampleObject(bucketName, heartRatePath);

      const snapshot = await observations(
        "HealthObservations_HKQuantityTypeIdentifierHeartRate",
      );
      expect(snapshot.size).to.equal(count);
    });

    it("deletes empty archives without writing anything", async () => {
      await upload(heartRatePath, compressed([]));

      await processArchivedLiveHealthSampleObject(bucketName, heartRatePath);

      expect(await fileExists(heartRatePath)).to.equal(false);
      const userCollections = await env.firestore
        .collection("users")
        .doc(userId)
        .listCollections();
      expect(userCollections).to.have.length(0);
    });

    it("keeps archives it cannot read so no data is lost", async () => {
      const unknownTypePath = `users/${userId}/liveHealthSamples/unknownType_123.json.zstd`;
      const objectPath = heartRatePath.replace("HeartRate", "StepCount");
      await upload(heartRatePath, Buffer.from("not zstd"));
      await upload(objectPath, compressed({ id: "obs-1" }));
      await upload(unknownTypePath, compressed([{ id: "obs-1" }]));

      for (const path of [heartRatePath, objectPath, unknownTypePath]) {
        await processArchivedLiveHealthSampleObject(bucketName, path);
        expect(await fileExists(path), path).to.equal(true);
      }
      const userCollections = await env.firestore
        .collection("users")
        .doc(userId)
        .listCollections();
      expect(userCollections).to.have.length(0);
    });

    it("ignores uploads outside a liveHealthSamples folder", async () => {
      const path = `users/${userId}/other/HKQuantityTypeIdentifierHeartRate_1.json.zstd`;
      await upload(path, compressed([{ id: "obs-1" }]));

      await processArchivedLiveHealthSampleObject(bucketName, path);

      expect(await fileExists(path)).to.equal(true);
    });

    it("processes the uploaded object when triggered by Cloud Storage", async () => {
      await upload(heartRatePath, compressed([{ id: "obs-1" }]));

      const wrapped = env.wrapTrigger(onArchivedLiveHealthSampleUploaded);
      await wrapped({ data: { bucket: bucketName, name: heartRatePath } });

      const snapshot = await observations(
        "HealthObservations_HKQuantityTypeIdentifierHeartRate",
      );
      expect(snapshot.docs.map((doc) => doc.id)).to.deep.equal(["obs-1"]);
      expect(await fileExists(heartRatePath)).to.equal(false);
    });
  },
);
