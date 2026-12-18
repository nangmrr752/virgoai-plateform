// Two-step sign-in with authenticator apps (RFC 6238 TOTP: SHA-1, 30 s, 6
// digits). Secrets are sealed with SETTINGS_KEY, codes cannot be replayed,
// and one-time recovery codes are stored as SHA-256 hashes.
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { loadKey, seal, open } from "./settings.mjs";

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function base32(buf) {
  let bits = 0, value = 0, out = "";
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

export function fromBase32(text) {
  let bits = 0, value = 0;
  const out = [];
  for (const ch of text.replace(/=+$/, "").toUpperCase()) {
    const i = ALPHABET.indexOf(ch);
    if (i < 0) throw new Error("Invalid base32");
    value = (value << 5) | i;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export function totp(secret, step) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const h = createHmac("sha1", secret).update(counter).digest();
  const o = h[h.length - 1] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

// Returns the matching time step (current ±1), or null. Steps at or before
// lastStep are refused so a code works only once.
export function verify(secret, code, lastStep = 0, now = Date.now()) {
  if (!/^\d{6}$/.test(code || "")) return null;
  const current = Math.floor(now / 30000);
  for (const step of [current - 1, current, current + 1]) {
    if (step <= lastStep) continue;
    if (timingSafeEqual(Buffer.from(totp(secret, step)), Buffer.from(code))) return step;
  }
  return null;
}

const sha = (s) => createHash("sha256").update(s).digest("hex");
const normalizeRecovery = (c) => String(c || "").toLowerCase().replace(/[^a-z0-9]/g, "");

export function installMfa({ app, rows, one, check, event, session, consumeLoginAttempt, duo, issuer = "Virgo AI", env = process.env }) {
  const key = loadKey(env.SETTINGS_KEY);
  const aad = (id) => "totp\n" + id;
  const unseal = (row) => {
    check(key && row.totp_key_id === key.id, "Two-step sign-in needs the server's original SETTINGS_KEY", 503);
    return fromBase32(open(key, row.totp_secret, aad(row.id)).secret);
  };

  async function requiredFor(user) {
    if (user.grants?.includes("RequireMFA")) return true;
    const row = await one("select config from settings where kind='mfa' and name='default' and enabled");
    const policy = row?.config;
    return policy?.enforce === "everyone" ||
      (policy?.enforce === "admins" && user.role === "admin") ||
      (policy?.enforce === "selected roles" && policy["role_" + user.role] === true);
  }

  async function newRecoveryCodes(person) {
    const codes = Array.from({ length: 10 }, () => {
      const r = base32(randomBytes(8)).toLowerCase().slice(0, 10);
      return r.slice(0, 5) + "-" + r.slice(5);
    });
    await rows("delete from mfa_recovery where person=$1", person);
    for (const c of codes) await rows("insert into mfa_recovery(person,hash) values($1,$2)", person, sha(normalizeRecovery(c)));
    return codes;
  }

  // Called by /api/signin after the password matched. Returns a ticket when
  // a second step is needed, otherwise null.
  async function challenge(user) {
    const methods = [];
    if (user.totp_secret) methods.push("totp");
    if (await duo.signInEnabled()) methods.push("duo");
    if (!methods.length) return null;
    const ticket = randomBytes(32).toString("hex");
    await rows("delete from mfa_tickets where expires<now()");
    await rows("insert into mfa_tickets(token,person,expires) values($1,$2,now()+interval '5 minutes')", sha(ticket), user.id);
    return { ticket, methods };
  }

  // Adds enrolment state to req.user; blocks everything but enrolment while
  // policy requires two-step sign-in for a password account without it.
  async function gate(req, res, next) {
    if (!req.user) return next();
    const needsStep = req.user.local && !req.user.mfa_on && await requiredFor(req.user);
    const useDuo = needsStep && await duo.signInEnabled();
    if (useDuo && req.user.method !== "duo") {
      await rows("delete from sessions where token=$1", req.token);
      req.user = null;
      return next();
    }
    delete req.user.method;
    req.user.mfa = req.user.mfa_on;
    req.user.mfaSetupRequired = needsStep && !useDuo;
    delete req.user.mfa_on;
    delete req.user.local;
    if (req.user.mfaSetupRequired && !/^\/(state|logout|account\/mfa(\/.*)?)$/.test(req.path))
      return res.status(403).json({ error: "Set up two-step sign-in to continue" });
    next();
  }

  app.post("/api/signin/mfa", async (req, res) => {
    const ticket = typeof req.body.ticket === "string" ? sha(req.body.ticket) : "";
    const t = await one(
      "update mfa_tickets set attempts=attempts+1 where token=$1 and expires>now() returning person,attempts",
      ticket,
    );
    check(t, "Sign-in expired. Enter your password again.", 401);
    check(t.attempts <= 5, "Too many codes tried. Enter your password again.", 429);
    const user = await one("select * from people where id=$1 and role!='disabled'", t.person);
    check(user?.totp_secret, "Sign-in expired. Enter your password again.", 401);
    const account = await consumeLoginAttempt(req, user.email);
    let ok = false, how = "authenticator";
    if (req.body.recovery) {
      ok = !!(await one(
        "update mfa_recovery set used_at=now() where person=$1 and hash=$2 and used_at is null returning person",
        user.id, sha(normalizeRecovery(req.body.recovery)),
      ));
      how = "recovery code";
    } else {
      const step = verify(unseal(user), String(req.body.code || "").replace(/\s/g, ""), Number(user.totp_step));
      // The conditional update makes a code single-use even across replicas.
      ok = step !== null && !!(await one("update people set totp_step=$2 where id=$1 and totp_step<$2 returning id", user.id, step));
    }
    check(ok, "That code didn't work. Try the current code.", 401);
    await rows("delete from mfa_tickets where token=$1", ticket);
    await rows("delete from login_attempts where key=$1", account);
    await session(res, user.id, how);
    await event({ user }, "Admin", "Signed in with two-step (" + how + ")");
    res.json({ ok: true });
  });

  // Duo Universal Prompt: the browser is sent to Duo and comes back to the
  // callback with a code; the ticket's random state ties the two together.
  const duoCookie = {
    httpOnly: true, sameSite: "lax", secure: (env.ORIGIN || "").startsWith("https:"),
    path: "/api/signin/duo", maxAge: 5 * 60 * 1000,
  };
  app.post("/api/signin/duo", async (req, res) => {
    const ticket = typeof req.body.ticket === "string" ? sha(req.body.ticket) : "";
    const state = randomBytes(24).toString("hex"), nonce = randomBytes(24).toString("hex");
    const t = await one(
      "update mfa_tickets set duo_state=$2,duo_nonce=$3,attempts=attempts+1 where token=$1 and expires>now() and attempts<5 returning person",
      ticket, state, nonce,
    );
    check(t, "Sign-in expired. Enter your password again.", 401);
    const user = await one("select email from people where id=$1 and role!='disabled'", t.person);
    check(user, "Sign-in expired. Enter your password again.", 401);
    let url;
    try {
      url = await duo.startSignIn(user.email, state, nonce);
    } catch {
      check(false, "Duo is unavailable right now, so sign-in can't continue. Try again shortly.", 503);
    }
    // Bind the flow to this browser, so a callback link someone else started
    // can't sign this browser into their account.
    res.cookie("virgo_duo", state, duoCookie).json({ url });
  });

  app.get("/api/signin/duo/callback", async (req, res) => {
    const fail = (message) => res.redirect(303, "/?signin_error=" + encodeURIComponent(message));
    const state = typeof req.query.state === "string" ? req.query.state : "";
    const code = typeof req.query.duo_code === "string" ? req.query.duo_code : "";
    if (!state || !code) return fail("Duo sign-in was cancelled.");
    const mine = req.headers.cookie?.match(/(?:^|; )virgo_duo=([a-f0-9]{48})/)?.[1] || "";
    res.clearCookie("virgo_duo", { ...duoCookie, maxAge: undefined });
    if (!mine || !timingSafeEqual(Buffer.from(mine), Buffer.from(state.padEnd(48).slice(0, 48)))) {
      return fail("Finish Duo sign-in in the browser where you started it.");
    }
    // Deleting claims the ticket, so a callback can only be used once.
    const t = await one("delete from mfa_tickets where duo_state=$1 and expires>now() returning person,duo_nonce", state);
    if (!t) return fail("Sign-in expired. Enter your password again.");
    const user = await one("select * from people where id=$1 and role!='disabled'", t.person);
    if (!user) return fail("Sign-in expired. Enter your password again.");
    try {
      await duo.finishSignIn(code, user.email, t.duo_nonce);
    } catch (e) {
      await event({ user }, "Admin", "Duo sign-in refused: " + e.message);
      return fail("Duo did not approve this sign-in.");
    }
    await rows("delete from login_attempts where key=$1", "account:" + createHash("sha256").update(user.email.toLowerCase()).digest("hex"));
    await session(res, user.id, "duo");
    await event({ user }, "Admin", "Signed in with two-step (Duo)");
    res.redirect(303, "/");
  });

  app.get("/api/account/mfa", async (req, res) => {
    check(req.user);
    const me = await one("select totp_enabled_at,hash is not null local from people where id=$1", req.user.id);
    const left = await one("select count(*)::int n from mfa_recovery where person=$1 and used_at is null", req.user.id);
    res.json({
      enabled: !!me.totp_enabled_at, since: me.totp_enabled_at, recoveryLeft: left.n,
      required: me.local && await requiredFor(req.user), passwordAccount: me.local, available: !!key,
    });
  });

  app.post("/api/account/mfa/setup", async (req, res) => {
    check(req.user);
    check(key, "Two-step sign-in needs SETTINGS_KEY on the server. Ask an administrator.", 409);
    const me = await one("select totp_enabled_at,hash from people where id=$1", req.user.id);
    check(me.hash, "Your organization's sign-in provider handles two-step sign-in", 409);
    check(!me.totp_enabled_at, "Two-step sign-in is already on", 409);
    const secret = base32(randomBytes(20));
    await rows("update people set totp_pending=$2,totp_pending_key=$3 where id=$1", req.user.id, seal(key, { secret }, aad(req.user.id)), key.id);
    const label = encodeURIComponent(issuer) + ":" + encodeURIComponent(req.user.email);
    res.json({ secret, uri: `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30` });
  });

  app.post("/api/account/mfa/enable", async (req, res) => {
    check(req.user);
    const me = await one("select id,totp_pending,totp_pending_key from people where id=$1", req.user.id);
    check(me.totp_pending, "Start setup again", 409);
    const secret = unseal({ id: me.id, totp_secret: me.totp_pending, totp_key_id: me.totp_pending_key });
    const step = verify(secret, String(req.body.code || "").replace(/\s/g, ""));
    check(step !== null, "That code didn't match. Check the time on your phone and try the current code.", 400);
    await rows(
      "update people set totp_secret=totp_pending,totp_key_id=totp_pending_key,totp_pending=null,totp_pending_key=null,totp_enabled_at=now(),totp_step=$2 where id=$1",
      req.user.id, step,
    );
    const codes = await newRecoveryCodes(req.user.id);
    // Other sessions were signed in with one step only.
    await rows("delete from sessions where person=$1 and token!=$2", req.user.id, req.token);
    await event(req, "Admin", "Turned on two-step sign-in");
    res.json({ ok: true, codes });
  });

  async function confirmOwner(req) {
    const me = await one("select * from people where id=$1", req.user.id);
    check(me.totp_secret, "Two-step sign-in is off", 409);
    await consumeLoginAttempt(req, me.email);
    const step = verify(unseal(me), String(req.body.code || "").replace(/\s/g, ""), Number(me.totp_step));
    check(step !== null && (await one("update people set totp_step=$2 where id=$1 and totp_step<$2 returning id", me.id, step)), "That code didn't work", 401);
  }

  app.post("/api/account/mfa/recovery", async (req, res) => {
    check(req.user);
    await confirmOwner(req);
    const codes = await newRecoveryCodes(req.user.id);
    await event(req, "Admin", "Replaced two-step recovery codes");
    res.json({ ok: true, codes });
  });

  app.post("/api/account/mfa/disable", async (req, res) => {
    check(req.user);
    check(!(await requiredFor(req.user)), "Your organization requires two-step sign-in", 409);
    await confirmOwner(req);
    await rows("update people set totp_secret=null,totp_key_id=null,totp_enabled_at=null,totp_step=0 where id=$1", req.user.id);
    await rows("delete from mfa_recovery where person=$1", req.user.id);
    await event(req, "Admin", "Turned off two-step sign-in");
    res.json({ ok: true });
  });

  app.post("/api/admin/user/mfa-reset", async (req, res) => {
    // Registered before the sign-in and admin guards in api.mjs, so check both here.
    check(req.user, "Sign in again", 401);
    check(req.user.modules?.includes("Admin"), "Forbidden", 403);
    const id = req.body.id;
    check(Number.isInteger(id) && id !== req.user.id, "Reset your own two-step sign-in from your account", 400);
    const who = await one(
      "update people set totp_secret=null,totp_key_id=null,totp_pending=null,totp_pending_key=null,totp_enabled_at=null,totp_step=0 where id=$1 and team=$2 returning email",
      id,
      req.user.team,
    );
    check(who, "Not found", 404);
    await rows("delete from mfa_recovery where person=$1", id);
    await rows("delete from sessions where person=$1", id);
    await event(req, "Admin", "Reset two-step sign-in for " + who.email);
    res.json({ ok: true });
  });

  return { challenge, gate };
}
