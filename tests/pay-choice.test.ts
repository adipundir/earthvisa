import { test } from "node:test";
import assert from "node:assert/strict";
import { parsePayChoice } from "../src/lib/payments/pay-choice";

const at = (q: string) => parsePayChoice(new URL(`https://earthvisa.in/pay/x?t=1${q}`));

test("the app's chosen method opens Razorpay on that method only", () => {
  assert.equal(at(""), null, "no choice: the full form");
  assert.deepEqual(at("&m=upi&app=google_pay"), { method: "upi", app: "google_pay" });
  assert.deepEqual(at("&m=upi"), { method: "upi", app: null }, "any UPI app");
  assert.deepEqual(at("&m=card&app=google_pay"), { method: "card", app: null }, "an app only means something for UPI");
  assert.deepEqual(at("&m=netbanking"), { method: "netbanking", app: null });
  assert.equal(at("&m=emi"), null, "unknown methods fall back to the full form");
  assert.deepEqual(at("&m=upi&app=<script>"), { method: "upi", app: null }, "unknown apps are dropped");
});
