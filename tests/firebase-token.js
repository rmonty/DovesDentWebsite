import { createSign, generateKeyPairSync } from "node:crypto";

export function makeFirebaseSigner(projectId) {
  const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const jwk = publicKey.export({ format: "jwk" });
  jwk.kid = "test-key";
  jwk.alg = "RS256";
  jwk.use = "sig";

  function token(claims = {}) {
    const now = Math.floor(Date.now() / 1000);
    const header = Buffer.from(JSON.stringify({ alg: "RS256", kid: "test-key", typ: "JWT" })).toString("base64url");
    const payload = Buffer.from(
      JSON.stringify({
        iss: `https://securetoken.google.com/${projectId}`,
        aud: projectId,
        sub: "user-1",
        email: "owner@doves.example",
        iat: now,
        exp: now + 3600,
        ...claims,
      }),
    ).toString("base64url");
    const data = `${header}.${payload}`;
    const signature = createSign("RSA-SHA256").update(data).end().sign(privateKey).toString("base64url");
    return `${data}.${signature}`;
  }

  return { jwk, token };
}
