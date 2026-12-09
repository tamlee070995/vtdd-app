import { cookies } from "next/headers";
import { verifySignedSessionToken } from "./auth-session";
import { getCurrentStaffFromCookies, STAFF_SESSION_COOKIE } from "./staff-auth";
import { FEE_SESSION_COOKIE, sharedFeeActor, tradeinFeeActor } from "./tradein-fee-auth";

export async function currentFeeSession(touch = false) {
  const jar = await cookies();
  const local = tradeinFeeActor(jar.get(FEE_SESSION_COOKIE)?.value, touch);
  if (local) return local;
  const token = jar.get(STAFF_SESSION_COOKIE)?.value;
  const signed = token && verifySignedSessionToken(token, "staff");
  if (!signed || !token) return null;
  const staff = await getCurrentStaffFromCookies().catch(() => null);
  if (!staff || staff.maNV !== signed.sub || staff.forceSetup || staff.mustChangePassword) return null;
  return sharedFeeActor({ code: staff.maNV, token, issued: signed.iat, expires: signed.exp }, touch);
}
