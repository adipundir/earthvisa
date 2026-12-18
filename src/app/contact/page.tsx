import type { Metadata } from "next";
import Link from "@/components/AppLink";
import { LEGAL_ENTITY } from "@/lib/legal-entity";

// Contact details for the company behind Earth Visa. Payment gateways and app
// stores both look for a page like this with the legal name and a postal address.

export const metadata: Metadata = {
  title: "Contact",
  description: "How to reach Earth Visa, and the company that operates it.",
  alternates: { canonical: "https://earthvisa.in/contact" },
};

export default function ContactPage() {
  return (
    <main className="mx-auto w-full max-w-3xl px-5 py-14 sm:px-8">
      <h1 className="text-[34px] font-extrabold tracking-tight text-ink">Contact</h1>

      <div className="mt-10 space-y-10 text-[16px] leading-relaxed text-ink-2">
        <section className="space-y-3">
          <h2 className="text-[20px] font-bold text-ink">Email</h2>
          <p>
            <a className="text-accent underline underline-offset-2" href={`mailto:${LEGAL_ENTITY.email}`}>
              {LEGAL_ENTITY.email}
            </a>{" "}
            for questions about a visa application, a payment, a refund, your data or anything on the
            site. Include your reference code (it looks like EV-K7M2-Q9RT) if you have one.
          </p>
          <p>
            If you applied in the app, Message Earth Visa on the trip reaches the same people and keeps
            the conversation with your application.
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="text-[20px] font-bold text-ink">Company</h2>
          <p>
            Earth Visa is a brand of {LEGAL_ENTITY.name}, a company incorporated in India.
          </p>
          <dl className="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-2 text-[15px]">
            <dt className="text-ink-3">Legal name</dt>
            <dd className="text-ink">{LEGAL_ENTITY.name}</dd>
            <dt className="text-ink-3">CIN</dt>
            <dd className="text-ink">{LEGAL_ENTITY.cin}</dd>
            <dt className="text-ink-3">Registered address</dt>
            <dd className="text-ink">{LEGAL_ENTITY.address}</dd>
          </dl>
        </section>
      </div>

      <div className="mt-14 flex flex-wrap gap-5 border-t border-hair pt-6 text-[14.5px]">
        <Link className="text-accent" href="/support">
          Help
        </Link>
        <Link className="text-accent" href="/refunds">
          Refund policy
        </Link>
        <Link className="text-accent" href="/terms">
          Terms of use
        </Link>
        <Link className="text-accent" href="/privacy">
          Privacy policy
        </Link>
      </div>
    </main>
  );
}
