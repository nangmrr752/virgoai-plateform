import React, { useEffect, useState } from "react";
import QRCode from "qrcode";
import { ShieldCheck, Copy, Download } from "lucide-react";

// Second sign-in step: authenticator code or a one-time recovery code.
export function CodeStep({ api, ticket, methods = ["totp"], done, back }) {
  const [recovery, useRecovery] = useState(false);
  const [error, set] = useState("");
  const [busy, setBusy] = useState(false);
  const duo = methods.includes("duo");
  const startDuo = async () => {
    setBusy(true);
    set("");
    try {
      location.assign((await api("signin/duo", { ticket })).url);
    } catch (err) {
      set(err.message);
      setBusy(false);
    }
  };
  if (!methods.includes("totp"))
    return (
      <div className="stack">
        <h1>Two-step sign-in</h1>
        <p>Your organization uses Duo. Continue to approve this sign-in with Duo Push, a passcode or another Duo method.</p>
        {error && <span role="alert">{error}</span>}
        <button className="primary" disabled={busy} onClick={startDuo} autoFocus>
          <ShieldCheck /> {busy ? "Opening Duo…" : "Continue with Duo"}
        </button>
        <button type="button" className="link-button" onClick={back}>
          Back to sign-in
        </button>
      </div>
    );
  return (
    <form
      className="stack"
      onSubmit={async (e) => {
        e.preventDefault();
        const value = e.currentTarget.elements.code.value.trim();
        setBusy(true);
        try {
          await api("signin/mfa", recovery ? { ticket, recovery: value } : { ticket, code: value });
          await done();
        } catch (err) {
          set(err.message);
          if (/again/.test(err.message)) setTimeout(back, 1800);
        } finally {
          setBusy(false);
        }
      }}
    >
      <h1>Two-step sign-in</h1>
      <p>
        {recovery
          ? "Enter one of the recovery codes you saved. Each works once."
          : "Enter the 6-digit code from your authenticator app."}
      </p>
      <label>
        {recovery ? "Recovery code" : "Code"}
        <input
          key={recovery ? "r" : "c"}
          name="code"
          required
          autoFocus
          autoComplete="one-time-code"
          inputMode={recovery ? "text" : "numeric"}
          pattern={recovery ? "[A-Za-z0-9\\-]{10,11}" : "\\d{6}"}
          maxLength={recovery ? 11 : 6}
          placeholder={recovery ? "xxxxx-xxxxx" : "123456"}
          className="code-input"
        />
      </label>
      {error && <span role="alert">{error}</span>}
      <button className="primary" disabled={busy}>
        {busy ? "Checking…" : "Verify"}
      </button>
      {duo && (
        <button type="button" disabled={busy} onClick={startDuo}>
          <ShieldCheck /> Use Duo instead
        </button>
      )}
      <button type="button" className="link-button" onClick={() => (useRecovery(!recovery), set(""))}>
        {recovery ? "Use the authenticator app instead" : "Use a recovery code"}
      </button>
      <button type="button" className="link-button" onClick={back}>
        Back to sign-in
      </button>
    </form>
  );
}

function Codes({ codes, finish }) {
  const text = codes.join("\n");
  return (
    <div className="stack">
      <p>
        <strong>Save these recovery codes now.</strong> Each signs you in once if you lose your phone. They won't be
        shown again.
      </p>
      <ol className="recovery-codes">
        {codes.map((c) => (
          <li key={c}>
            <code>{c}</code>
          </li>
        ))}
      </ol>
      <div className="row wrap">
        <button type="button" onClick={() => navigator.clipboard?.writeText(text)}>
          <Copy /> Copy
        </button>
        <a
          className="button"
          download="virgo-recovery-codes.txt"
          href={"data:text/plain;charset=utf-8," + encodeURIComponent("Virgo AI recovery codes\n\n" + text + "\n")}
        >
          <Download /> Download
        </a>
        <button className="primary right" onClick={finish}>
          I saved them
        </button>
      </div>
    </div>
  );
}

// Account panel: turn two-step sign-in on or off, replace recovery codes.
export function TwoStep({ api, fail, onChange, forced }) {
  const [info, setInfo] = useState(null);
  const [setup, setSetup] = useState(null);
  const [qr, setQr] = useState("");
  const [codes, setCodes] = useState(null);
  const [action, setAction] = useState(null);
  const [error, set] = useState("");
  const load = () => api("account/mfa").then(setInfo).catch(fail);
  useEffect(() => {
    load();
  }, []);
  useEffect(() => {
    if (setup) QRCode.toDataURL(setup.uri, { margin: 1, width: 220 }).then(setQr).catch(() => setQr(""));
  }, [setup]);
  if (!info) return <p>Loading…</p>;
  if (codes)
    return (
      <Codes
        codes={codes}
        finish={() => {
          setCodes(null);
          load();
          onChange?.();
        }}
      />
    );
  if (!info.passwordAccount) return <p>Your organization's sign-in provider handles two-step sign-in for your account.</p>;
  if (!info.enabled && !info.available)
    return <p role="note">Two-step sign-in isn't available yet: an administrator needs to set SETTINGS_KEY on the server.</p>;
  if (setup)
    return (
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          set("");
          api("account/mfa/enable", { code: e.currentTarget.elements.code.value.trim() })
            .then((r) => {
              setSetup(null);
              setCodes(r.codes);
            })
            .catch((err) => set(err.message));
        }}
      >
        <ol className="mfa-steps">
          <li>Open Google Authenticator, Microsoft Authenticator or another authenticator app.</li>
          <li>Scan this code, or enter the setup key by hand.</li>
        </ol>
        <div className="mfa-qr">
          {qr ? <img src={qr} width="220" height="220" alt="QR code for your authenticator app" /> : <span>…</span>}
          <div className="stack">
            <small>Setup key</small>
            <code className="mfa-key">{setup.secret.match(/.{1,4}/g).join(" ")}</code>
            <small>Time-based · 6 digits · 30 seconds</small>
          </div>
        </div>
        <label>
          3. Enter the 6-digit code the app shows
          <input name="code" required autoComplete="one-time-code" inputMode="numeric" pattern="\d{6}" maxLength={6} className="code-input" />
        </label>
        {error && <span role="alert">{error}</span>}
        <div className="row">
          <button className="primary">Turn on</button>
          <button type="button" onClick={() => setSetup(null)}>
            Cancel
          </button>
        </div>
      </form>
    );
  if (!info.enabled)
    return (
      <div className="stack">
        <p>
          {forced
            ? "Your organization requires two-step sign-in. Set it up to continue."
            : "Add a second step at sign-in: a code from an authenticator app on your phone."}
        </p>
        <button className="primary" onClick={() => api("account/mfa/setup", {}).then(setSetup).catch(fail)}>
          <ShieldCheck /> Set up authenticator app
        </button>
      </div>
    );
  return (
    <div className="stack">
      <p className="mfa-on">
        <ShieldCheck /> Two-step sign-in is on{info.since && " since " + new Date(info.since).toLocaleDateString()}.
        {" " + info.recoveryLeft} recovery codes left.
      </p>
      {action ? (
        <form
          className="row wrap"
          onSubmit={(e) => {
            e.preventDefault();
            set("");
            const code = e.currentTarget.elements.code.value.trim();
            api("account/mfa/" + action, { code })
              .then((r) => {
                setAction(null);
                if (r.codes) setCodes(r.codes);
                else (load(), onChange?.());
              })
              .catch((err) => set(err.message));
          }}
        >
          <input
            name="code"
            required
            autoFocus
            autoComplete="one-time-code"
            inputMode="numeric"
            pattern="\d{6}"
            maxLength={6}
            placeholder="Current 6-digit code"
            aria-label="Current 6-digit code"
            className="code-input"
          />
          <button className="primary">{action === "disable" ? "Turn off" : "Replace codes"}</button>
          <button type="button" onClick={() => setAction(null)}>
            Cancel
          </button>
          {error && <span role="alert">{error}</span>}
        </form>
      ) : (
        <div className="row wrap">
          <button onClick={() => setAction("recovery")}>New recovery codes</button>
          {!info.required && <button onClick={() => setAction("disable")}>Turn off</button>}
        </div>
      )}
      {info.required && <small>Your organization requires two-step sign-in, so it can't be turned off.</small>}
    </div>
  );
}
