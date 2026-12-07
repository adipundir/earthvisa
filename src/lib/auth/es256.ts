import { createPrivateKey, sign, type KeyObject } from "node:crypto";

// ES256 JWTs, signed with an Apple .p8 key. Two callers need exactly this and
// nothing more: the Sign in with Apple client secret and the APNs provider
// token. node:crypto does it in a few lines, and both are credentials where a
// JWT dependency would be one more party able to mint them.

/** Parses a .p8 (PKCS#8 PEM) key. Environment variables often carry the PEM
 *  with literal "\n" escapes instead of newlines, so those are restored first.
 *  Throws unless it is an EC P-256 private key, the only kind Apple issues. */
export function parseP8(pem: string): KeyObject {
  const key = createPrivateKey(pem.replace(/\\n/g, "\n").trim());
  if (key.asymmetricKeyType !== "ec" || key.asymmetricKeyDetails?.namedCurve !== "prime256v1") {
    throw new Error("key is not an EC P-256 private key");
  }
  return key;
}

/** Signs `claims` as a compact JWS with alg ES256 and the given key id.
 *  JOSE wants the raw r||s signature, not DER, hence ieee-p1363. */
export function signEs256Jwt(claims: Record<string, unknown>, keyId: string, key: KeyObject): string {
  const enc = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");
  const input = `${enc({ alg: "ES256", kid: keyId })}.${enc(claims)}`;
  const signature = sign("sha256", Buffer.from(input), { key, dsaEncoding: "ieee-p1363" });
  return `${input}.${signature.toString("base64url")}`;
}
