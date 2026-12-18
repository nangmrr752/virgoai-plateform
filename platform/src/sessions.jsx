import React, { useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";

const methods = {
  legacy: "Existing session",
  oidc: "Organization SSO",
  password: "Password",
  duo: "Duo",
  authenticator: "Authenticator",
  "recovery code": "Recovery code",
};
export function Sessions({ api, admin = false }) {
  const [data, set] = useState([]),
    [filter, search] = useState("");
  const [busy, lock] = useState(true),
    [error, warn] = useState(""),
    [notice, say] = useState("");
  const base = admin ? "admin/sessions" : "account/sessions";
  async function load() {
    lock(true);
    warn("");
    try {
      set(await api(base));
    } catch (e) {
      warn(e.message);
    } finally {
      lock(false);
    }
  }
  useEffect(() => {
    load();
  }, [base]);
  async function end(row) {
    if (
      !confirm(
        row
          ? "End this session for " + row.email + "?"
          : "Sign out of all other Virgo sessions?",
      )
    )
      return;
    lock(true);
    warn("");
    say("");
    try {
      const { revoked } = await api(base + "/revoke", {
        id: row?.id ?? "others",
      });
      say(revoked === 1 ? "One session ended." : revoked + " sessions ended.");
      await load();
    } catch (e) {
      warn(e.message);
      lock(false);
    }
  }
  const shown = data.filter((s) =>
    (s.email + " " + s.team)
      .toLowerCase()
      .includes(filter.trim().toLowerCase()),
  );
  return (
    <section className="card stack session-list">
      <div className="row wrap">
        <h2>{admin ? "Active sessions" : "Your sessions"}</h2>
        <button type="button" className="right" onClick={load} disabled={busy}>
          <RefreshCw /> Refresh
        </button>
      </div>
      <small>
        Ending a Virgo session takes effect on the next request. Organization
        sign-in stays active at the identity provider.
      </small>
      {admin ? (
        <label>
          Find a session
          <input
            type="search"
            value={filter}
            onChange={(e) => search(e.target.value)}
            placeholder="Email or workspace"
          />
        </label>
      ) : (
        <button
          type="button"
          disabled={busy || !data.some((s) => !s.current)}
          onClick={() => end()}
        >
          Sign out of other sessions
        </button>
      )}
      {error && <span role="alert">{error}</span>}
      {notice && <span role="status">{notice}</span>}
      {!busy && !error && !shown.length && <p>No matching sessions.</p>}
      {shown.map((s) => (
        <article key={s.id} className="row wrap">
          <div>
            {admin && (
              <div>
                <strong>{s.email}</strong> · {s.team}
              </div>
            )}
            <div>
              {methods[s.method] ?? s.method}
              {s.current && <strong> · This session</strong>}
            </div>
            <small>
              {s.started &&
                "Signed in " + new Date(s.started).toLocaleString() + " · "}
              Expires {new Date(s.expires).toLocaleString()}
            </small>
          </div>
          {!s.current && (
            <button
              type="button"
              className="right"
              disabled={busy}
              onClick={() => end(s)}
            >
              End session
            </button>
          )}
        </article>
      ))}
    </section>
  );
}
