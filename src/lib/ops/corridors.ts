import { isUuid, opsQuery, type Row } from "./db";

// ─────────────────────────────────────────────────────────────────────────────
// Corridor management: open/close, fees, usual processing time.
//
// Changing a fee here moves the price of NEW drafts only. Applications pin
// quoted_* at draft time (scripts/init-filing-db.mjs explains why), so nobody
// half way through sees the number change under them.
//
// No applicant data lives on a corridor, so nothing here writes access_log.
// ─────────────────────────────────────────────────────────────────────────────

const camel = (k: string) => k.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase());

/** Every column, camelCased, plus whether a form is published. Generic on
 *  purpose: the catalog grows columns (processing min/max, stay, documents)
 *  and the console should show them without a second list to keep in sync. */
function rowToCorridor(r: Row): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(r)) {
    if (k === "source") continue;
    out[camel(k)] =
      v instanceof Date ? v.toISOString()
      : k.endsWith("_minor") && v != null ? Number(v)
      : v;
  }
  return out;
}

export async function listCorridorsForOps(filter: { q?: string } = {}) {
  const q = filter.q?.trim() ? `%${filter.q.trim()}%` : null;
  const rows = await opsQuery((sql) => sql`
    SELECT c.*,
           EXISTS (SELECT 1 FROM form_versions f
                   WHERE f.corridor_id = c.id AND f.status = 'published') AS has_published_form,
           (SELECT count(*)::int FROM applications a
            WHERE a.corridor_id = c.id AND a.state IN ('ready', 'submitted', 'in_progress', 'blocked')) AS live_applications
    FROM corridors c
    WHERE ${q}::text IS NULL
       OR c.display_name ILIKE ${q} OR c.destination_iso3 ILIKE ${q}
       OR c.residence_iso3 ILIKE ${q} OR c.visa_product_id ILIKE ${q}
    ORDER BY c.is_open DESC, c.residence_iso3, c.destination_iso3, c.display_name`);
  return rows.map(rowToCorridor);
}

export interface CorridorPatch {
  isOpen?: boolean;
  closedReason?: string | null;
  govtFeeMinor?: number;
  serviceFeeMinor?: number;
  processingDaysP50?: number | null;
}

const MAX_FEE_MINOR = 100_000_000; // 10 lakh rupees in paise: far above any real fee, below any typo of one.

export function parseCorridorPatch(body: Record<string, unknown>): CorridorPatch | { error: string } {
  const out: CorridorPatch = {};
  if ("isOpen" in body) {
    if (typeof body.isOpen !== "boolean") return { error: "isOpen must be true or false." };
    out.isOpen = body.isOpen;
  }
  if ("closedReason" in body) {
    const v = body.closedReason;
    if (v !== null && typeof v !== "string") return { error: "closedReason must be text or null." };
    out.closedReason = typeof v === "string" && v.trim() ? v.trim().slice(0, 300) : null;
  }
  for (const key of ["govtFeeMinor", "serviceFeeMinor"] as const) {
    if (!(key in body)) continue;
    const v = body[key];
    if (typeof v !== "number" || !Number.isSafeInteger(v) || v < 0 || v > MAX_FEE_MINOR) {
      return { error: `${key} must be a whole number of minor units, 0 to ${MAX_FEE_MINOR}.` };
    }
    out[key] = v;
  }
  if ("processingDaysP50" in body) {
    const v = body.processingDaysP50;
    if (v !== null && (typeof v !== "number" || !Number.isInteger(v) || v < 0 || v > 365)) {
      return { error: "processingDaysP50 must be 0 to 365 days, or null." };
    }
    out.processingDaysP50 = v as number | null;
  }
  if (!Object.keys(out).length) return { error: "Nothing to change." };
  return out;
}

/** One UPDATE. Opening clears closed_reason unless a reason is sent with it;
 *  an open corridor with a stale "closed because" note misleads the next
 *  person who reads the table. */
export async function patchCorridor(id: string, patch: CorridorPatch) {
  if (!isUuid(id)) return null;
  const setReason = "closedReason" in patch;
  const setP50 = "processingDaysP50" in patch;
  const [row] = await opsQuery((sql) => sql`
    UPDATE corridors c SET
      is_open = COALESCE(${patch.isOpen ?? null}::boolean, c.is_open),
      closed_reason = CASE
        WHEN ${setReason}::boolean THEN ${patch.closedReason ?? null}::text
        WHEN ${patch.isOpen ?? null}::boolean IS TRUE THEN NULL
        ELSE c.closed_reason END,
      govt_fee_minor = COALESCE(${patch.govtFeeMinor ?? null}::bigint, c.govt_fee_minor),
      service_fee_minor = COALESCE(${patch.serviceFeeMinor ?? null}::bigint, c.service_fee_minor),
      processing_days_p50 = CASE WHEN ${setP50}::boolean THEN ${patch.processingDaysP50 ?? null}::int
                                 ELSE c.processing_days_p50 END,
      updated_at = NOW()
    WHERE c.id = ${id}::uuid
    RETURNING c.*,
      EXISTS (SELECT 1 FROM form_versions f
              WHERE f.corridor_id = c.id AND f.status = 'published') AS has_published_form`);
  return row ? rowToCorridor(row) : null;
}
