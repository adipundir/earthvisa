import type { Corridor } from "@/lib/filing/store";
import { MOCK_INTERVIEW_JOURNEY } from "@/lib/filing/mock-interview.mjs";

export interface Journey {
  steps: { icon: string; title: string }[];
  carry: string[];
  portal: { name: string; url: string } | null;
}

/** The catalog as GET /api/corridors returns it: visas only unless the client
 *  asks for every kind, each corridor with the steps it really takes. */
export function catalogFor(
  corridors: Corridor[],
  opts: { allKinds: boolean; journeyFor: (iso3: string, productId: string) => Journey },
): (Corridor & { journey: Journey })[] {
  return corridors
    .filter((c) => opts.allKinds || c.productKind === "visa")
    .map((c) => ({
      ...c,
      journey:
        c.productKind === "mock_interview"
          ? { steps: MOCK_INTERVIEW_JOURNEY.map((s) => ({ ...s })), carry: [], portal: null }
          : opts.journeyFor(c.destinationIso3, c.visaProductId),
    }));
}
