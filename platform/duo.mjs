// Duo Security: Universal Prompt (OIDC, HS512 JWTs) as a sign-in step, and
// Auth API push to confirm approvals. Fails closed: if Duo cannot be reached
// or answers anything but allow, the action is refused.
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

const b64url = (b) => Buffer.from(b).toString("base64url");

export function signJwt(payload, secret) {
  const head = b64url(JSON.stringify({ alg: "HS512", typ: "JWT" }));
  const body = b64url(JSON.stringify(payload));
  return head + "." + body + "." + createHmac("sha512", secret).update(head + "." + body).digest("base64url");
}

export function verifyJwt(token, secret) {
  const [head, body, sig] = String(token).split(".");
  if (!sig) throw new Error("Malformed token");
  if (JSON.parse(Buffer.from(head, "base64url")).alg !== "HS512") throw new Error("Unexpected algorithm");
  const want = createHmac("sha512", secret).update(head + "." + body).digest();
  const got = Buffer.from(sig, "base64url");
  if (got.length !== want.length || !timingSafeEqual(got, want)) throw new Error("Bad signature");
  const claims = JSON.parse(Buffer.from(body, "base64url"));
  if (!(claims.exp > Date.now() / 1000)) throw new Error("Expired token");
  return claims;
}

// RFC 3986 encoding as Duo's canonical request format expects.
const enc = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());

export function signAuthApi({ ikey, skey, host, method, path, params, date }) {
  const query = Object.keys(params).sort().map((k) => enc(k) + "=" + enc(params[k])).join("&");
  const canon = [date, method.toUpperCase(), host.toLowerCase(), path, query].join("\n");
  const sig = createHmac("sha1", skey).update(canon).digest("hex");
  return { query, authorization: "Basic " + Buffer.from(ikey + ":" + sig).toString("base64") };
}

const HOST = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i;

export function createDuo({ read, origin = process.env.ORIGIN || "", env = process.env }) {
  async function settings() {
    const s = await read("duo").catch(() => null);
    return s?.enabled ? s : null;
  }
  // DUO_TEST_BASE points tests at a local stand-in for Duo; never set it in production.
  const base = (s) => env.DUO_TEST_BASE || "https://" + s.api_host;
  const username = (s, email) => (s.username === "email local part" ? email.split("@")[0] : email);
  const redirect = () => origin.replace(/\/$/, "") + "/api/signin/duo/callback";
  const assertion = (s, aud) =>
    signJwt(
      { iss: s.client_id, sub: s.client_id, aud, jti: randomBytes(18).toString("hex"), iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 300 },
      s.client_secret,
    );
  async function post(url, form) {
    const r = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(form),
      redirect: "error",
      signal: AbortSignal.timeout(10000),
    });
    const json = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error("Duo answered HTTP " + r.status);
    return json;
  }

  async function signInEnabled() {
    const s = await settings();
    return !!(s?.sign_in && s.client_id && s.client_secret && HOST.test(s.api_host || ""));
  }

  // Returns the Duo URL that starts the Universal Prompt for this person.
  async function startSignIn(email, state, nonce) {
    const s = await settings();
    if (!s?.sign_in) throw new Error("Duo sign-in is off");
    const url = base(s) + "/oauth/v1/health_check";
    const health = await post(url, { client_id: s.client_id, client_assertion: assertion(s, url) });
    if (health.stat !== "OK") throw new Error("Duo is unavailable");
    const request = signJwt(
      {
        response_type: "code", scope: "openid", exp: Math.floor(Date.now() / 1000) + 300, client_id: s.client_id,
        redirect_uri: redirect(), state, nonce, duo_uname: username(s, email), iss: s.client_id, aud: base(s), use_duo_code_attribute: true,
      },
      s.client_secret,
    );
    return base(s) + "/oauth/v1/authorize?" + new URLSearchParams({ response_type: "code", client_id: s.client_id, request });
  }

  // Exchanges the code from Duo's redirect and checks the signed result.
  async function finishSignIn(code, email, nonce) {
    const s = await settings();
    if (!s?.sign_in) throw new Error("Duo sign-in is off");
    const url = base(s) + "/oauth/v1/token";
    const token = await post(url, {
      grant_type: "authorization_code", code, redirect_uri: redirect(),
      client_assertion_type: "urn:ietf:params:oauth:client-assertion-type:jwt-bearer", client_assertion: assertion(s, url),
    });
    const claims = verifyJwt(token.id_token, s.client_secret);
    if (claims.aud !== s.client_id || claims.iss !== url) throw new Error("Token not issued for Virgo");
    if (claims.nonce !== nonce) throw new Error("Token does not match this sign-in");
    if (String(claims.preferred_username).toLowerCase() !== username(s, email).toLowerCase()) throw new Error("Duo approved a different user");
    if (claims.auth_result && claims.auth_result.result !== "allow") throw new Error("Duo denied the sign-in");
    return true;
  }

  // Sends a Duo push to the approver; resolves when allowed, throws otherwise.
  // Returns false when Duo approvals are off.
  async function confirm(user, summary) {
    const s = await settings();
    if (!s?.approvals) return false;
    if (!s.auth_ikey || !s.auth_skey) throw Object.assign(Error("Duo approvals need an Auth API integration key and secret"), { status: 503, public: true });
    const path = "/auth/v2/auth";
    const host = new URL(base(s)).host;
    const params = { username: username(s, user.email), factor: "push", device: "auto", type: "Virgo approval", pushinfo: "action=" + enc(summary.slice(0, 200)) };
    const date = new Date().toUTCString();
    const { query, authorization } = signAuthApi({ ikey: s.auth_ikey, skey: s.auth_skey, host, method: "POST", path, params, date });
    let r;
    try {
      r = await fetch(base(s) + path, {
        method: "POST",
        headers: { date, authorization, "content-type": "application/x-www-form-urlencoded" },
        body: query,
        redirect: "error",
        signal: AbortSignal.timeout(75000),
      });
    } catch {
      throw Object.assign(Error("Could not reach Duo, so nothing was approved"), { status: 503, public: true });
    }
    const json = await r.json().catch(() => ({}));
    if (json.stat !== "OK" || json.response?.result !== "allow")
      throw Object.assign(Error("Duo did not confirm: " + (json.response?.status_msg || json.message || "denied") + ". Nothing was approved."), { status: 403, public: true });
    return true;
  }

  return { signInEnabled, startSignIn, finishSignIn, confirm };
}
