// Display helpers for the console. Operators work in IST, so instants render in
// Asia/Kolkata whatever the server's own zone is.

const TZ = "Asia/Kolkata";

export function money(minor: number | null | undefined, currency: string | null | undefined): string {
  if (minor == null || !currency) return "-";
  try {
    return new Intl.NumberFormat("en-IN", { style: "currency", currency, maximumFractionDigits: 2 }).format(minor / 100);
  } catch {
    return `${(minor / 100).toFixed(2)} ${currency}`;
  }
}

export function when(isoString: string | null | undefined): string {
  if (!isoString) return "-";
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: TZ, day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false,
  }).format(new Date(isoString));
}

/** "3h", "2d": how long something has waited, for queue scanning. */
export function age(isoString: string | null | undefined, now = Date.now()): string {
  if (!isoString) return "-";
  const mins = Math.max(0, Math.round((now - new Date(isoString).getTime()) / 60000));
  if (mins < 60) return `${mins}m`;
  const hours = Math.round(mins / 60);
  return hours < 48 ? `${hours}h` : `${Math.round(hours / 24)}d`;
}

export function bytes(n: number): string {
  return n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

/** snake_case or camelCase key to a sentence-case label. */
export function humanize(key: string): string {
  const s = key.replace(/_/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase().trim();
  return s.charAt(0).toUpperCase() + s.slice(1);
}
