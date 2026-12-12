import type { Metadata } from "next";
import Link from "@/components/AppLink";

// Help and support. Also the App Store "Support URL" for the iOS app, so it must
// answer the questions a person who just paid will ask, and give a way to reach
// a human that does not need the app to be working.

export const metadata: Metadata = {
  title: "Help",
  description: "How to apply for a visa with Earth Visa, pay, track it, withdraw it, and reach a person.",
  alternates: { canonical: "https://earthvisa.in/support" },
};

const QUESTIONS: { q: string; a: React.ReactNode }[] = [
  {
    q: "How do I apply?",
    a: (
      <>
        In the Earth Visa app, open a destination and choose Start application. You add your trip,
        scan each traveller&apos;s passport, take their photo, attach any documents the visa needs, and
        pay. We check everything and file it with the government for you.
      </>
    ),
  },
  {
    q: "How do I pay?",
    a: (
      <>
        With UPI, a card or netbanking, through Razorpay. We never see your card or UPI details. You
        see the government fee and the Earth Visa fee separately before you pay.
      </>
    ),
  },
  {
    q: "How do I know what is happening?",
    a: (
      <>
        The Trips tab shows every step with its date: received, checked, filed, decided. If you allow
        notifications, the app tells you when anything changes or when we need something from you.
        Decision times are the government&apos;s, so we show when applications are usually decided,
        not a promise.
      </>
    ),
  },
  {
    q: "Where is my visa?",
    a: (
      <>
        When the government issues it, it appears on the trip in the app, where you can view, share
        or save it. Print it if the destination asks for a paper copy.
      </>
    ),
  },
  {
    q: "Can I change something after paying?",
    a: (
      <>
        Message us from the trip straight away. Until we file, we can usually correct it. After
        filing, changes depend on the government.
      </>
    ),
  },
  {
    q: "How do I withdraw and get a refund?",
    a: (
      <>
        Before we file, choose Withdraw application on the trip for a full refund. The details are in
        our{" "}
        <Link className="text-accent underline underline-offset-2" href="/refunds">
          refund policy
        </Link>
        .
      </>
    ),
  },
  {
    q: "How do I delete my account?",
    a: (
      <>
        In the app, open Account and choose Delete account. It removes your account, your
        applications and their documents. See our{" "}
        <Link className="text-accent underline underline-offset-2" href="/privacy">
          privacy policy
        </Link>{" "}
        for what we keep by law.
      </>
    ),
  },
];

export default function SupportPage() {
  return (
    <main className="mx-auto w-full max-w-3xl px-5 py-14 sm:px-8">
      <h1 className="text-[34px] font-extrabold tracking-tight text-ink">Help</h1>

      <div className="mt-10 space-y-10 text-[16px] leading-relaxed text-ink-2">
        <section className="space-y-3">
          <h2 className="text-[20px] font-bold text-ink">Talk to a person</h2>
          <p>
            In the app, open Account and choose Help, or use Message Earth Visa on any trip so we can
            see the application you mean. Or email{" "}
            <a className="text-accent underline underline-offset-2" href="mailto:hello@earthvisa.in">
              hello@earthvisa.in
            </a>
            , with your reference code (it looks like EV-K7M2-Q9RT) if it is about an application.
          </p>
        </section>

        {QUESTIONS.map(({ q, a }) => (
          <section key={q} className="space-y-3">
            <h2 className="text-[20px] font-bold text-ink">{q}</h2>
            <p>{a}</p>
          </section>
        ))}
      </div>

      <div className="mt-14 flex gap-5 border-t border-hair pt-6 text-[14.5px]">
        <Link className="text-accent" href="/terms">
          Terms of use
        </Link>
        <Link className="text-accent" href="/privacy">
          Privacy policy
        </Link>
        <Link className="text-accent" href="/refunds">
          Refund policy
        </Link>
      </div>
    </main>
  );
}
