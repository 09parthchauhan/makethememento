import { headers } from "next/headers";

import { env } from "@/lib/env";
import { ForbiddenError } from "@/server/auth/errors";
import { requirePrivilegedIdentity } from "@/server/auth/guards";
import { clientIp } from "@/server/auth/rate-limit";
import { readJsonBody } from "@/server/http/admin-request";
import {
  MFA_NO_STORE_HEADERS,
  mfaErrorResponse,
  mfaJsonResponse,
} from "@/server/http/mfa-response";
import { isSameOrigin } from "@/server/http/same-origin";
import { verifyAdminMfa } from "@/server/services/admin-mfa";
import { mfaVerifyBodySchema } from "@/server/validators/mfa";

// Pre-MFA privileged identity only. Verifies TOTP or single-use recovery code.
export async function POST(request: Request) {
  try {
    const auth = await requirePrivilegedIdentity();
    if (!isSameOrigin(request, env.APP_URL)) {
      return mfaErrorResponse(new ForbiddenError());
    }
    const body = await readJsonBody(request, mfaVerifyBodySchema);
    if (!body.ok) {
      return new Response(body.response.body, {
        status: body.response.status,
        headers: {
          "content-type": "application/json",
          ...MFA_NO_STORE_HEADERS,
        },
      });
    }
    const ip = clientIp(await headers());
    const result = await verifyAdminMfa(auth, body.data, ip);
    return mfaJsonResponse(result, 200);
  } catch (error) {
    return mfaErrorResponse(error);
  }
}
