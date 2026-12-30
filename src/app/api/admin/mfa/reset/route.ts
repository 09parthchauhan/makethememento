import { headers } from "next/headers";

import { env } from "@/lib/env";
import { ForbiddenError } from "@/server/auth/errors";
import { requireAdmin, requirePrivilegedIdentity } from "@/server/auth/guards";
import { clientIp } from "@/server/auth/rate-limit";
import { readJsonBody } from "@/server/http/admin-request";
import { mfaErrorResponse, mfaJsonResponse } from "@/server/http/mfa-response";
import { isSameOrigin } from "@/server/http/same-origin";
import { resetOwnAdminMfa } from "@/server/services/admin-mfa";
import { mfaVerifyBodySchema } from "@/server/validators/mfa";

// Verified admin only (plus fresh TOTP/recovery code). Staff and unverified
// admin sessions are refused; resets invalidate all existing sessions.
export async function POST(request: Request) {
  try {
    await requireAdmin();
    if (!isSameOrigin(request, env.APP_URL)) {
      return mfaErrorResponse(new ForbiddenError());
    }
    const auth = await requirePrivilegedIdentity();
    const body = await readJsonBody(request, mfaVerifyBodySchema);
    if (!body.ok) {
      return new Response(body.response.body, {
        status: body.response.status,
        headers: {
          "content-type": "application/json",
          "Cache-Control": "no-store",
          Pragma: "no-cache",
        },
      });
    }
    const ip = clientIp(await headers());
    const result = await resetOwnAdminMfa(auth, body.data, ip);
    return mfaJsonResponse(result, 200);
  } catch (error) {
    return mfaErrorResponse(error);
  }
}
