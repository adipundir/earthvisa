// The one branded email layout, with its plain-text twin.
//
// Deliberately small: a heading, a few paragraphs, at most one action, and a
// quiet footer. Brand red appears ONLY on the action (copy rule: red means
// "do this"). System font stack led by Archivo, which most mail clients will
// not have, so the fallbacks are the real design.

const FONT = "Archivo,-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif";
const RED = "#D9251C";
const INK = "#0B0E14";
const MUTED = "#525E6E";

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export interface EmailContent {
  heading: string;
  paragraphs: string[];
  action?: { label: string; url: string };
  /** Shown large and spaced, for a one-time code. */
  code?: string;
}

export function renderEmail(content: EmailContent): { html: string; text: string } {
  const { heading, paragraphs, action, code } = content;
  const p = (t: string) =>
    `<p style="margin:14px 0 0;font-size:15px;line-height:1.6;color:${MUTED}">${escapeHtml(t)}</p>`;
  const html = `<!doctype html>
<html><body style="margin:0;background:#ffffff">
<div style="margin:0 auto;max-width:520px;padding:36px 24px;font-family:${FONT};color:${INK}">
  <p style="margin:0;font-size:14px;font-weight:700;color:${INK}">Earth Visa</p>
  <h1 style="margin:20px 0 0;font-size:24px;line-height:1.25;letter-spacing:-0.02em;font-weight:800">${escapeHtml(heading)}</h1>
  ${code ? `<p style="margin:22px 0 0;font-size:32px;font-weight:800;letter-spacing:0.18em;color:${INK}">${escapeHtml(code)}</p>` : ""}
  ${paragraphs.map(p).join("\n  ")}
  ${
    action
      ? `<p style="margin:26px 0 0"><a href="${escapeHtml(action.url)}" style="display:inline-block;padding:13px 26px;background:${RED};color:#ffffff;text-decoration:none;border-radius:8px;font-size:15px;font-weight:600">${escapeHtml(action.label)}</a></p>`
      : ""
  }
  <p style="margin:28px 0 0;padding-top:16px;border-top:1px solid #E2E6EB;font-size:12.5px;color:${MUTED}">Earth Visa, earthvisa.in</p>
</div>
</body></html>`;

  const text = [
    heading,
    ...(code ? ["", code] : []),
    ...paragraphs.flatMap((t) => ["", t]),
    ...(action ? ["", `${action.label}: ${action.url}`] : []),
    "",
    "Earth Visa, earthvisa.in",
  ].join("\n");
  return { html, text };
}
