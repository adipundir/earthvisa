import type { Metadata } from "next";
import Link from "@/components/AppLink";
import { LEGAL_ENTITY } from "@/lib/legal-entity";

// Refund policy for the visa application service in the iOS app.
//
// Every promise here maps to code: withdrawal is POST /api/applications/:id/withdraw
// (allowed before an operator files, i.e. draft, collecting, ready), a paid
// withdrawal inserts a `refunds` row with reason `withdrawn_before_filing` that
// the payments worker sends to Razorpay, an operator recording a refusal
// (transitionApplication in src/lib/ops/applications.ts) inserts a `refusal`
// refund for the service fee only, and the other reasons below are the
// `refunds.reason` values in scripts/init-filing-db.mjs. If the withdraw rules,
// the refusal refund or the refund worker change, this page changes in the same
// commit.

export const metadata: Metadata = {
  title: "Refund Policy",
  description:
    "When Earth Visa refunds the government fee and the Earth Visa fee for an application, and how to ask.",
  alternates: { canonical: "https://earthvisa.in/refunds" },
};

const UPDATED = "23 December 2026";

export default function RefundsPage() {
  return (
    <main className="mx-auto w-full max-w-3xl px-5 py-14 sm:px-8">
      <h1 className="text-[34px] font-extrabold tracking-tight text-ink">Refund policy</h1>
      <p className="mt-2 text-[14px] text-ink-3">Last updated {UPDATED}</p>

      <div className="mt-10 space-y-10 text-[16px] leading-relaxed text-ink-2">
        <section className="space-y-3">
          <h2 className="text-[20px] font-bold text-ink">The short version</h2>
          <p>
            Until we file your application with the government, you can withdraw it in the app and
            get back everything you paid. If the government refuses your visa, we refund the Earth
            Visa fee in full. You do not need to ask.
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="text-[20px] font-bold text-ink">What you pay</h2>
          <p>
            Every application shows two amounts before you pay: the government fee, which we pass on
            to the government when we file, and the Earth Visa fee, which pays for checking,
            preparing and filing your application. Payments are processed by Razorpay.
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="text-[20px] font-bold text-ink">Before we file: a full refund</h2>
          <p>
            Open the trip in the app and choose Withdraw application. While the status shows that the
            application is with Earth Visa and not yet filed, withdrawing refunds both fees in full to
            the payment method you used. We start the refund the same day; banks usually take 5 to 7
            working days to show it.
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="text-[20px] font-bold text-ink">If we cannot file it</h2>
          <p>
            If we find that we cannot file your application, for example because the official portal
            does not accept it for your passport, we tell you and refund both fees in full.
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="text-[20px] font-bold text-ink">After we file</h2>
          <p>
            Filing pays the government fee to the government. Governments keep it, whether the visa
            is granted or refused, so we cannot refund it.
          </p>
          <p>
            If the visa is refused, we refund the Earth Visa fee in full. The refund starts on its own
            when we record the decision, and goes back to the payment method you used. Banks usually
            take 5 to 7 working days to show it.
          </p>
          <p>
            If you want to know what the decision says or what your options are, message us.
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="text-[20px] font-bold text-ink">If we make a mistake</h2>
          <p>
            If an application is refused or held up because we filed something different from what
            you gave us, we refile it at no cost to you or refund both fees, whichever you prefer.
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="text-[20px] font-bold text-ink">Charged twice</h2>
          <p>
            If a payment goes through twice for the same application, the extra payment is refunded
            in full. Message us with your reference code if you see one.
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="text-[20px] font-bold text-ink">How to ask</h2>
          <p>
            In the app, use Withdraw application or Message Earth Visa on the trip. Or email{" "}
            <a className="text-accent underline underline-offset-2" href="mailto:hello@earthvisa.in">
              hello@earthvisa.in
            </a>{" "}
            with your reference code, which looks like EV-K7M2-Q9RT.
          </p>
          <p>
            Payments and refunds are handled by {LEGAL_ENTITY.name}, which operates Earth Visa.
            Refunds go back to the card, UPI account or bank account you paid from.
          </p>
        </section>
      </div>

      <div className="mt-14 flex gap-5 border-t border-hair pt-6 text-[14.5px]">
        <Link className="text-accent" href="/terms">
          Terms of use
        </Link>
        <Link className="text-accent" href="/support">
          Help
        </Link>
      </div>
    </main>
  );
}
