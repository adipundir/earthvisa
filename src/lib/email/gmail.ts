import "server-only";

import { randomUUID } from "node:crypto";
import { GoogleAuth } from "google-auth-library";
import { getGmailConfig } from "@/lib/gcp-config";

const GMAIL_SEND_SCOPE = "https://www.googleapis.com/auth/gmail.send";
const CLOUD_PLATFORM_SCOPE = "https://www.googleapis.com/auth/cloud-platform";
const TOKEN_AUDIENCE = "https://oauth2.googleapis.com/token";

let cachedToken: { value: string; expiresAt: number } | null = null;
const auth = new GoogleAuth({ scopes: [CLOUD_PLATFORM_SCOPE] });

function encodeHeader(value: string): string {
  if (/[\r\n]/.test(value)) throw new Error("email header contains a newline");
  return `=?UTF-8?B?${Buffer.from(value, "utf8").toString("base64")}?=`;
}

function encodeRawMessage(value: string): string {
  return Buffer.from(value, "utf8").toString("base64url");
}

async function delegatedAccessToken(): Promise<string> {
  if (cachedToken && cachedToken.expiresAt > Date.now() + 60_000) {
    return cachedToken.value;
  }

  const { delegatedUser, serviceAccountEmail } = getGmailConfig();
  const now = Math.floor(Date.now() / 1000);
  const payload = JSON.stringify({
    iss: serviceAccountEmail,
    sub: delegatedUser,
    scope: GMAIL_SEND_SCOPE,
    aud: TOKEN_AUDIENCE,
    iat: now,
    exp: now + 3600,
  });

  const client = await auth.getClient();
  const signed = await client.request<{ signedJwt?: string }>({
    url:
      "https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/" +
      `${encodeURIComponent(serviceAccountEmail)}:signJwt`,
    method: "POST",
    data: { payload },
  });
  if (!signed.data.signedJwt) {
    throw new Error("IAM Credentials did not return a signed JWT");
  }

  const tokenResponse = await fetch(TOKEN_AUDIENCE, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: signed.data.signedJwt,
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!tokenResponse.ok) {
    throw new Error(`Google OAuth token exchange failed (${tokenResponse.status})`);
  }

  const token = (await tokenResponse.json()) as {
    access_token?: string;
    expires_in?: number;
  };
  if (!token.access_token) throw new Error("Google OAuth response had no access token");
  cachedToken = {
    value: token.access_token,
    expiresAt: Date.now() + Math.max(60, token.expires_in ?? 3600) * 1000,
  };
  return cachedToken.value;
}

export async function sendWorkspaceEmail(input: {
  to: string;
  subject: string;
  text: string;
  html: string;
}): Promise<string> {
  const { from } = getGmailConfig();
  const to = input.to.trim().toLowerCase();
  if (!/^[^\s@<>\r\n]+@[^\s@<>\r\n]+\.[^\s@<>\r\n]+$/.test(to)) {
    throw new Error("recipient is not a valid email address");
  }

  const boundary = `earthvisa_${randomUUID()}`;
  const raw = [
    `From: ${from}`,
    `To: ${to}`,
    `Subject: ${encodeHeader(input.subject)}`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    "",
    `--${boundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: 8bit",
    "",
    input.text,
    `--${boundary}`,
    'Content-Type: text/html; charset="UTF-8"',
    "Content-Transfer-Encoding: 8bit",
    "",
    input.html,
    `--${boundary}--`,
    "",
  ].join("\r\n");

  const response = await fetch(
    "https://gmail.googleapis.com/gmail/v1/users/me/messages/send",
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${await delegatedAccessToken()}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ raw: encodeRawMessage(raw) }),
      signal: AbortSignal.timeout(10_000),
    },
  );
  if (!response.ok) {
    throw new Error(`Gmail API send failed (${response.status})`);
  }
  const result = (await response.json()) as { id?: string };
  return result.id ?? "";
}
