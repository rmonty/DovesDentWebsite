import assert from "node:assert/strict";
import { test } from "node:test";
import mailer from "../mailer-worker/src/index.js";

test("the mailer accepts only a complete message and reports a send failure", async () => {
  const get = await mailer.fetch(new Request("https://mailer.internal/send", { method: "GET" }), {});
  assert.equal(get.status, 405);

  const invalid = await mailer.fetch(
    new Request("https://mailer.internal/send", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{",
    }),
    {},
  );
  assert.equal(invalid.status, 400);

  const incomplete = await mailer.fetch(
    new Request("https://mailer.internal/send", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ to: "shop@doves.example" }),
    }),
    {},
  );
  assert.equal(incomplete.status, 400);

  let sent = null;
  const ok = await mailer.fetch(
    new Request("https://mailer.internal/send", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        from: { email: "no-reply@doves.example" },
        to: "shop@doves.example",
        subject: "Inspection",
        text: "Hail damage",
        replyTo: { email: "ada@example.com" },
      }),
    }),
    {
      EMAIL: {
        async send(message) {
          sent = message;
          return { messageId: "msg-1" };
        },
      },
    },
  );
  assert.equal(ok.status, 200);
  assert.equal(sent.replyTo.email, "ada@example.com");
  assert.equal((await ok.json()).messageId, "msg-1");

  const failed = await mailer.fetch(
    new Request("https://mailer.internal/send", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        from: { email: "no-reply@doves.example" },
        to: "shop@doves.example",
        subject: "Inspection",
        text: "Hail damage",
      }),
    }),
    {
      EMAIL: {
        async send() {
          throw new Error("provider down");
        },
      },
    },
  );
  assert.equal(failed.status, 502);
});
