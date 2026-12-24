import { type PayChoice, parsePayChoice } from "@/lib/payments/pay-choice";
import { payPageData, type PayPageData } from "@/lib/payments/checkouts";
import { PaymentsStoreUnavailableError } from "@/lib/payments/store";

// GET /pay/[id]?t=<pay token>
//
// The page the app opens in a WKWebView sheet to take the payment. A route
// handler returning a complete HTML document, not a page.tsx, on purpose: the
// root layout wraps every page in the site's navigation, footer, launch banner
// and the Clarity session recorder, and none of those belong on a payment
// screen (a session recorder least of all). Still server-rendered per request.
//
// Hard rules for this response:
//   - noindex and no-store: the URL carries a capability.
//   - Referrer-Policy no-referrer: otherwise the pay token rides along in the
//     Referer header to Razorpay's script and frames.
//   - frame-ancestors 'none': nobody gets to wrap our pay button in theirs.
//
// Outcome hand-off to the app is a navigation to
//   earthvisa://checkout/<id>?status=paid|failed|cancelled|pending
// which the app intercepts to close the sheet and then asks the server for the
// truth (GET /api/checkouts/:id). In a plain browser that navigation goes
// nowhere, so the page also shows the outcome itself.

export const dynamic = "force-dynamic";

const BRAND_RED = "#B23528";

const HEADERS = {
  "content-type": "text/html; charset=utf-8",
  "cache-control": "no-store",
  "x-robots-tag": "noindex, nofollow",
  "referrer-policy": "no-referrer",
  "content-security-policy": "frame-ancestors 'none'",
  "x-content-type-options": "nosniff",
};

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

function money(minor: number, currency: string): string {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency,
    minimumFractionDigits: minor % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(minor / 100);
}

/** JSON for an inline <script>: `<` escaped so a value can never close it. */
const scriptJson = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

function documentHtml(title: string, main: string, script = ""): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex, nofollow">
<meta name="referrer" content="no-referrer">
<meta name="color-scheme" content="light">
<title>${escapeHtml(title)} | Earth Visa</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Archivo:wdth,wght@100..125,400..850&display=swap">
<style>
  *{box-sizing:border-box}
  html,body{margin:0;background:#F6F7F9;color:#0B0E14}
  body{font-family:Archivo,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;font-size:16px;line-height:1.6;
       -webkit-font-smoothing:antialiased;font-variant-numeric:tabular-nums}
  main{max-width:480px;margin:0 auto;padding:24px 20px calc(32px + env(safe-area-inset-bottom))}
  .brand{font-weight:750;font-size:15px;letter-spacing:-0.01em;margin:0 0 28px}
  h1{font-size:28px;line-height:1.15;font-weight:820;font-stretch:115%;letter-spacing:-0.02em;margin:0 0 6px}
  .sub{color:#525E6E;margin:0 0 24px}
  .card{background:#fff;border:1px solid #E2E6EB;border-radius:12px;padding:4px 16px}
  .traveller{padding:14px 0;border-bottom:1px solid #E2E6EB}
  .traveller:last-child{border-bottom:0}
  .name{font-weight:650;margin:0}
  .ref{color:#525E6E;font-size:13px;font-weight:500;margin:0 0 6px}
  .row{display:flex;justify-content:space-between;gap:12px;color:#525E6E;font-size:15px}
  .total{display:flex;justify-content:space-between;align-items:baseline;padding:18px 2px 0;margin:0 0 20px}
  .total span:first-child{font-weight:650}
  .total span:last-child{font-size:28px;font-weight:820;font-stretch:115%;letter-spacing:-0.02em}
  button,.button{display:flex;align-items:center;justify-content:center;width:100%;min-height:56px;border-radius:8px;
         font:inherit;font-weight:700;font-size:17px;border:0;cursor:pointer;text-decoration:none}
  .pay{background:${BRAND_RED};color:#fff}
  .pay[disabled]{opacity:.6;cursor:default}
  .secondary{background:#fff;color:#0B0E14;border:1px solid #E2E6EB;margin-top:12px}
  button:focus-visible,.button:focus-visible{outline:3px solid ${BRAND_RED};outline-offset:2px}
  .note{color:#525E6E;font-size:14px;margin:16px 0 0}
  .status{font-weight:650;margin:16px 0 0;min-height:1.6em}
  .chip{display:inline-block;font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.04em;
        background:#FFF4D6;color:#7A5200;border-radius:6px;padding:2px 8px;margin:0 0 12px}
  [hidden]{display:none!important}
  /* Hand-off from the app's own pay screen: only the outcome shows. */
  .handoff main>*:not(#status):not(#back){display:none}
  .handoff main{padding-top:40vh;text-align:center}
</style>
</head>
<body>
<main>
<p class="brand">Earth Visa</p>
${main}
</main>
${script}
</body>
</html>`;
}

function messagePage(status: number, title: string, body: string, appLink: string | null): Response {
  const main = `<h1>${escapeHtml(title)}</h1>
<p class="sub">${escapeHtml(body)}</p>
${appLink ? `<a class="button pay" href="${escapeHtml(appLink)}">Return to the app</a>` : ""}`;
  return new Response(documentHtml(title, main), { status, headers: HEADERS });
}

function displayFor(choice: PayChoice | null) {
  if (!choice) {
    // UPI first (what most Indian customers pay with), every other method
    // still listed below it.
    return {
      blocks: { upi: { name: "Pay with UPI", instruments: [{ method: "upi" }] } },
      sequence: ["block.upi"],
      preferences: { show_default_blocks: true },
    };
  }
  const instrument =
    choice.method === "upi"
      ? { method: "upi", flows: ["intent"], ...(choice.app ? { apps: [choice.app] } : {}) }
      : { method: choice.method };
  return {
    blocks: { chosen: { name: "Pay", instruments: [instrument] } },
    sequence: ["block.chosen"],
    preferences: { show_default_blocks: false },
  };
}

function payPage(data: PayPageData, token: string, choice: PayChoice | null = null): Response {
  const { checkout, provider, contact, testPayment } = data;
  const travellers = checkout.items
    .map((item, i) => {
      const name = item.travellerName ?? `Traveller ${i + 1}`;
      const govt = item.govtFeeMinor
        ? `<div class="row"><span>Government fee</span><span>${money(item.govtFeeMinor, checkout.currency)}</span></div>`
        : "";
      return `<div class="traveller">
<p class="name">${escapeHtml(name)}</p>
<p class="ref">${escapeHtml(item.referenceCode)}</p>
${govt}
<div class="row"><span>${item.productKind === "mock_interview" ? "Mock interview, 45 minutes" : "Earth Visa fee"}</span><span>${money(item.serviceFeeMinor, checkout.currency)}</span></div>
</div>`;
    })
    .join("\n");
  const total = money(checkout.amountMinor, checkout.currency);
  const many = checkout.items.length > 1;
  // A checkout of only mock interviews is worded as one; anything with a visa
  // in it keeps the visa wording.
  const interview = checkout.items.length > 0 && checkout.items.every((i) => i.productKind === "mock_interview");

  const unavailable = !provider || !checkout.providerOrderId;
  const actions = unavailable
    ? `<p class="status">Payments are not available right now. Please try again later.</p>`
    : provider.kind === "test"
      ? `<span class="chip">Test mode</span>
<button class="pay" id="pay" type="button">Pay (test)</button>
<button class="button secondary" id="fail" type="button">Fail (test)</button>`
      : `<button class="pay" id="pay" type="button">Pay ${total}</button>`;

  const main = `<h1>${interview ? "Pay for your mock interview" : many ? `Pay for ${checkout.items.length} travellers` : "Pay for your visa"}</h1>
<p class="sub">${checkout.state === "failed" ? "The last attempt did not go through. You can try again." : "One payment covers everything below."}</p>
<div class="card">
${travellers}
</div>
<div class="total"><span>Total</span><span>${total}</span></div>
${actions}
<p class="status" id="status" role="status" aria-live="polite"></p>
<a class="button secondary" id="back" href="#" hidden>Return to the app</a>
<p class="note">${interview ? "45 minutes with an expert on Google Meet. We confirm your time by email." : "Earth Visa files your application. The government makes the decision."}${provider?.kind === "razorpay" ? " Payments are processed securely by Razorpay." : ""}</p>`;

  if (unavailable) return new Response(documentHtml("Pay", main), { status: 200, headers: HEADERS });

  const config = {
    id: checkout.id,
    token,
    // Relative: same origin as this page, whatever host the proxy answered on.
    verifyUrl: `/api/checkouts/${checkout.id}/razorpay/verify`,
    test: testPayment,
    autostart: choice !== null,
    razorpay:
      provider.kind === "razorpay"
        ? {
            key: provider.keyId,
            order_id: checkout.providerOrderId,
            amount: checkout.amountMinor,
            currency: checkout.currency,
            name: "Earth Visa",
            description: interview
              ? "US visa mock interview"
              : many ? `Visa applications for ${checkout.items.length} travellers` : "Visa application",
            prefill: {
              ...(contact.email ? { email: contact.email } : {}),
              ...(contact.phone ? { contact: contact.phone } : {}),
            },
            notes: { checkoutId: checkout.id },
            theme: { color: BRAND_RED },
            config: { display: displayFor(choice) },
          }
        : null,
  };

  // Plain ES5-ish JS: it runs inside whatever WKWebView the phone has.
  const script = `${provider.kind === "razorpay" ? '<script src="https://checkout.razorpay.com/v1/checkout.js"></script>\n' : ""}<script>
(function () {
  var C = ${scriptJson(config)};
  var statusEl = document.getElementById("status");
  var payBtn = document.getElementById("pay");
  var failBtn = document.getElementById("fail");
  var back = document.getElementById("back");
  var MESSAGES = {
    paid: "Payment received. Return to the Earth Visa app to continue.",
    pending: "We are confirming your payment. Return to the Earth Visa app to see its status.",
    failed: "The payment did not go through. Return to the app to try again.",
    cancelled: "Payment cancelled. Return to the app whenever you are ready."
  };
  function say(text) { statusEl.textContent = text; }
  function busy(on) { if (payBtn) payBtn.disabled = on; if (failBtn) failBtn.disabled = on; }
  function finish(status) {
    var url = "earthvisa://checkout/" + C.id + "?status=" + status;
    back.href = url;
    if (status === "paid") { if (payBtn) payBtn.hidden = true; if (failBtn) failBtn.hidden = true; }
    say(MESSAGES[status]);
    back.hidden = false;
    busy(status === "paid");
    window.location.href = url;
  }
  function post(body) {
    body.t = C.token;
    return fetch(C.verifyUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body)
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) { return { status: r.status, body: j }; });
    });
  }
  function verify(body, attempt) {
    attempt = attempt || 0;
    return post(body).then(function (res) {
      if (res.status >= 500 && attempt < 2) throw new Error("retry");
      return res;
    }).catch(function () {
      if (attempt >= 2) return { status: 0, body: {} };
      return new Promise(function (ok) { setTimeout(ok, 1000 * (attempt + 1)); })
        .then(function () { return verify(body, attempt + 1); });
    });
  }
  function onSuccess(body) {
    busy(true);
    say("Confirming your payment");
    verify(body).then(function (res) {
      var c = res.body && res.body.checkout;
      if (c && c.state === "paid") return finish("paid");
      if (res.status === 400 || res.status === 404) return finish("failed");
      finish("pending");
    });
  }
  function reportFailure(reason) {
    return post({ failed: true, reason: reason || null }).catch(function () {});
  }

  if (C.test) {
    payBtn.addEventListener("click", function () {
      onSuccess({
        razorpay_order_id: C.test.orderId,
        razorpay_payment_id: C.test.paymentId,
        razorpay_signature: C.test.signature
      });
    });
    failBtn.addEventListener("click", function () {
      busy(true);
      reportFailure("Test failure").then(function () { finish("failed"); });
    });
    return;
  }

  var failedReason = null;
  payBtn.addEventListener("click", function () {
    if (typeof window.Razorpay !== "function") {
      say("The payment form did not load. Check your connection and try again.");
      return;
    }
    var options = C.razorpay;
    options.handler = function (r) { onSuccess(r); };
    options.modal = {
      confirm_close: true,
      ondismiss: function () {
        if (failedReason) {
          busy(true);
          reportFailure(failedReason).then(function () { finish("failed"); });
        } else {
          finish("cancelled");
        }
      }
    };
    var rzp = new window.Razorpay(options);
    // A failed attempt keeps the form open so the customer can retry with
    // another method; only closing the form after a failure counts as failed.
    rzp.on("payment.failed", function (r) {
      failedReason = (r && r.error && r.error.description) || "Payment did not go through";
    });
    rzp.open();
  });
  // Chosen in the app: straight to the method, no second Pay button.
  if (C.autostart) {
    document.body.classList.add("handoff");
    payBtn.click();
  }
})();
</script>`;

  return new Response(documentHtml("Pay", main, script), { status: 200, headers: HEADERS });
}

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const url = new URL(req.url);
  const token = url.searchParams.get("t") ?? "";

  let data: PayPageData | null;
  try {
    data = token ? await payPageData(id, token) : null;
  } catch (err) {
    if (!(err instanceof PaymentsStoreUnavailableError)) throw err;
    return messagePage(503, "Please try again", "Something went wrong on our side. Please try again in a moment.", null);
  }
  if (!data) {
    return messagePage(404, "Link not valid", "This payment link does not work. Go back to the Earth Visa app and try again.", null);
  }

  const appLink = (status: string) => `earthvisa://checkout/${data.checkout.id}?status=${status}`;
  switch (data.checkout.state) {
    case "paid":
      return messagePage(200, "Payment received", "Return to the Earth Visa app to continue.", appLink("paid"));
    case "expired":
      return messagePage(
        200,
        "This link has expired",
        "Go back to the Earth Visa app to start the payment again.",
        appLink("cancelled"),
      );
    default:
      return payPage(data, token, parsePayChoice(url));
  }
}
