const test = require("node:test");
const assert = require("node:assert/strict");
const handler = require("../subscribe.js");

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

test("subscribe: rejects non-POST with 405 and Allow header", async () => {
  const res = mockRes();
  await handler({ method: "GET" }, res);
  assert.equal(res.statusCode, 405);
  assert.equal(res.headersSet.Allow, "POST");
});

test("subscribe: rejects malformed JSON body with 400", async () => {
  const res = mockRes();
  await handler({ method: "POST", body: "{oops" }, res);
  assert.equal(res.statusCode, 400);
  assert.equal(res.body.ok, false);
});

test("subscribe: rejects invalid email address", async () => {
  const res = mockRes();
  await handler({ method: "POST", body: { email: "nope" } }, res);
  assert.equal(res.statusCode, 400);
  assert.equal(res.body.ok, false);
});

test("subscribe: not_configured redirect never leaks the email in the URL query", async () => {
  await withEnv(
    {
      RESEND_API_KEY: undefined,
      RESEND_AUDIENCE_ID: undefined,
      BUTTONDOWN_API_KEY: undefined,
      WEB3FORMS_ACCESS_KEY: undefined,
      NOTIFY_WEBHOOK_URL: undefined,
    },
    async () => {
      for (const [lang, expected] of [
        ["en", "/contact/"],
        ["ar", "/ar/contact/"],
      ]) {
        const res = mockRes();
        await handler({ method: "POST", body: { email: "reader@example.com", lang } }, res);
        assert.equal(res.statusCode, 200);
        assert.equal(res.body.ok, true);
        assert.equal(res.body.mode, "not_configured");
        assert.equal(res.body.redirect, expected);
        assert.ok(!res.body.redirect.includes("email"), "email must not be in redirect URL");
        assert.ok(!res.body.redirect.includes("reader@example.com"));
      }
    }
  );
});
