/** A method the app's own pay screen already chose (?m=upi&app=google_pay).
 *  The page then opens Razorpay straight on that one method, so the app's
 *  native screen is where the choice is made and this page is only the
 *  hand-off. Anything not in these lists is ignored and the full form shows. */
export interface PayChoice {
  method: "upi" | "card" | "netbanking" | "wallet";
  app: string | null;
}

const PAY_METHODS = new Set(["upi", "card", "netbanking", "wallet"]);
// Razorpay's UPI app codes for the intent flow.
const UPI_APPS = new Set(["google_pay", "phonepe", "paytm", "bhim", "cred"]);

export function parsePayChoice(url: URL): PayChoice | null {
  const method = url.searchParams.get("m");
  if (!method || !PAY_METHODS.has(method)) return null;
  const app = url.searchParams.get("app");
  return {
    method: method as PayChoice["method"],
    app: method === "upi" && app && UPI_APPS.has(app) ? app : null,
  };
}
