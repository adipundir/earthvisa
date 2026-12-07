import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { OPS_COOKIE, operatorForSession } from "@/lib/ops/auth";
import { isOpsConfigured } from "@/lib/ops/config";
import { requestCodeAction, verifyCodeAction } from "../actions";
import { btn, btnPrimary, Flash, input, label, meta, one } from "../ui";

export default async function OpsLogin({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  if (await operatorForSession((await cookies()).get(OPS_COOKIE)?.value)) redirect("/ops");
  const email = one(sp.email) ?? "";
  const sent = one(sp.sent) === "1";

  return (
    <main className="mx-auto flex min-h-full max-w-[380px] flex-col justify-center px-4 py-16">
      <h1 className="mb-6 text-[28px] font-extrabold tracking-[-0.02em]">Earth Visa ops</h1>
      {!isOpsConfigured() ? (
        <p className={meta}>The ops console is not configured on this server.</p>
      ) : !sent ? (
        <form action={requestCodeAction} className="flex flex-col gap-3">
          <label className="flex flex-col gap-1">
            <span className={label}>Work email</span>
            <input className={`${input} h-10`} type="email" name="email" required autoFocus autoComplete="email" defaultValue={email} />
          </label>
          <button className={`${btnPrimary} h-10`} type="submit">Email me a code</button>
        </form>
      ) : (
        <>
          <Flash error={one(sp.error)} />
          <p className={`${meta} mb-3`}>If {email} is on the ops list, a 6 digit code is on its way. It works for 10 minutes.</p>
          <form action={verifyCodeAction} className="flex flex-col gap-3">
            <input type="hidden" name="email" value={email} />
            <label className="flex flex-col gap-1">
              <span className={label}>Code</span>
              <input
                className={`${input} h-10 text-[18px] tracking-[0.2em] tabular-nums`}
                name="code" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} required autoFocus autoComplete="one-time-code"
              />
            </label>
            <button className={`${btnPrimary} h-10`} type="submit">Sign in</button>
          </form>
          <form action={requestCodeAction} className="mt-3">
            <input type="hidden" name="email" value={email} />
            <button className={btn} type="submit">Send a new code</button>
          </form>
        </>
      )}
    </main>
  );
}
