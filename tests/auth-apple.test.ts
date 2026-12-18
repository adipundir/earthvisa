import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { after, before, test } from "node:test";
import { verifyAppleIdentityToken } from "../src/lib/auth/apple";

// Identity token verification, including the nonce binding, with Apple's key
// endpoint replaced by a local key pair.

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: "jwk" }), kid: "test-kid", use: "sig", alg: "RS256" };
const realFetch = globalThis.fetch;

before(() => {
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    if (String(input) === "https://appleid.apple.com/auth/keys") return Response.json({ keys: [jwk] });
    throw new Error(`unexpected fetch ${String(input)}`);
  }) as typeof fetch;
});
after(() => {
  globalThis.fetch = realFetch;
});

function token(claims: Record<string, unknown>): string {
  const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");
  const head = `${b64({ alg: "RS256", kid: "test-kid" })}.${b64({
    iss: "https://appleid.apple.com",
    aud: process.env.APPLE_BUNDLE_ID ?? "in.earthvisa.app",
    exp: Math.floor(Date.now() / 1000) + 600,
    sub: "001234.abcdef",
    ...claims,
  })}`;
  return `${head}.${sign("RSA-SHA256", Buffer.from(head), privateKey).toString("base64url")}`;
}

const sha = (s: string) => createHash("sha256").update(s).digest("hex");

test("a token without a nonce is accepted without one (current app builds)", async () => {
  assert.equal((await verifyAppleIdentityToken(token({}))).sub, "001234.abcdef");
});

test("a token with a nonce needs the matching raw nonce", async () => {
  const t = token({ nonce: sha("raw-nonce-1") });
  assert.equal((await verifyAppleIdentityToken(t, "raw-nonce-1")).sub, "001234.abcdef");
  await assert.rejects(verifyAppleIdentityToken(t), /nonce is missing/);
  await assert.rejects(verifyAppleIdentityToken(t, "raw-nonce-2"), /does not match/);
});

test("a raw nonce sent with a token that has none is refused", async () => {
  await assert.rejects(verifyAppleIdentityToken(token({}), "raw-nonce-1"), /nonce is missing/);
});

test("signature, issuer and expiry are still checked", async () => {
  const t = token({});
  const tampered = `${t.split(".")[0]}.${Buffer.from(JSON.stringify({ sub: "x" })).toString("base64url")}.${t.split(".")[2]}`;
  await assert.rejects(verifyAppleIdentityToken(tampered), /signature/);
  await assert.rejects(verifyAppleIdentityToken(token({ iss: "https://evil.example" })), /issuer/);
  await assert.rejects(verifyAppleIdentityToken(token({ exp: 1 })), /expired/);
});
