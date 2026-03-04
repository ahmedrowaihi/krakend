/**
 * Minimal auth server — pure Node.js, no npm deps
 * Generates an RSA key pair at startup, serves JWKS + issues test tokens
 */
const http = require("http");
const crypto = require("crypto");
const { promisify } = require("util");

const KID = "playground-key";

async function main() {
  const { privateKey, publicKey } = await promisify(crypto.generateKeyPair)(
    "rsa",
    {
      modulusLength: 2048,
      publicKeyEncoding: { type: "spki", format: "pem" },
      privateKeyEncoding: { type: "pkcs8", format: "pem" },
    },
  );

  const jwk = {
    ...crypto.createPublicKey(publicKey).export({ format: "jwk" }),
    kid: KID,
    use: "sig",
    alg: "RS256",
  };
  const jwks = JSON.stringify({ keys: [jwk] });

  function issueToken(sub = "usr_123", role = "user") {
    const header = b64url(
      JSON.stringify({ alg: "RS256", kid: KID, typ: "JWT" }),
    );
    const payload = b64url(
      JSON.stringify({ sub, role, iat: now(), exp: now() + 3600 }),
    );
    const input = `${header}.${payload}`;
    const sig = crypto
      .createSign("RSA-SHA256")
      .update(input)
      .sign(privateKey, "base64url");
    return `${input}.${sig}`;
  }

  http
    .createServer((req, res) => {
      const url = new URL(req.url, "http://localhost");

      if (url.pathname === "/.well-known/jwks.json") {
        json(res, jwks);
      } else if (url.pathname === "/token") {
        const sub = url.searchParams.get("sub") || "usr_123";
        const role = url.searchParams.get("role") || "user";
        json(res, JSON.stringify({ token: issueToken(sub, role) }));
      } else {
        res.writeHead(404).end();
      }
    })
    .listen(3000, "0.0.0.0", () => console.log("Auth server ready on :3000"));
}

const b64url = (str) => Buffer.from(str).toString("base64url");
const now = () => Math.floor(Date.now() / 1000);
const json = (res, body) => {
  res.writeHead(200, { "Content-Type": "application/json" });
  res.end(body);
};

main().catch(console.error);
