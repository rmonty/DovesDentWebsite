import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { onRequestPost } from "../functions/api/upload.js";
import { installCaches } from "./caches.js";

const cache = installCaches();

function jpegFile(bytes = [0xff, 0xd8, 0xff, 0xe0, 0, 16], name = "dent.jpg", type = "text/plain") {
  return new File([new Uint8Array(bytes)], name, { type });
}

function uploadRequest(file, ip = "203.0.113.30") {
  const body = new FormData();
  if (file) body.set("file", file);
  return new Request("https://doves.example/api/upload", {
    method: "POST",
    headers: { "cf-connecting-ip": ip },
    body,
  });
}

beforeEach(() => cache.reset());

test("upload refuses a missing bucket, a non-image, and an empty or oversized file", async () => {
  const unconfigured = await onRequestPost({
    request: uploadRequest(jpegFile()),
    env: {},
  });
  assert.equal(unconfigured.status, 500);

  const text = await onRequestPost({
    request: uploadRequest(new File([new TextEncoder().encode("not a photo")], "note.txt")),
    env: { UPLOADS: { async put() {} } },
  });
  assert.equal(text.status, 415);

  const empty = await onRequestPost({
    request: uploadRequest(new File([], "empty.jpg")),
    env: { UPLOADS: { async put() {} } },
  });
  assert.equal(empty.status, 400);

  const huge = await onRequestPost({
    request: uploadRequest(jpegFile(), "203.0.113.31"),
    env: { UPLOADS: { async put() {} }, UPLOAD_MAX_BYTES: "4" },
  });
  assert.equal(huge.status, 413);
});

test("upload stores the detected type, not the browser's claimed type", async () => {
  let saved = null;
  const response = await onRequestPost({
    request: uploadRequest(jpegFile(undefined, "C:\\photos\\dent.jpg", "application/octet-stream"), "203.0.113.32"),
    env: {
      UPLOADS: {
        async put(key, _file, options) {
          saved = { key, contentType: options.httpMetadata.contentType, name: options.customMetadata.originalName };
        },
      },
    },
  });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.match(body.key, /^estimates\/\d{4}-\d{2}-\d{2}\/[0-9a-f-]{36}\.jpg$/);
  assert.equal(saved.contentType, "image/jpeg");
  assert.equal(saved.name, "dent.jpg");
});
