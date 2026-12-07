import { createCipheriv, createDecipheriv, randomBytes, type KeyObject } from "node:crypto";
import { parseP8, signEs256Jwt } from "@/lib/auth/es256";

// Sign in with Apple, server side: exchange the app's authorization code for
// a refresh token at sign-in, and revoke that token when the account is
// deleted. App Review checks the second half (TN3194): deleting an account
// must also end the app's Sign in with Apple authorization.
//
// Endpoints and parameters per Apple's Sign in with Apple REST API:
//   POST https://appleid.apple.com/auth/token  (form)
//     client_id, client_secret, code, grant_type=authorization_code
//     -> { access_token, refresh_token, id_token, ... }
//     redirect_uri is omitted: native apps never send one in the request.
//   POST https://appleid.apple.com/auth/revoke (form)
//     client_id, client_secret, token, token_type_hint=refresh_token -> 200
// client_secret is an ES256 JWT signed with the team's Sign in with Apple key:
//   header {alg: ES256, kid: APPLE_KEY_ID}
//   claims {iss: APPLE_TEAM_ID, iat, exp, aud: https://appleid.apple.com,
//           sub: the bundle id (the client_id of a native app)}
//
// Entirely optional. With none of the variables set, sign-in works exactly as
// before and deletion simply has no token to revoke. Partially set refuses
// start (see authConfigErrors), because a half-configured exchange would fail
// on every sign-in and look like an Apple outage.

const APPLE_ORIGIN = "https://appleid.apple.com";
const TIMEOUT_MS = 5_000;

type Environment = Record<string, string | undefined>;

export const APPLE_TOKEN_VARS = [
  "APPLE_TEAM_ID",
  "APPLE_KEY_ID",
  "APPLE_PRIVATE_KEY",
  "APPLE_TOKEN_ENC_KEY",
] as const;

export interface AppleTokenConfig {
  teamId: string;
  keyId: string;
  key: KeyObject;
  /** AES-256-GCM key for the stored refresh token. */
  encKey: Buffer;
  /** The bundle id: Apple's client_id for a native app. */
  clientId: string;
}

let cached: { fingerprint: string; config: AppleTokenConfig } | null = null;

/** The exchange/revoke configuration, or null when none of it is set.
 *  Throws on a partial or malformed configuration. */
export function appleTokenConfig(env: Environment = process.env): AppleTokenConfig | null {
  const values = APPLE_TOKEN_VARS.map((name) => env[name]?.trim() ?? "");
  if (values.every((v) => !v)) return null;
  const fingerprint = values.join("\u0000") + (env.APPLE_BUNDLE_ID ?? "");
  if (cached?.fingerprint === fingerprint) return cached.config;

  const [teamId, keyId, privateKey, encKeyB64] = values;
  APPLE_TOKEN_VARS.forEach((name, i) => {
    if (!values[i]) throw new Error(`${name} is required when any of ${APPLE_TOKEN_VARS.join(", ")} is set`);
  });
  if (!/^[A-Z0-9]{10}$/.test(teamId)) throw new Error("APPLE_TEAM_ID must be the 10-character team id");
  if (!/^[A-Z0-9]{10}$/.test(keyId)) throw new Error("APPLE_KEY_ID must be the 10-character key id");
  let key: KeyObject;
  try {
    key = parseP8(privateKey);
  } catch {
    throw new Error("APPLE_PRIVATE_KEY must be the .p8 Sign in with Apple key (EC P-256, PEM)");
  }
  const encKey = Buffer.from(encKeyB64, "base64");
  if (encKey.length !== 32) throw new Error("APPLE_TOKEN_ENC_KEY must be 32 bytes, base64");

  const config = {
    teamId,
    keyId,
    key,
    encKey,
    clientId: env.APPLE_BUNDLE_ID?.trim() || "in.earthvisa.app",
  };
  cached = { fingerprint, config };
  return config;
}

function clientSecret(cfg: AppleTokenConfig): string {
  const now = Math.floor(Date.now() / 1000);
  // Five minutes: it is minted per request, so there is no reason to let a
  // leaked one live for the six months Apple would allow.
  return signEs256Jwt(
    { iss: cfg.teamId, iat: now, exp: now + 300, aud: APPLE_ORIGIN, sub: cfg.clientId },
    cfg.keyId,
    cfg.key,
  );
}

async function postForm(
  fetchImpl: typeof fetch,
  path: string,
  form: Record<string, string>,
): Promise<Response> {
  const res = await fetchImpl(`${APPLE_ORIGIN}${path}`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(form).toString(),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) {
    // Apple's error body is {error: "invalid_grant"} and similar: safe to log,
    // and the only clue to which half of the setup is wrong.
    const detail = await res.text().catch(() => "");
    throw new Error(`Apple ${path} answered ${res.status} ${detail.slice(0, 200)}`);
  }
  return res;
}

/** Exchanges an authorization code for a refresh token.
 *
 *  The id_token Apple returns must name the same subject as the identity
 *  token already verified for this sign-in. It arrived over TLS straight from
 *  Apple, so its claims are trustworthy without a signature check; the point
 *  of comparing is that a client cannot attach someone ELSE's authorization
 *  code to its own sign-in. Returns null when Apple issued no refresh token. */
export async function exchangeAuthorizationCode(
  code: string,
  expectedSub: string,
  cfg: AppleTokenConfig,
  fetchImpl: typeof fetch = fetch,
): Promise<string | null> {
  const res = await postForm(fetchImpl, "/auth/token", {
    client_id: cfg.clientId,
    client_secret: clientSecret(cfg),
    code,
    grant_type: "authorization_code",
  });
  const body = (await res.json()) as { refresh_token?: unknown; id_token?: unknown };
  if (typeof body.id_token === "string") {
    const payload = JSON.parse(
      Buffer.from(body.id_token.split(".")[1] ?? "", "base64url").toString("utf8") || "{}",
    ) as { sub?: unknown };
    if (payload.sub !== expectedSub) throw new Error("authorization code belongs to a different Apple ID");
  }
  return typeof body.refresh_token === "string" && body.refresh_token ? body.refresh_token : null;
}

/** Revokes a refresh token. Apple answers 200 for an already-revoked token
 *  too, so this is safe to repeat. */
export async function revokeRefreshToken(
  refreshToken: string,
  cfg: AppleTokenConfig,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  await postForm(fetchImpl, "/auth/revoke", {
    client_id: cfg.clientId,
    client_secret: clientSecret(cfg),
    token: refreshToken,
    token_type_hint: "refresh_token",
  });
}

// ── Storage encryption ───────────────────────────────────────────────────────
//
// AES-256-GCM, "v1.<iv>.<tag>.<ciphertext>" in base64url. The account id is
// bound in as additional data, so a ciphertext copied onto another account's
// row fails to decrypt instead of revoking the wrong person's authorization.

export function encryptRefreshToken(token: string, accountId: string, cfg: AppleTokenConfig): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", cfg.encKey, iv);
  cipher.setAAD(Buffer.from(`apple-refresh:${accountId}`));
  const ct = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
  return ["v1", iv, cipher.getAuthTag(), ct].map((p) => (typeof p === "string" ? p : p.toString("base64url"))).join(".");
}

export function decryptRefreshToken(stored: string, accountId: string, cfg: AppleTokenConfig): string {
  const [version, iv, tag, ct] = stored.split(".");
  if (version !== "v1" || !iv || !tag || !ct) throw new Error("unrecognised refresh token format");
  const decipher = createDecipheriv("aes-256-gcm", cfg.encKey, Buffer.from(iv, "base64url"));
  decipher.setAAD(Buffer.from(`apple-refresh:${accountId}`));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(ct, "base64url")), decipher.final()]).toString("utf8");
}
