import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { accessMeta, type AccessMeta } from "./access";
import { OPS_COOKIE, operatorForSession, type Operator } from "./auth";

// Console pages and server actions. The API authenticates from the Request it
// is handed (auth.ts); pages and actions only have Next's request APIs.

/** The signed-in operator, or a redirect to /ops/login. Every console page and
 *  every server action calls this first: a page that forgets is an open door
 *  onto the passport vault, and the test suite renders each page without a
 *  session to prove none does. */
export async function requireOperator(): Promise<Operator> {
  const token = (await cookies()).get(OPS_COOKIE)?.value;
  const op = await operatorForSession(token);
  if (!op) redirect("/ops/login");
  return op;
}

/** access_log context for a page render or action. */
export async function pageAccessMeta(reason?: string): Promise<AccessMeta> {
  // clientIp reads only headers; a bare Request carries them.
  return accessMeta(new Request("http://ops.invalid/", { headers: await headers() }), reason);
}
