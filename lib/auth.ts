// Checks the Firebase login token that the browser sends with every request.
//
// Firebase signs each ID token with one of Google's public keys, so the server
// can verify it with no secret and no service account: fetch the public keys,
// check the signature, then check who issued the token and who it is for.
// Without this check the API would answer anyone who knew its URL.

import { createRemoteJWKSet, errors, jwtVerify, type JWTVerifyGetKey } from "jose";

const GOOGLE_KEYS =
  "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com";

export class AuthError extends Error {
  readonly status: number;
  constructor(message: string, status = 401) {
    super(message);
    this.name = "AuthError";
    this.status = status;
  }
}

export interface VerifiedUser {
  uid: string;
  email: string | null;
}

let remoteKeys: JWTVerifyGetKey | undefined;
function googleKeys(): JWTVerifyGetKey {
  // createRemoteJWKSet caches the keys and re-fetches when Google rotates them.
  remoteKeys ??= createRemoteJWKSet(new URL(process.env.FIREBASE_JWKS_URL || GOOGLE_KEYS));
  return remoteKeys;
}

/** Reads "Authorization: Bearer <token>". */
export function bearerToken(req: Request): string | null {
  const match = req.headers.get("authorization")?.match(/^Bearer\s+(\S+)\s*$/i);
  return match ? match[1] : null;
}

export async function verifyFirebaseToken(
  token: string,
  opts: { projectId?: string; keys?: JWTVerifyGetKey } = {},
): Promise<VerifiedUser> {
  const projectId = opts.projectId ?? process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID;
  if (!projectId) throw new AuthError("The server is missing NEXT_PUBLIC_FIREBASE_PROJECT_ID.", 500);

  try {
    const { payload } = await jwtVerify(token, opts.keys ?? googleKeys(), {
      issuer: `https://securetoken.google.com/${projectId}`,
      audience: projectId,
      algorithms: ["RS256"],
      clockTolerance: 10,
    });
    const uid = payload.sub;
    if (typeof uid !== "string" || uid.length === 0 || uid.length > 128) {
      throw new AuthError("That login isn't valid. Sign in again.");
    }
    const authTime = payload.auth_time;
    if (typeof authTime === "number" && authTime > Date.now() / 1000 + 10) {
      throw new AuthError("That login isn't valid. Sign in again.");
    }
    return { uid, email: typeof payload.email === "string" ? payload.email : null };
  } catch (e) {
    if (e instanceof AuthError) throw e;
    if (e instanceof errors.JWTExpired) throw new AuthError("Your login expired. Sign in again.");
    const badToken =
      e instanceof errors.JOSEError && e.code !== "ERR_JOSE_GENERIC" && !(e instanceof errors.JWKSTimeout);
    if (badToken) throw new AuthError("That login isn't valid. Sign in again.");
    // Anything else (Google's keys unreachable, network trouble) is our problem, not the user's.
    console.error("[auth] couldn't verify token:", e instanceof Error ? e.message : e);
    throw new AuthError("Couldn't check your login right now. Try again in a moment.", 503);
  }
}
