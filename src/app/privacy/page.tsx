import type { Metadata } from "next";
import Link from "@/components/AppLink";
import { LEGAL_ENTITY } from "@/lib/legal-entity";

// Privacy policy.
//
// Written against what the code actually does, not from a template. Every claim
// here is checkable against a file: /api/subscribe, /api/report, /api/auth/*,
// /api/applications/*, /api/checkouts/*, /api/devices, src/lib/subscribers.ts,
// src/lib/reports.ts, src/lib/auth/store.ts, src/lib/filing/*, src/lib/payments/*,
// src/lib/notify/*, src/lib/edge.ts, and the analytics scripts in layout.tsx. If
// any of those change, this page changes in the same commit.
//
// Required by App Store Guideline 5.1.1(i) before the iOS app can be submitted,
// and required independently of the app because the site already collects
// personal data.

export const metadata: Metadata = {
  title: "Privacy Policy",
  description:
    "What Earth Visa collects, why, who processes it, and how to have it deleted.",
  alternates: { canonical: "https://earthvisa.in/privacy" },
};

const UPDATED = "18 December 2026";

export default function PrivacyPage() {
  return (
    <main className="mx-auto w-full max-w-3xl px-5 py-14 sm:px-8">
      <h1 className="text-[34px] font-extrabold tracking-tight text-ink">Privacy policy</h1>
      <p className="mt-2 text-[14px] text-ink-3">Last updated {UPDATED}</p>

      <div className="mt-10 space-y-10 text-[16px] leading-relaxed text-ink-2">
        <section className="space-y-3">
          <h2 className="text-[20px] font-bold text-ink">The short version</h2>
          <p>
            You can use Earth Visa without giving us anything. Looking up whether you need a visa
            requires no account, no email address and no sign-in, on the website and in the iOS app.
            In the app, the whole dataset is stored on your device, so those lookups do not reach us
            at all.
          </p>
          <p>
            We only hold personal data when you deliberately give it to us: by creating an account,
            applying for a visa through the app, reporting an inaccuracy, asking to be notified, or
            claiming an Earthling profile.
          </p>
          <p>
            Earth Visa is operated by {LEGAL_ENTITY.name} (CIN {LEGAL_ENTITY.cin}), {LEGAL_ENTITY.address},
            which is responsible for the personal data described here. Write to{" "}
            <a className="text-accent underline underline-offset-2" href="mailto:hello@earthvisa.in">
              hello@earthvisa.in
            </a>{" "}
            about anything in this policy.
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="text-[20px] font-bold text-ink">What we collect, and when</h2>

          <h3 className="pt-2 text-[16.5px] font-semibold text-ink">If you create an account in the iOS app</h3>
          <p>
            We store your email address if you sign in with a code sent by email, the identifier and
            email address Apple gives us if you use Sign in with Apple, or your phone number if you
            sign in with one. If you use Sign in with Apple and choose to hide your address, Apple
            gives us a relay address and never your real one. We also store a session token so you
            stay signed in, and your name if you add it.
          </p>
          <p>
            Verification codes are stored only as a one-way hash, never as the code itself, and are
            deleted as soon as they are used or expire.
          </p>

          <h3 className="pt-2 text-[16.5px] font-semibold text-ink">If you apply for a visa through the app</h3>
          <p>
            An application needs what the destination&apos;s government asks for, so we store, for each
            traveller: the details in their passport (names, sex, dates and place of birth,
            nationality, passport number and dates), contact details and address, travel dates and
            where they will stay, any other answers the visa form needs, and the documents attached,
            such as the passport bio page, a photo and supporting documents. We also store the
            messages you exchange with us and a record of every step the application goes through.
          </p>
          <p>
            We use this only to check, prepare and file that application with the destination&apos;s
            government, its official visa portal or the visa centre it appoints, to tell you how it is
            going, to answer you, and to refund you when our refund policy says so. Only the Earth Visa
            team members handling your application can open it, and every time they do is logged.
          </p>
          <p>
            When you pay, Razorpay processes the payment. We receive the amount, its status and
            Razorpay&apos;s reference numbers, never your card, UPI or bank details. If you allow
            notifications, we store the token Apple gives us to send them to your phone.
          </p>

          <h3 className="pt-2 text-[16.5px] font-semibold text-ink">If you report an inaccuracy</h3>
          <p>
            We store the page you were on, your message, any source link you provide, your email
            address if you choose to give one, and your IP address. The IP is used to stop one person
            flooding the form and for nothing else.
          </p>

          <h3 className="pt-2 text-[16.5px] font-semibold text-ink">If you ask to be notified</h3>
          <p>
            We store your email address, the passports you asked us to watch, and your IP address for
            the same rate-limiting reason.
          </p>

          <h3 className="pt-2 text-[16.5px] font-semibold text-ink">If you claim an Earthling profile</h3>
          <p>
            We store the username you choose, your email address, the passports and credentials you
            selected, and the resulting reach figure. A claimed profile is public by design: that is
            the point of the feature.
          </p>

          <h3 className="pt-2 text-[16.5px] font-semibold text-ink">When you simply browse the website</h3>
          <p>
            Cloudflare, which delivers the site, tells us the two-letter country your request came
            from so we can guess your passport. We do not store it. We count visits with our own
            self-hosted analytics (Umami): it sets no cookies, keeps no IP addresses and builds no
            profile of you, and the numbers never leave our servers. Our servers keep request logs
            (including IP address) for up to a year for security.
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="text-[20px] font-bold text-ink">What the iOS app does not do</h2>
          <p>
            The app contains no advertising identifier, no tracking SDK, no third-party analytics and
            no crash-reporting service. It does not ask for your location. It works offline for visa
            information. It contacts us to check for updated visa data and, if you sign in, to keep
            your applications in step, upload the documents you attach, and register for
            notifications if you allow them.
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="text-[20px] font-bold text-ink">Documents</h2>
          <p>
            Documents you attach to an application go straight from your phone to our own servers
            in India over an encrypted connection, and are stored on encrypted disks. Visa documents a government issues to you are stored the same way so you can
            open them in the app. Your passport and photo are scanned on your phone: the scan itself
            does not leave it unless you attach it to an application.
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="text-[20px] font-bold text-ink">Who else processes your data</h2>
          <ul className="ml-5 list-disc space-y-1.5">
            <li>
              Cloudflare, which delivers the website and the app&apos;s connection to our servers.
            </li>
            <li>
              Nobody hosts your data for us: our servers, database and document storage are our own
              machines in India.
            </li>
            <li>Razorpay, for payments.</li>
            <li>Resend and Zoho, for email we send and receive.</li>
            <li>Apple, if you use Sign in with Apple, and to deliver notifications.</li>
            <li>
              The government, official visa portal or visa centre of the country you apply to, which
              receives what its application asks for when we file.
            </li>
          </ul>
          <p>We do not sell your data, and we do not share it for advertising.</p>
        </section>

        <section className="space-y-3">
          <h2 className="text-[20px] font-bold text-ink">How long we keep it</h2>
          <p>
            Account data, applications and their documents are kept until you delete your account,
            or until you ask us to delete a particular application sooner. Records of payments and
            refunds (amounts, dates and references, without documents) are kept for as long as
            Indian tax and accounting law requires. Verification codes are deleted within minutes.
            Rate-limiting records are deleted within hours. Inaccuracy reports are kept while we check
            them against official sources and then deleted. Earthling profiles are kept until you ask
            us to remove them.
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="text-[20px] font-bold text-ink">Deleting your data</h2>
          <p>
            In the iOS app, go to Account and choose Delete account. That permanently removes your
            account, your applications, their documents and your notification tokens, and it cannot
            be undone. Payment records the law requires us to keep are kept without them. Visa
            information keeps working without an account.
          </p>
          <p>
            For anything else, including an Earthling profile, a newsletter sign-up or a report you
            filed, email{" "}
            <a className="text-accent underline underline-offset-2" href="mailto:privacy@earthvisa.in">
              privacy@earthvisa.in
            </a>{" "}
            and we will delete it.
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="text-[20px] font-bold text-ink">Your rights</h2>
          <p>
            Depending on where you live, you may have the right to access, correct, export or delete
            the personal data we hold about you, and to object to how we use it. This includes rights
            under the EU and UK GDPR and, in India, under the Digital Personal Data Protection Act.
            Write to{" "}
            <a className="text-accent underline underline-offset-2" href="mailto:privacy@earthvisa.in">
              privacy@earthvisa.in
            </a>{" "}
            and we will respond.
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="text-[20px] font-bold text-ink">Children</h2>
          <p>
            Earth Visa is not directed at children and we do not knowingly collect data from anyone
            under 13, or under 18 in India without a parent or guardian consenting. If you believe a
            child has given us data, write to us and we will delete it.
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="text-[20px] font-bold text-ink">Changes</h2>
          <p>
            If this policy changes we will update the date at the top. If a change materially affects
            what we collect, we will say so in the app and on the site rather than changing it quietly.
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="text-[20px] font-bold text-ink">Contact</h2>
          <p>
            <a className="text-accent underline underline-offset-2" href="mailto:privacy@earthvisa.in">
              privacy@earthvisa.in
            </a>
          </p>
        </section>
      </div>

      <div className="mt-14 border-t border-hair pt-6 text-[14.5px]">
        <Link className="text-accent" href="/terms">
          Terms of use
        </Link>
      </div>
    </main>
  );
}
