import { describe, expect, it } from "vitest";
import { authErrorCode, describeAuthError } from "../lib/authErrors";

const firebaseError = (code: string) => Object.assign(new Error(`Firebase: Error (${code}).`), { code });

describe("authErrorCode", () => {
  it("reads the code from an error", () => {
    expect(authErrorCode(firebaseError("auth/invalid-email"))).toBe("auth/invalid-email");
  });

  it("returns an empty string when there is no usable code", () => {
    expect(authErrorCode(new TypeError("boom"))).toBe("");
    expect(authErrorCode("auth/invalid-email")).toBe("");
    expect(authErrorCode(null)).toBe("");
    expect(authErrorCode(undefined)).toBe("");
    expect(authErrorCode({ code: undefined })).toBe("");
    expect(authErrorCode({ code: 404 })).toBe("");
  });
});

describe("errors the person can fix", () => {
  const cases: Array<[string, RegExp]> = [
    ["auth/invalid-credential", /don't match/],
    ["auth/wrong-password", /don't match/],
    ["auth/user-not-found", /don't match/],
    ["auth/invalid-email", /doesn't look right/],
    ["auth/missing-password", /Enter your password/],
    ["auth/email-already-in-use", /already exists/],
    ["auth/weak-password", /at least 6/],
    ["auth/password-does-not-meet-requirements", /password rules/],
    ["auth/too-many-requests", /Too many attempts/],
    ["auth/network-request-failed", /Check your connection/],
    ["auth/user-disabled", /disabled/],
  ];

  it.each(cases)("%s gets plain words and no code", (code, text) => {
    const problem = describeAuthError(firebaseError(code));
    expect(problem.kind).toBe("user");
    expect(problem.text).toMatch(text);
    expect(problem.code).toBeUndefined();
  });
});

describe("errors only the project owner can fix", () => {
  it("explains a turned-off Email/password provider and where to switch it on", () => {
    const problem = describeAuthError(firebaseError("auth/operation-not-allowed"));
    expect(problem.kind).toBe("setup");
    expect(problem.code).toBe("auth/operation-not-allowed");
    expect(problem.text).toMatch(/turned off/);
    expect(problem.text).toMatch(/Sign-in method/);
  });

  it("explains turned-off sign-ups", () => {
    const problem = describeAuthError(firebaseError("auth/admin-restricted-operation"));
    expect(problem.kind).toBe("setup");
    expect(problem.code).toBe("auth/admin-restricted-operation");
    expect(problem.text).toMatch(/User actions/);
  });

  it("explains a project where Authentication was never started", () => {
    const problem = describeAuthError(firebaseError("auth/configuration-not-found"));
    expect(problem.kind).toBe("setup");
    expect(problem.text).toMatch(/Get started/);
  });

  it("explains a bad API key, whichever way the SDK spells the error", () => {
    for (const code of ["auth/invalid-api-key", "auth/api-key-not-valid.-please-pass-a-valid-api-key."]) {
      const problem = describeAuthError(firebaseError(code));
      expect(problem.kind).toBe("setup");
      expect(problem.code).toBe(code);
      expect(problem.text).toMatch(/NEXT_PUBLIC_FIREBASE_API_KEY/);
    }
  });

  it("explains an API key that blocks this web address", () => {
    const code = "auth/requests-from-referer-http://localhost:3000/-are-blocked.";
    const problem = describeAuthError(firebaseError(code));
    expect(problem.kind).toBe("setup");
    expect(problem.code).toBe(code);
    expect(problem.text).toMatch(/website restrictions/);
  });

  it("explains an API key that blocks the sign-in service", () => {
    const code = "auth/requests-to-this-api-identitytoolkit-method-google.cloud.identitytoolkit.v1.authenticationservice.signup-are-blocked.";
    const problem = describeAuthError(firebaseError(code));
    expect(problem.kind).toBe("setup");
    expect(problem.code).toBe(code);
    expect(problem.text).toMatch(/Identity Toolkit API/);
  });
});

describe("errors with no wording yet", () => {
  it("keeps the generic message and shows the code", () => {
    const problem = describeAuthError(firebaseError("auth/something-new"));
    expect(problem).toEqual({ kind: "unknown", text: "Something went wrong. Try again.", code: "auth/something-new" });
  });

  it("shortens a very long code but keeps its start and its end marker", () => {
    const code = `auth/identity-toolkit-api-has-not-been-used-in-project-123456789-before-or-it-is-disabled.-enable-it-by-visiting-${"x".repeat(300)}`;
    const problem = describeAuthError(firebaseError(code));
    expect(problem.kind).toBe("unknown");
    expect(problem.code!.length).toBe(160);
    expect(problem.code!.startsWith("auth/identity-toolkit-api-has-not-been-used")).toBe(true);
    expect(problem.code!.endsWith("…")).toBe(true);
  });

  it("shows no code when the error has none", () => {
    for (const err of [new TypeError("boom"), "oops", null, undefined, {}]) {
      expect(describeAuthError(err)).toEqual({ kind: "unknown", text: "Something went wrong. Try again." });
    }
  });
});
