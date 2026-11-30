import assert from "node:assert/strict";
import { test } from "node:test";
import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, PutObjectCommand, type S3Client } from "@aws-sdk/client-s3";
import { createNeonStorageService } from "./neon.ts";
import { getUploadFileLimit, resolveStorageDriver, supportsDirectUploads } from "./driver.ts";
import { StorageObjectNotFoundError } from "./types.ts";

const env = {
  IQUASH_NEON_STORAGE_ENDPOINT: "https://br-fixture.storage.c-8.us-east-2.aws.neon.tech",
  IQUASH_NEON_STORAGE_REGION: "us-east-2",
  IQUASH_NEON_STORAGE_BUCKET: "fixture-private",
  IQUASH_NEON_STORAGE_ACCESS_KEY_ID: "fixture-id",
  IQUASH_NEON_STORAGE_SECRET_ACCESS_KEY: "fixture-secret",
};
const failed = (status: number) => Object.assign(new Error("fixture"), { $metadata: { httpStatusCode: status } });
test("driver remains opt-in and uses bounded server uploads on Vercel", () => {
  assert.equal(resolveStorageDriver({ VERCEL: "1" }), "blob");
  assert.equal(resolveStorageDriver({ STORAGE_DRIVER: "neon" }), "neon");
  assert.equal(supportsDirectUploads({ STORAGE_DRIVER: "neon" }), false);
  assert.equal(getUploadFileLimit({ VERCEL: "1", STORAGE_DRIVER: "neon" }), 4 * 1024 * 1024);
  assert.equal(getUploadFileLimit({ STORAGE_DRIVER: "neon" }), 20 * 1024 * 1024);
});
test("validates configuration before constructing a client", () => {
  assert.throws(() => createNeonStorageService({ env: {} }), /requires environment variables/);
  assert.throws(() => createNeonStorageService({ env: { ...env, IQUASH_NEON_STORAGE_ENDPOINT: "https://example.test" } }), /Invalid Neon storage endpoint/);
});
test("private storage preserves signed evidence and checks errors without swallowing denied access", async () => {
  const objects = new Map<string, Uint8Array>();
  let denied = false;
  let conditionalSeen = false;
  const client = { async send(command: unknown) {
    if (denied) throw failed(403);
    if (command instanceof PutObjectCommand) {
      const key = command.input.Key!;
      if (command.input.IfNoneMatch === "*") {
        conditionalSeen = true;
        if (objects.has(key)) throw failed(412);
      }
      objects.set(key, command.input.Body as Uint8Array);
      return {};
    }
    if (command instanceof DeleteObjectCommand) { objects.delete(command.input.Key!); return {}; }
    if (command instanceof HeadObjectCommand || command instanceof GetObjectCommand) {
      const body = objects.get(command.input.Key!);
      if (!body) throw failed(404);
      const response = { ContentLength: body.byteLength, ContentType: "application/pdf" };
      if (command instanceof HeadObjectCommand) return response;
      return { ...response, Body: { transformToByteArray: async () => body, transformToWebStream: () => new ReadableStream<Uint8Array>({ start(c) { c.enqueue(body); c.close(); } }) } };
    }
    throw new Error("unexpected command");
  } } as unknown as S3Client;
  const storage = createNeonStorageService({ env, client });
  const key = "fixtures/sealed.pdf";
  assert.equal((await storage.headObject(key)).exists, false);
  await assert.rejects(storage.getObject(key), StorageObjectNotFoundError);
  const original = new Uint8Array([1, 2, 3]);
  await storage.putObject({ key, body: original, contentType: "application/pdf", keepExisting: true });
  await storage.putObject({ key, body: new Uint8Array([9]), contentType: "application/pdf", keepExisting: true });
  assert.ok(conditionalSeen);
  assert.deepEqual((await storage.getObject(key)).body, original);
  assert.deepEqual(new Uint8Array(await new Response((await storage.getObjectStream(key)).stream).arrayBuffer()), original);
  assert.equal((await storage.headObject(key)).contentLength, 3);
  await assert.rejects(storage.putObject({ key: "../invalid", body: original, contentType: "application/pdf" }), /invalid/);
  denied = true;
  await assert.rejects(storage.headObject(key), /fixture/);
  await assert.rejects(storage.putObject({ key, body: original, contentType: "application/pdf", keepExisting: true }), /fixture/);
  denied = false;
  await storage.deleteObject(key);
  assert.equal((await storage.headObject(key)).exists, false);
});
