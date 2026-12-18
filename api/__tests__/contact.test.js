const test = require("node:test");
const assert = require("node:assert/strict");
const handler = require("../contact.js");

function mockRes() {
  return {
    statusCode: 200,
    headersSet: {},
    body: null,
    setHeader(k, v) {
      this.headersSet[k] = v;
    },
    status(c) {
      this.statusCode = c;
      return this;
    },
    json(b) {
      this.body = b;
      return this;
    },
  };
}

function withEnv(patched, fn) {
  const saved = {};
  for (const k of Object.keys(patched)) {
    saved[k] = process.env[k];
    if (patched[k] === undefined) delete process.env[k];
    else process.env[k] = patched[k];
  }
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      for (const k of Object.keys(saved)) {
        if (saved[k] === undefined) delete process.env[k];
        else process.env[k] = saved[k];
      }
    });
}

test("contact: rejects non-POST with 405 and Allow header", async () => {
  const res = mockRes();
  await handler({ method: "GET" }, res);
  assert.equal(res.statusCode, 405);
  assert.equal(res.headersSet.Allow, "POST");
});

test("contact: rejects malformed JSON body with 400", async () => {
  const res = mockRes();
  await handler({ method: "POST", body: "{not-json" }, res);
  assert.equal(res.statusCode, 400);
  assert.equal(res.body.ok, false);
});

test("contact: validates required fields and email format", async () => {
  const res = mockRes();
  await handler(
    { method: "POST", body: { name: "", email: "not-an-email", message: "" } },
    res
  );
  assert.equal(res.statusCode, 400);
  assert.equal(res.body.ok, false);
});

test("contact: returns mailto_fallback when no provider env is configured", async () => {
  await withEnv(
    {
      RESEND_API_KEY: undefined,
      WEB3FORMS_ACCESS_KEY: undefined,
      NOTIFY_WEBHOOK_URL: undefined,
    },
    async () => {
      const res = mockRes();
      await handler(
        {
          method: "POST",
          body: {
            name: "Alex",
            email: "alex@example.com",
            track: "AI Agent",
            message: "Hello from the test suite",
          },
        },
        res
      );
      assert.equal(res.statusCode, 200);
      assert.deepEqual(res.body, { ok: true, mode: "mailto_fallback" });
    }
  );
});
