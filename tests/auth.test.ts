import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose";
import { describe, expect, it } from "vitest";
import { AuthError, bearerToken, verifyFirebaseToken } from "../lib/auth";

const PROJECT = "demo-project";

interface SignOptions {
  iss?: string;
  aud?: string;
  exp?: number | string;
  sub?: string;
  key?: CryptoKey;
}

async function setup() {
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const jwk = { ...(await exportJWK(publicKey)), kid: "k1", alg: "RS256", use: "sig" };
  const keys = createLocalJWKSet({ keys: [jwk] });

  const sign = (o: SignOptions = {}) =>
    new SignJWT({ email: "ama@example.com" })
      .setProtectedHeader({ alg: "RS256", kid: "k1" })
      .setIssuer(o.iss ?? `https://securetoken.google.com/${PROJECT}`)
      .setAudience(o.aud ?? PROJECT)
      .setSubject(o.sub ?? "uid-123")
      .setIssuedAt()
      .setExpirationTime(o.exp ?? "1h")
      .sign(o.key ?? privateKey);

  return { keys, sign };
}

const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");

describe("verifyFirebaseToken", () => {
  it("accepts a token signed by Google's key for this project", async () => {
    const { keys, sign } = await setup();
    const user = await verifyFirebaseToken(await sign(), { projectId: PROJECT, keys });
    expect(user).toEqual({ uid: "uid-123", email: "ama@example.com" });
  });

  it("rejects a token meant for a different Firebase project", async () => {
    const { keys, sign } = await setup();
    const token = await sign({ aud: "other-project", iss: "https://securetoken.google.com/other-project" });
    await expect(verifyFirebaseToken(token, { projectId: PROJECT, keys })).rejects.toMatchObject({ status: 401 });
  });

  it("rejects the wrong issuer", async () => {
    const { keys, sign } = await setup();
    const token = await sign({ iss: "https://evil.example.com" });
    await expect(verifyFirebaseToken(token, { projectId: PROJECT, keys })).rejects.toMatchObject({ status: 401 });
  });

  it("rejects an expired token and says so", async () => {
    const { keys, sign } = await setup();
    const token = await sign({ exp: Math.floor(Date.now() / 1000) - 3600 });
    await expect(verifyFirebaseToken(token, { projectId: PROJECT, keys })).rejects.toMatchObject({
      status: 401,
      message: expect.stringMatching(/expired/i),
    });
  });

  it("rejects a token signed with someone else's key", async () => {
    const { keys, sign } = await setup();
    const attacker = await generateKeyPair("RS256");
    const token = await sign({ key: attacker.privateKey });
    await expect(verifyFirebaseToken(token, { projectId: PROJECT, keys })).rejects.toMatchObject({ status: 401 });
  });

  it("rejects an HS256 token (the classic algorithm-swap trick)", async () => {
    const { keys } = await setup();
    const token = await new SignJWT({})
      .setProtectedHeader({ alg: "HS256", kid: "k1" })
      .setIssuer(`https://securetoken.google.com/${PROJECT}`)
      .setAudience(PROJECT)
      .setSubject("uid-123")
      .setExpirationTime("1h")
      .sign(new TextEncoder().encode("secret"));
    await expect(verifyFirebaseToken(token, { projectId: PROJECT, keys })).rejects.toMatchObject({ status: 401 });
  });

  it("rejects an unsigned token (alg none)", async () => {
    const { keys } = await setup();
    const token = `${b64({ alg: "none" })}.${b64({
      iss: `https://securetoken.google.com/${PROJECT}`,
      aud: PROJECT,
      sub: "uid-123",
      exp: Math.floor(Date.now() / 1000) + 3600,
    })}.`;
    await expect(verifyFirebaseToken(token, { projectId: PROJECT, keys })).rejects.toMatchObject({ status: 401 });
  });

  it("rejects garbage", async () => {
    const { keys } = await setup();
    await expect(verifyFirebaseToken("not-a-jwt", { projectId: PROJECT, keys })).rejects.toMatchObject({ status: 401 });
  });

  it("rejects a token with no user id", async () => {
    const { keys, sign } = await setup();
    const token = await sign({ sub: "" });
    await expect(verifyFirebaseToken(token, { projectId: PROJECT, keys })).rejects.toMatchObject({ status: 401 });
  });

  it("reports a server problem (not a bad login) when Google's keys can't be fetched", async () => {
    const { sign } = await setup();
    const brokenKeys = async () => {
      throw new TypeError("fetch failed");
    };
    const err = await verifyFirebaseToken(await sign(), { projectId: PROJECT, keys: brokenKeys }).catch((e) => e);
    expect(err).toBeInstanceOf(AuthError);
    expect(err.status).toBe(503);
  });

  it("fails loudly when the project id isn't configured", async () => {
    const saved = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID;
    delete process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID;
    try {
      await expect(verifyFirebaseToken("x")).rejects.toMatchObject({ status: 500 });
    } finally {
      if (saved !== undefined) process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID = saved;
    }
  });
});

describe("bearerToken", () => {
  const req = (authorization?: string) => new Request("http://x.test", { headers: authorization ? { authorization } : {} });

  it("reads a Bearer token, case-insensitively", () => {
    expect(bearerToken(req("Bearer abc.def.ghi"))).toBe("abc.def.ghi");
    expect(bearerToken(req("bearer abc"))).toBe("abc");
  });

  it("ignores other schemes and missing headers", () => {
    expect(bearerToken(req("Basic abc"))).toBeNull();
    expect(bearerToken(req("Bearer"))).toBeNull();
    expect(bearerToken(req())).toBeNull();
  });
});
