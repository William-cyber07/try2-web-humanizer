/**
 * Turns a Firebase Auth error into words for the sign-in screen.
 *
 * Every Firebase error carries a code such as "auth/invalid-credential". The screen shows one of three things:
 *  - "user":    the person at the keyboard can fix it (wrong password, weak password).
 *  - "setup":   only whoever owns the Firebase project can fix it, so the code is shown to look up.
 *  - "unknown": a code with no wording here. The code is still shown, and the screen logs the full error.
 */

export type AuthProblem = {
  kind: "user" | "setup" | "unknown";
  text: string;
  code?: string;
};

const USER_MESSAGES: Record<string, string> = {
  "auth/invalid-credential": "That email and password don't match.",
  "auth/wrong-password": "That email and password don't match.",
  "auth/user-not-found": "That email and password don't match.",
  "auth/invalid-email": "That email address doesn't look right.",
  "auth/missing-password": "Enter your password.",
  "auth/email-already-in-use": "An account with that email already exists. Try signing in instead.",
  "auth/weak-password": "Use at least 6 characters for the password.",
  "auth/password-does-not-meet-requirements":
    "That password doesn't meet this app's password rules. Use a longer one with upper- and lower-case letters, a number and a symbol.",
  "auth/too-many-requests": "Too many attempts. Wait a few minutes, then try again.",
  "auth/network-request-failed": "Couldn't reach the sign-in service. Check your connection.",
  "auth/user-disabled": "This account has been disabled.",
};

const API_KEY_TEXT =
  "Firebase doesn't accept this app's API key. If you own it, copy the key again from Project settings in the Firebase console into NEXT_PUBLIC_FIREBASE_API_KEY, then restart the server.";

const SETUP_MESSAGES: Record<string, string> = {
  "auth/operation-not-allowed":
    "Email and password sign-in is turned off for this app. If you own it, turn on Email/password under Authentication → Sign-in method in the Firebase console.",
  "auth/admin-restricted-operation":
    "Creating new accounts is turned off for this app. If you own it, allow sign-ups under Authentication → Settings → User actions in the Firebase console.",
  "auth/configuration-not-found":
    "Sign-in isn't set up for this Firebase project yet. If you own it, open Authentication in the Firebase console and choose Get started.",
  "auth/invalid-api-key": API_KEY_TEXT,
};

/**
 * For errors with no fixed name, the Firebase SDK builds the code from Google's English message, for example
 * "auth/requests-from-referer-http://localhost:3000/-are-blocked.", so these match on how the code starts.
 */
const SETUP_PREFIXES: ReadonlyArray<readonly [prefix: string, text: string]> = [
  ["auth/api-key-not-valid", API_KEY_TEXT],
  [
    "auth/requests-from-referer",
    "Firebase blocks sign-in from this web address. If you own the app, add the address to the API key's website restrictions in Google Cloud → APIs & Services → Credentials.",
  ],
  [
    "auth/requests-to-this-api",
    "This app's API key isn't allowed to use Firebase sign-in. If you own the app, add Identity Toolkit API to the key's API restrictions in Google Cloud → APIs & Services → Credentials.",
  ],
];

/** Some of those generated codes run long. The full error still goes to the browser console. */
const MAX_CODE_LENGTH = 160;

const shorten = (code: string) => (code.length > MAX_CODE_LENGTH ? `${code.slice(0, MAX_CODE_LENGTH - 1)}…` : code);

/** The `code` of an error, or an empty string when it has none (a TypeError, a string, null). */
export function authErrorCode(err: unknown): string {
  if (typeof err === "object" && err !== null && "code" in err) {
    const code = (err as { code: unknown }).code;
    return typeof code === "string" ? code : "";
  }
  return "";
}

export function describeAuthError(err: unknown): AuthProblem {
  const code = authErrorCode(err);

  const userText = USER_MESSAGES[code];
  if (userText) return { kind: "user", text: userText };

  const setupText = SETUP_MESSAGES[code] ?? SETUP_PREFIXES.find(([prefix]) => code.startsWith(prefix))?.[1];
  if (setupText) return { kind: "setup", text: setupText, code: shorten(code) };

  return { kind: "unknown", text: "Something went wrong. Try again.", ...(code && { code: shorten(code) }) };
}
