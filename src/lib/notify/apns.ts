import http2 from "node:http2";
import type { KeyObject } from "node:crypto";
import { parseP8, signEs256Jwt } from "@/lib/auth/es256";

// Apple Push Notification service over HTTP/2, token-based auth.
//
// node:http2 rather than a push library: the protocol is one POST per device
// with a JWT bearer, and the parts that matter (which host per device, what
// to do on 410) are ours to decide anyway.
//
//   POST /3/device/<hex token>
//     authorization: bearer <ES256 JWT {iss: team id, iat}, kid = key id>
//     apns-topic: <bundle id>, apns-push-type: alert
//   200 = accepted. 410 Unregistered, 400 BadDeviceToken and
//   400 DeviceTokenNotForTopic mean the token is dead for good: the caller
//   deletes the device row so it is never tried again.
//
// Apple rejects provider tokens older than an hour and throttles ones
// refreshed more often than every 20 minutes, so the JWT is cached for 50.

type Environment = Record<string, string | undefined>;

export const APNS_VARS = ["APNS_KEY_P8", "APNS_KEY_ID", "APNS_TEAM_ID"] as const;

export const APNS_ORIGINS = {
  sandbox: "https://api.sandbox.push.apple.com",
  production: "https://api.push.apple.com",
} as const;

export type ApnsEnvironment = keyof typeof APNS_ORIGINS;

export interface ApnsConfig {
  key: KeyObject;
  keyId: string;
  teamId: string;
  bundleId: string;
}

/** APNs configuration, or null when none of it is set. Throws on partial or
 *  malformed configuration (validated at start-up by notifyConfigErrors). */
export function apnsConfig(env: Environment = process.env): ApnsConfig | null {
  const values = APNS_VARS.map((name) => env[name]?.trim() ?? "");
  if (values.every((v) => !v)) return null;
  APNS_VARS.forEach((name, i) => {
    if (!values[i]) throw new Error(`${name} is required when any of ${APNS_VARS.join(", ")} is set`);
  });
  const [p8, keyId, teamId] = values;
  if (!/^[A-Z0-9]{10}$/.test(keyId)) throw new Error("APNS_KEY_ID must be the 10-character key id");
  if (!/^[A-Z0-9]{10}$/.test(teamId)) throw new Error("APNS_TEAM_ID must be the 10-character team id");
  let key: KeyObject;
  try {
    key = parseP8(p8);
  } catch {
    throw new Error("APNS_KEY_P8 must be the .p8 APNs key (EC P-256, PEM)");
  }
  const bundleId = env.APNS_BUNDLE_ID?.trim() || "in.earthvisa.app";
  if (!/^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/.test(bundleId)) {
    throw new Error("APNS_BUNDLE_ID must be a bundle id");
  }
  return { key, keyId, teamId, bundleId };
}

export interface PushDevice {
  token: string;
  environment: ApnsEnvironment;
  bundleId: string;
}

export interface PushMessage {
  title: string;
  body: string;
  /** Groups notifications for one application or enquiry on the lock screen. */
  threadId: string;
  /** "application:<id>" | "enquiry:<id>", opened by the app on tap. */
  route: string;
}

export type PushOutcome =
  | { ok: true }
  | { ok: false; status: number; reason: string; /** token is dead; delete it */ gone: boolean };

export interface PushSender {
  send(device: PushDevice, message: PushMessage): Promise<PushOutcome>;
  close(): void;
}

const TOKEN_TTL_MS = 50 * 60_000;
const REQUEST_TIMEOUT_MS = 10_000;
const IDLE_CLOSE_MS = 5 * 60_000;

export function createApnsSender(
  cfg: ApnsConfig,
  origins: Record<ApnsEnvironment, string> = APNS_ORIGINS,
): PushSender {
  let jwt: { value: string; at: number } | null = null;
  const sessions = new Map<string, http2.ClientHttp2Session>();

  const providerToken = (force = false): string => {
    if (!force && jwt && Date.now() - jwt.at < TOKEN_TTL_MS) return jwt.value;
    const at = Date.now();
    jwt = { value: signEs256Jwt({ iss: cfg.teamId, iat: Math.floor(at / 1000) }, cfg.keyId, cfg.key), at };
    return jwt.value;
  };

  // One long-lived connection per host, as Apple asks. Dropped from the map
  // the moment it errors or the server sends GOAWAY, so the next send dials.
  const session = (origin: string): http2.ClientHttp2Session => {
    const existing = sessions.get(origin);
    if (existing && !existing.closed && !existing.destroyed) return existing;
    const s = http2.connect(origin);
    const forget = () => {
      if (sessions.get(origin) === s) sessions.delete(origin);
    };
    s.on("error", (err) => {
      console.error("[apns] connection error:", err.message);
      forget();
    });
    s.on("goaway", forget);
    s.on("close", forget);
    s.setTimeout(IDLE_CLOSE_MS, () => s.close());
    sessions.set(origin, s);
    return s;
  };

  const post = (device: PushDevice, payload: string, token: string) => {
    const { promise, resolve, reject } = Promise.withResolvers<{ status: number; reason: string }>();
    const req = session(origins[device.environment]).request({
      ":method": "POST",
      ":path": `/3/device/${device.token}`,
      authorization: `bearer ${token}`,
      "apns-topic": device.bundleId,
      "apns-push-type": "alert",
      "apns-priority": "10",
      // A day: a status change still matters tomorrow, not next week.
      "apns-expiration": String(Math.floor(Date.now() / 1000) + 86_400),
      "content-type": "application/json",
    });
    let status = 0;
    let body = "";
    req.setEncoding("utf8");
    req.setTimeout(REQUEST_TIMEOUT_MS, () => {
      req.close(http2.constants.NGHTTP2_CANCEL);
      reject(new Error("APNs request timed out"));
    });
    req.on("response", (headers) => {
      status = Number(headers[":status"] ?? 0);
    });
    req.on("data", (chunk: string) => {
      body += chunk;
    });
    req.on("end", () => {
      let reason = "";
      try {
        const parsed: unknown = body ? JSON.parse(body) : null;
        if (parsed && typeof parsed === "object" && "reason" in parsed && typeof parsed.reason === "string") {
          reason = parsed.reason;
        }
      } catch {
        reason = body.slice(0, 100);
      }
      resolve({ status, reason });
    });
    req.on("error", reject);
    req.end(payload);
    return promise;
  };

  return {
    async send(device, message) {
      const payload = JSON.stringify({
        aps: {
          alert: { title: message.title, body: message.body },
          sound: "default",
          "thread-id": message.threadId,
        },
        route: message.route,
      });
      let res = await post(device, payload, providerToken());
      if (res.status === 403 && res.reason === "ExpiredProviderToken") {
        res = await post(device, payload, providerToken(true));
      }
      if (res.status === 200) return { ok: true };
      const gone =
        res.status === 410 ||
        (res.status === 400 && (res.reason === "BadDeviceToken" || res.reason === "DeviceTokenNotForTopic"));
      return { ok: false, status: res.status, reason: res.reason, gone };
    },
    close() {
      for (const s of sessions.values()) s.close();
      sessions.clear();
    },
  };
}
