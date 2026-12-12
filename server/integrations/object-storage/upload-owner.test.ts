import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { ObjectStorageService, objectStorageClient } from "./objectStorage";

test("an upload belongs to its authenticated uploader, object and environment", async (t) => {
  const service = new ObjectStorageService();
  const owner = randomUUID();
  const id = randomUUID();
  const path = `/objects/uploads/${id}`;
  const previous = process.env.REPLIT_DEPLOYMENT;
  t.after(() => {
    if (previous === undefined) delete process.env.REPLIT_DEPLOYMENT;
    else process.env.REPLIT_DEPLOYMENT = previous;
  });
  process.env.REPLIT_DEPLOYMENT = "0";
  t.mock.method(service, "getPrivateObjectDir", () => "/test/private");
  let tags: Record<string, string> = {};
  let exists = true;
  t.mock.method(objectStorageClient, "bucket", () => ({
    file: () => ({
      save: async (_data: Buffer, options: { metadata: { metadata: typeof tags } }) => {
        tags = options.metadata.metadata;
      },
      exists: async () => [exists],
      getMetadata: async () => [{ metadata: tags }],
    }),
  }));
  await service.uploadObjectEntity(id, Buffer.from("image"), "image/png", "qa.png", owner);
  assert.ok(!JSON.stringify(tags).includes(owner));
  assert.equal(await service.isUploadOwner(path, owner), true);
  assert.equal(await service.isUploadOwner(path, randomUUID()), false);
  assert.equal(await service.isUploadOwner(`/objects/uploads/${randomUUID()}`, owner), false);
  assert.equal(await service.isUploadOwner(`/objects/band-imports/${id}`, owner), false);
  process.env.REPLIT_DEPLOYMENT = "1";
  assert.equal(await service.isUploadOwner(path, owner), false);
  process.env.REPLIT_DEPLOYMENT = "0";
  tags.importScope = "archive";
  assert.equal(await service.isUploadOwner(path, owner), false);
  tags = {};
  assert.equal(await service.isUploadOwner(path, owner), false);
  exists = false;
  assert.equal(await service.isUploadOwner(path, owner), false);
});
