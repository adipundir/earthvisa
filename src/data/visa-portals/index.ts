// Research into each destination's official visa portal: what it asks, what it
// costs, how an operator files on it, and what could not be confirmed. Read by
// the ops application page; the parts the app uses are distilled into
// src/lib/filing/visa-specs.mjs. Brief and rules: ./BRIEF.md.
//
// Static imports, so the files ship inside the standalone build.
import BHR from "./BHR.json";
import ETH from "./ETH.json";
import GEO from "./GEO.json";
import HKG from "./HKG.json";
import IDN from "./IDN.json";
import KEN from "./KEN.json";
import KHM from "./KHM.json";
import LAO from "./LAO.json";
import LKA from "./LKA.json";
import MDG from "./MDG.json";
import MMR from "./MMR.json";
import OMN from "./OMN.json";
import TJK from "./TJK.json";
import TZA from "./TZA.json";
import UGA from "./UGA.json";
import UZB from "./UZB.json";
import VNM from "./VNM.json";
import ZMB from "./ZMB.json";
import ZWE from "./ZWE.json";

export interface PortalResearch {
  iso3: string;
  researched_on: string;
  portal: { name: string; url: string; account_required: boolean | null; captcha: boolean | null };
  third_party_filing: { allowed: string; evidence: string; applicant_declaration: string | null };
  payment: { methods: string[]; currency: string; surcharge: string | null; indian_cards_work: string; refundable: string | null };
  products: {
    visa_product_id: string;
    official_name: string;
    fee: string;
    processing: string;
    matches_our_product: boolean | string;
    notes: string | null;
  }[];
  filing_playbook: string[];
  after_approval: { result_document: string; delivered_by: string; on_arrival: string };
  unverified: string[];
  sources: string[];
}

const ALL = [BHR, ETH, GEO, HKG, IDN, KEN, KHM, LAO, LKA, MDG, MMR, OMN, TJK, TZA, UGA, UZB, VNM, ZMB, ZWE] as unknown as PortalResearch[];
const BY_ISO3 = new Map(ALL.map((r) => [r.iso3, r]));

/** Null when this destination has not been researched. */
export function portalResearch(iso3: string): PortalResearch | null {
  return BY_ISO3.get(iso3) ?? null;
}
