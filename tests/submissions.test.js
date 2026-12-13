import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { onRequestGet, onRequestPost } from "../functions/api/submissions.js";
import { installCaches } from "./caches.js";
import { makeFirebaseSigner } from "./firebase-token.js";

const cache = installCaches();
const PROJECT = "doves-test";
const signer = makeFirebaseSigner(PROJECT);
const SUBMISSION_ID = "2026-06-01T12:00:00.000Z-aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const PHOTO = "estimates/2026-06-01/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee.jpg";

function authed(method, token, body) {
  return new Request("https://doves.example/api/submissions", {
    method,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      "content-type": "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
  });
}

function memoryKv(seed = {}) {
  const map = new Map(Object.entries(seed));
  return {
    map,
    async get(key, type) {
      const value = map.get(key);
      if (value == null) return null;
      return type === "json" ? JSON.parse(value) : value;
    },
    async put(key, value) {
      map.set(key, value);
    },
    async delete(key) {
      map.delete(key);
    },
    async list({ prefix }) {
      const keys = [...map.keys()].filter((name) => name.startsWith(prefix)).map((name) => ({ name }));
      return { keys, list_complete: true };
    },
  };
}

beforeEach(() => {
  cache.reset();
  globalThis.fetch = async () =>
    new Response(JSON.stringify({ keys: [signer.jwk] }), {
      status: 200,
      headers: { "cache-control": "max-age=60" },
    });
});

test("submissions stay closed without storage, a token, or an admin email", async () => {
  const missingStore = await onRequestGet({
    request: authed("GET"),
    env: { SUBMISSIONS: undefined },
  });
  assert.equal(missingStore.status, 500);

  const anonymous = await onRequestGet({
    request: authed("GET"),
    env: { SUBMISSIONS: memoryKv(), FIREBASE_PROJECT_ID: PROJECT, ADMIN_EMAILS: "owner@doves.example" },
  });
  assert.equal(anonymous.status, 401);

  const stranger = await onRequestGet({
    request: authed("GET", signer.token({ email: "guest@example.com" })),
    env: { SUBMISSIONS: memoryKv(), FIREBASE_PROJECT_ID: PROJECT, ADMIN_EMAILS: "owner@doves.example" },
  });
  assert.equal(stranger.status, 403);

  const expired = await onRequestGet({
    request: authed("GET", signer.token({ exp: Math.floor(Date.now() / 1000) - 10 })),
    env: { SUBMISSIONS: memoryKv(), FIREBASE_PROJECT_ID: PROJECT, ADMIN_EMAILS: "owner@doves.example" },
  });
  assert.equal(expired.status, 401);

  const unconfigured = await onRequestGet({
    request: authed("GET", signer.token()),
    env: { SUBMISSIONS: memoryKv(), FIREBASE_PROJECT_ID: PROJECT, ADMIN_EMAILS: "" },
  });
  assert.equal(unconfigured.status, 500);
});

test("an admin can read a request and delete it with its photo", async () => {
  const record = {
    id: SUBMISSION_ID,
    createdAt: "2026-06-01T12:00:00.000Z",
    name: "Ada Lovelace",
    phone: "8065550100",
    email: "ada@example.com",
    damage: "Hail",
    imageKeys: [PHOTO, "../etc/passwd"],
  };
  const kv = memoryKv({ [`submissions/${SUBMISSION_ID}`]: JSON.stringify(record) });
  const deleted = [];
  const uploads = {
    async delete(keys) {
      deleted.push(...keys);
    },
  };
  const env = {
    SUBMISSIONS: kv,
    UPLOADS: uploads,
    FIREBASE_PROJECT_ID: PROJECT,
    ADMIN_EMAILS: "owner@doves.example",
    IMAGE_SIGNING_KEY: "signing-secret",
  };

  const listed = await onRequestGet({ request: authed("GET", signer.token()), env });
  assert.equal(listed.status, 200);
  const body = await listed.json();
  assert.equal(body.count, 1);
  assert.equal(body.submissions[0].phone, "8065550100");
  assert.equal(body.submissions[0].images.length, 1);
  assert.match(body.submissions[0].images[0].url, /^\/api\/image\?/);

  const badId = await onRequestPost({
    request: authed("POST", signer.token(), { action: "delete", id: "../nope" }),
    env,
  });
  assert.equal(badId.status, 400);

  const removed = await onRequestPost({
    request: authed("POST", signer.token(), { action: "delete", id: SUBMISSION_ID }),
    env,
  });
  assert.equal(removed.status, 200);
  assert.deepEqual(deleted, [PHOTO]);
  assert.equal(kv.map.has(`submissions/${SUBMISSION_ID}`), false);
});

test("cleanup removes old unreferenced photos and keeps live ones", async () => {
  const kv = memoryKv({
    [`submissions/${SUBMISSION_ID}`]: JSON.stringify({ imageKeys: [PHOTO] }),
  });
  const oldOrphan = "estimates/2026-01-01/bbbbbbbb-bbbb-4ccc-8ddd-eeeeeeeeeeee.jpg";
  const freshOrphan = "estimates/2026-06-12/cccccccc-bbbb-4ccc-8ddd-eeeeeeeeeeee.jpg";
  const deleted = [];
  const uploads = {
    async list() {
      return {
        objects: [
          { key: PHOTO, uploaded: "2026-01-01T00:00:00.000Z", size: 10 },
          { key: oldOrphan, uploaded: "2026-01-01T00:00:00.000Z", size: 20 },
          { key: freshOrphan, uploaded: new Date().toISOString(), size: 30 },
        ],
        truncated: false,
      };
    },
    async delete(keys) {
      deleted.push(...keys);
    },
  };

  const response = await onRequestPost({
    request: authed("POST", signer.token(), { action: "cleanup" }),
    env: {
      SUBMISSIONS: kv,
      UPLOADS: uploads,
      FIREBASE_PROJECT_ID: PROJECT,
      ADMIN_EMAILS: "Owner@Doves.example",
    },
  });
  assert.equal(response.status, 200);
  assert.deepEqual(deleted, [oldOrphan]);
  const body = await response.json();
  assert.equal(body.kept, 2);
});
