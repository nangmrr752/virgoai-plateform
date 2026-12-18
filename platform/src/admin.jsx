import React, { useEffect, useState } from "react";
import {
  SlidersHorizontal,
  Monitor,
  Users,
  BarChart3,
  ScrollText,
  Cpu,
  KeyRound,
  LogIn,
  ShieldCheck,
  Bell,
  GitBranch,
  Plug,
  Wrench,
  Plus,
  Trash2,
  Send,
  Lock,
} from "lucide-react";

export const adminGroups = [
  {
    title: "Organization",
    items: [
      ["People", Users],
      ["Roles & groups", Lock],
      ["Usage", BarChart3],
      ["Audit", ScrollText],
    ],
  },
  {
    title: "AI",
    items: [
      ["Models", Cpu],
      ["Governance", SlidersHorizontal],
      ["AI secrets", Lock],
      ["Providers", KeyRound],
    ],
  },
  {
    title: "Access",
    items: [
      ["Sessions", Monitor],
      ["Sign-in", LogIn],
      ["Two-step", ShieldCheck],
    ],
  },
  {
    title: "Integrations",
    items: [
      ["Infrastructure", Monitor],
      ["Notifications", Bell],
      ["Source control", GitBranch],
      ["Connectors", Plug],
      ["MCP tools", Wrench],
    ],
  },
];
export const settingsSections = [
  "AI secrets",
  "Providers",
  "Sign-in",
  "Two-step",
  "Infrastructure",
  "Notifications",
  "Source control",
  "Connectors",
];

export function AdminNav({ tab, go }) {
  return (
    <nav className="admin-nav" aria-label="Settings sections">
      {adminGroups.map((g) => (
        <div className="admin-nav-group" key={g.title}>
          <small>{g.title}</small>
          {g.items.map(([name, Icon]) => (
            <button
              key={name}
              aria-current={tab === name ? "page" : undefined}
              onClick={() => go(name)}
            >
              <Icon /> {name}
            </button>
          ))}
        </div>
      ))}
    </nav>
  );
}

const intro = {
  Infrastructure:
    "Manage infrastructure connections by workspace. Test a saved connection to check access. Enabled connections appear in Operations.",
  "AI secrets":
    "Manage encrypted keys for deployment-wide inference. Saved keys are never displayed.",
  Providers:
    "Model endpoints and their keys. Chat still uses MODEL_URL until provider routing ships.",
  "Sign-in":
    "Use OIDC for Entra ID or an Active Directory identity broker. Map group claims in Roles & groups. Direct LDAP settings are stored only.",
  "Two-step":
    "Choose selected roles to require MFA for specific password accounts. Custom roles can also require MFA. Configure SSO account MFA at your identity provider.",
  Notifications:
    "Webhook, Teams, Telegram and email receive agent approval requests, new high and critical incidents and AI triage awaiting approval; choose per destination. Email also tells Studio owners when a run awaits their approval.",
  "Source control":
    "Repositories for Coder and agents. Stored now; PROJECT_* environment settings still apply.",
  Connectors:
    "Log, telemetry and security tools. Stored now; data flows ship connector by connector.",
};

export function Settings({ section, api, fail, teams }) {
  const [data, setData] = useState(null);
  const [adding, setAdding] = useState(null);
  const load = () => api("admin/settings").then(setData).catch(fail);
  useEffect(() => {
    load();
  }, []);
  if (!data) return <p>Loading…</p>;
  const kinds = Object.entries(data.catalog).filter(
    ([, s]) => s.section === section,
  );
  return (
    <div className="stack">
      <p className="admin-intro">{intro[section]}</p>
      {!data.encryption.enabled && (
        <p className="admin-warn" role="note">
          <Lock /> Secret storage is off. Set <code>SETTINGS_KEY</code> (32
          random bytes, for example <code>openssl rand -hex 32</code>) on the
          server to save passwords, tokens and keys.
        </p>
      )}
      {kinds.map(([kind, spec]) => {
        if (spec.connection && teams?.length)
          spec = {
            ...spec,
            fields: spec.fields.map((f) =>
              f.name === "team" ? { ...f, type: "select", options: teams } : f,
            ),
          };
        const entries = data.items.filter((x) => x.kind === kind);
        const canAdd = spec.many || !entries.length;
        return (
          <div className="card stack admin-kind" key={kind}>
            <div className="row wrap">
              <div>
                <h2>
                  {spec.label}{" "}
                  <span className={"admin-status " + spec.status}>
                    {kind === "gitlab_ci" ? "Live" : spec.connection ? "Read-only" : spec.status === "live" ? "Live" : "Stored"}
                  </span>
                </h2>
                <small>{spec.description}</small>
              </div>
              {canAdd && adding !== kind && (
                <button className="right" onClick={() => setAdding(kind)}>
                  <Plus /> {entries.length ? "Add another" : "Configure"}
                </button>
              )}
            </div>
            {entries.map((e) => (
              <Entry
                key={e.name}
                kind={kind}
                spec={spec}
                entry={e}
                api={api}
                fail={fail}
                reload={load}
              />
            ))}
            {adding === kind && (
              <Entry
                kind={kind}
                spec={spec}
                api={api}
                fail={fail}
                reload={() => {
                  setAdding(null);
                  load();
                }}
                cancel={() => setAdding(null)}
              />
            )}
            {!entries.length && adding !== kind && (
              <small>Not configured.</small>
            )}
          </div>
        );
      })}
      {section === "Notifications" && <Deliveries api={api} fail={fail} />}
    </div>
  );
}

function Entry({ kind, spec, entry, api, fail, reload, cancel }) {
  const [open, setOpen] = useState(!entry);
  const [clear, setClear] = useState([]);
  const [note, setNote] = useState("");
  const isNew = !entry;
  function submit(e) {
    e.preventDefault();
    const f = e.currentTarget.elements;
    const config = {},
      secrets = {};
    for (const field of spec.fields) {
      const el = f[field.name];
      if (field.type === "bool") config[field.name] = el.checked;
      else if (field.type === "secret")
        el.value && (secrets[field.name] = el.value);
      else if (el.value !== "") config[field.name] = el.value;
    }
    const name = spec.single ? "default" : isNew ? f.name.value : entry.name;
    api("admin/settings", {
      kind,
      name,
      enabled: f.enabled.checked,
      config,
      secrets,
      clear,
    })
      .then(() => {
        setNote("Saved");
        setClear([]);
        if (isNew) reload();
        else {
          setOpen(false);
          reload();
        }
      })
      .catch(fail);
  }
  const [testing, setTesting] = useState(false);
  const health = entry?.config.health;
  const test = () => {
    if (spec.connection) {
      setTesting(true);
      setNote("");
      api("admin/settings/test", { kind, name: entry.name })
        .then(reload)
        .catch((e) => setNote(e.message))
        .finally(() => setTesting(false));
      return;
    }
    setNote("Sending…");
    api("admin/settings/test", { kind, name: entry.name })
      .then((r) =>
        setNote("Delivered · HTTP " + r.status + " in " + r.ms + " ms"),
      )
      .catch((e) => setNote(e.message));
  };
  const remove = () =>
    confirm("Remove " + spec.label + " " + entry.name + "?") &&
    api("admin/settings/delete", { kind, name: entry.name })
      .then(reload)
      .catch(fail);
  if (!open)
    return (
      <div className={spec.connection ? "admin-entry connection-entry" : "admin-entry row wrap"}>
        <span
          className={"admin-dot" + (entry.enabled ? " on" : "")}
          aria-hidden="true"
        />
        <strong>{spec.single ? spec.label : entry.name}</strong>
        {spec.connection && (
          <div className="connection-info">
            <small>
              {entry.config.team} ·{" "}
              {entry.config.provider || entry.config.namespace || entry.config.username || (entry.config.project ? "Project #" + entry.config.project : "Read-only")}
              {kind === "gitlab_ci" && (entry.secrets.retry_token ? " · Duo retries enabled" : " · Read-only")}
            </small>
            <small>{entry.config.endpoint}</small>
            <small
              role="status"
              className={health?.result === "Failed" ? "admin-warn" : ""}
            >
              {testing
                ? "Testing connection…"
                : health
                  ? health.result +
                    " · " +
                    health.ms +
                    " ms · " +
                    new Date(health.checked).toLocaleString()
                  : "Untested"}
            </small>
          </div>
        )}
        <small>
          {entry.enabled ? "Enabled" : "Disabled"}
          {entry.locked && " · secrets need the original SETTINGS_KEY"}
          {entry.updated_by && " · updated by " + entry.updated_by}
          {" · " + new Date(entry.updated).toLocaleString()}
        </small>
        <span className="row wrap right admin-entry-actions">
          {note && <small role="status">{note}</small>}
          {spec.test && (
            <button disabled={testing} onClick={test}>
              {spec.connection ? <Plug /> : <Send />} Test
            </button>
          )}
          <button onClick={() => setOpen(true)}>Edit</button>
          <button
            className="build-remove"
            aria-label={"Remove " + entry.name}
            onClick={remove}
          >
            <Trash2 />
          </button>
        </span>
      </div>
    );
  return (
    <form className="admin-form" onSubmit={submit}>
      {!spec.single && (
        <label>
          Name
          <input
            name="name"
            required
            maxLength={60}
            pattern="[A-Za-z0-9][A-Za-z0-9 ._\-]{0,59}"
            defaultValue={entry?.name || ""}
            disabled={!isNew}
            placeholder="e.g. production"
          />
        </label>
      )}
      {spec.fields.map((f) => {
        const value = entry?.config?.[f.name];
        const saved = entry?.secrets?.[f.name] && !clear.includes(f.name);
        if (f.type === "bool")
          return (
            <label className="admin-check" key={f.name}>
              <input
                type="checkbox"
                name={f.name}
                defaultChecked={value === undefined ? !!f.default : value}
              />{" "}
              {f.label}
            </label>
          );
        if (f.type === "select")
          return (
            <label key={f.name}>
              {f.label}
              <select name={f.name} defaultValue={value || f.options[0]}>
                {f.options.map((o) => (
                  <option key={o}>{o}</option>
                ))}
              </select>
            </label>
          );
        if (f.type === "secret")
          return (
            <label key={f.name}>
              <span className="row">
                {f.label}
                {saved && (
                  <small className="admin-saved">
                    <Lock /> saved
                  </small>
                )}
                {saved && !f.required && (
                  <button
                    type="button"
                    className="admin-link"
                    onClick={() => setClear([...clear, f.name])}
                  >
                    Clear
                  </button>
                )}
              </span>
              <input
                name={f.name}
                type="password"
                autoComplete="new-password"
                required={f.required && !saved}
                placeholder={
                  saved
                    ? "Leave blank to keep the saved value"
                    : f.placeholder || ""
                }
              />
            </label>
          );
        return (
          <label key={f.name}>
            {f.label}
            <input
              name={f.name}
              type={
                f.type === "number"
                  ? "number"
                  : f.type === "url"
                    ? "text"
                    : "text"
              }
              inputMode={f.type === "url" ? "url" : undefined}
              min={f.min}
              max={f.max}
              required={f.required}
              defaultValue={value ?? ""}
              placeholder={f.placeholder || ""}
            />
          </label>
        );
      })}
      {spec.connection && entry && (
        <small>
          Re-enter all saved tokens if you change the destination, account or
          workspace.
        </small>
      )}
      <label className="admin-check">
        <input
          type="checkbox"
          name="enabled"
          defaultChecked={entry ? entry.enabled : true}
        />{" "}
        Enabled
      </label>
      <div className="row admin-form-actions">
        <button className="primary">Save</button>
        <button
          type="button"
          onClick={() => (isNew ? cancel() : (setOpen(false), setClear([])))}
        >
          Cancel
        </button>
        {note && <small role="status">{note}</small>}
      </div>
    </form>
  );
}

function Deliveries({ api, fail }) {
  const [list, setList] = useState(null);
  const load = () => api("admin/notifications").then(setList).catch(fail);
  useEffect(() => {
    load();
  }, []);
  return (
    <div className="card stack">
      <div className="row wrap">
        <div>
          <h2>Recent deliveries</h2>
          <small>
            Sent automatically for agent approvals, new high and critical
            incidents, AI triage awaiting approval and (by email, to the owner)
            Studio runs awaiting approval. Checked every 15 seconds; each item
            is sent once.
          </small>
        </div>
        <button className="right" onClick={load}>
          Refresh
        </button>
      </div>
      {list && !list.length && <small>Nothing sent yet.</small>}
      {(list || []).map((n) => {
        const ok = n.results.filter(
          (r) => r.status >= 200 && r.status < 300,
        ).length;
        return (
          <div className="admin-entry row wrap" key={n.source + n.ref_id}>
            <span
              className={
                "admin-dot" + (ok === n.results.length && ok ? " on" : "")
              }
              aria-hidden="true"
            />
            <strong>{n.title}</strong>
            <small className="right">
              {n.results.length
                ? ok + " of " + n.results.length + " delivered"
                : "No destinations subscribed"}
              {n.results
                .filter((r) => !(r.status >= 200 && r.status < 300))
                .map(
                  (r) =>
                    " · " + r.name + ": " + (r.error || "HTTP " + r.status),
                )
                .join("")}
              {" · " + new Date(n.created).toLocaleString()}
            </small>
          </div>
        );
      })}
    </div>
  );
}
