import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { onRequestPost } from "../functions/api/contact.js";
import { installCaches } from "./caches.js";

const cache = installCaches();

const VALID_KEY = "estimates/2026-06-01/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee.jpg";

function formRequest(fields, ip = "203.0.113.10") {
  return new Request("https://doves.example/api/contact", {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      "cf-connecting-ip": ip,
    },
    body: new URLSearchParams(fields),
  });
}

function env(overrides = {}) {
  const sent = [];
  const stored = [];
  return {
    sent,
    stored,
    CONTACT_EMAIL: "shop@doves.example",
    SUBMISSIONS: {
      async put(key, value) {
        stored.push({ key, value });
      },
    },
    UPLOADS: {
      async head(key) {
        return key === VALID_KEY ? { key } : null;
      },
    },
    MAILER: {
      async fetch() {
        sent.push(true);
        return new Response("ok", { status: 200 });
      },
    },
    ...overrides,
  };
}

beforeEach(() => cache.reset());

test("contact rejects a body that is not a form", async () => {
  const response = await onRequestPost({
    request: new Request("https://doves.example/api/contact", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    }),
    env: env(),
  });
  assert.equal(response.status, 415);
});

test("a honeypot submission looks successful and is not stored", async () => {
  const box = env();
  const response = await onRequestPost({
    request: formRequest({
      companyWebsite: "https://spam.example",
      fname: "Bot",
      lname: "Net",
      phone: "8065550100",
      damage: "Hail",
    }),
    env: box,
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true });
  assert.equal(box.stored.length, 0);
  assert.equal(box.sent.length, 0);
});

test("required inspection fields are enforced", async () => {
  const response = await onRequestPost({
    request: formRequest({ fname: "Ada", lname: "Lovelace" }),
    env: env(),
  });
  assert.equal(response.status, 400);
  assert.equal((await response.json()).error, "Missing required fields.");
});

test("a request is kept when email is down, and dropped keys are ignored", async () => {
  const box = env({
    MAILER: {
      async fetch() {
        throw new Error("mailer down");
      },
    },
  });
  const response = await onRequestPost({
    request: formRequest({
      fname: "Ada",
      lname: "Lovelace",
      phone: "8065550100",
      damage: "Hail",
      imageKeys: JSON.stringify([VALID_KEY, "../secret.jpg", VALID_KEY]),
    }),
    env: box,
  });
  assert.equal(response.status, 200);
  assert.equal(box.stored.length, 1);
  const record = JSON.parse(box.stored[0].value);
  assert.deepEqual(record.imageKeys, [VALID_KEY]);
  assert.equal(record.phone, "8065550100");
});

test("the visitor gets an error only when the request is stored nowhere", async () => {
  const response = await onRequestPost({
    request: formRequest({
      fname: "Ada",
      lname: "Lovelace",
      phone: "8065550100",
      damage: "Hail",
    }),
    env: env({
      SUBMISSIONS: undefined,
      MAILER: {
        async fetch() {
          return new Response("no", { status: 502 });
        },
      },
    }),
  });
  assert.equal(response.status, 502);
});

test("a second request from the same address is rate limited", async () => {
  const box = env();
  const fields = { fname: "Ada", lname: "Lovelace", phone: "8065550100", damage: "Hail" };
  const first = await onRequestPost({ request: formRequest(fields, "203.0.113.20"), env: box });
  const second = await onRequestPost({ request: formRequest(fields, "203.0.113.20"), env: box });
  assert.equal(first.status, 200);
  assert.equal(second.status, 429);
});
