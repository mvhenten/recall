import assert from "node:assert/strict";
import test from "node:test";
import { SITE_KEY, secretNames, siteKeySecrets } from "./site-key.mjs";

test("generates a key when the Worker does not exist yet", () => {
  const names = secretNames({
    status: 1,
    stdout: "",
    stderr: "This Worker does not exist on your account. [code: 10007]",
  });
  assert.equal(names, null);
  const secrets = siteKeySecrets(names);
  assert.equal(Buffer.from(secrets[SITE_KEY], "base64url").length, 32);
});

test("generates a key when the Worker holds other secrets but not this one", () => {
  const names = secretNames({
    status: 0,
    stdout: JSON.stringify([{ name: "OTHER", type: "secret_text" }]),
    stderr: "",
  });
  assert.notEqual(siteKeySecrets(names), null);
});

test("keeps a key the Worker already holds", () => {
  const names = secretNames({
    status: 0,
    stdout: JSON.stringify([{ name: SITE_KEY, type: "secret_text" }]),
    stderr: "",
  });
  assert.equal(siteKeySecrets(names), null);
});

test("stops on any other failure", () => {
  assert.throws(() => secretNames({ status: 1, stdout: "", stderr: "Authentication error [code: 10000]" }));
});
