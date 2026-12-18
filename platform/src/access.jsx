import React, { useEffect, useState } from "react";
import { Trash2, Plus } from "lucide-react";

const labels = {
  RequireMFA: "Require MFA",
  Coder: "Coder",
  Studio: "Studio",
  Security: "Security",
  Operations: "Operations",
  PodLogs: "Read pod logs",
  BuildLogs: "Read Jenkins console logs",
  GitLabLogs: "Read GitLab job logs",
  LogSearch: "Search centralized logs",
  PipelineRetry: "Retry failed GitLab pipelines with Duo",
  MCPReview: "Review MCP calls",
  StudioReview: "Review Studio runs",
  RunbookStaging: "Run staging procedures", RunbookProduction: "Run production procedures",
};
const policies = {
  MCP: "Agent MCP calls awaiting approval",
  Studio: "Studio workflow checkpoints",
  Security: "Security triage recommendations",
};
const toggle = (list, value) =>
  list.includes(value) ? list.filter((x) => x !== value) : [...list, value];

function Choice({ checked, onChange, children }) {
  return (
    <label className="grant">
      <input type="checkbox" checked={checked} onChange={onChange} />
      {children}
    </label>
  );
}

export function Access({ api, teams, user, reload }) {
  const [team, select] = useState(user.team);
  const [data, set] = useState(null),
    [busy, lock] = useState(false);
  const [dirty, mark] = useState(false),
    [message, say] = useState(""),
    [error, warn] = useState("");
  const [version, refresh] = useState(0);
  useEffect(() => {
    let active = true;
    set(null);
    warn("");
    mark(false);
    api("admin/access?team=" + encodeURIComponent(team))
      .then((r) => {
        if (active) set(r);
      })
      .catch((e) => {
        if (active) warn(e.message);
      });
    return () => {
      active = false;
    };
  }, [team, version]);
  function change(patch) {
    set({ ...data, ...patch });
    mark(true);
    say("");
    warn("");
  }
  function edit(kind, name, patch) {
    change({
      [kind]: data[kind].map((row) =>
        row.name === name ? { ...row, ...patch } : row,
      ),
    });
  }
  function add(e, kind) {
    e.preventDefault();
    const name = e.currentTarget.elements.title.value.trim();
    if (
      !name ||
      data[kind].some((row) => row.name.toLowerCase() === name.toLowerCase())
    )
      return warn("Choose a unique name.");
    change({
      [kind]: [
        ...data[kind],
        { name, members: [], [kind === "roles" ? "permissions" : "roles"]: [] },
      ],
    });
    e.currentTarget.reset();
  }
  function remove(kind, name) {
    if (!confirm("Remove " + name + " and its assignments when you save?"))
      return;
    const patch = { [kind]: data[kind].filter((row) => row.name !== name) };
    if (kind === "roles")
      patch.groups = data.groups.map((g) => ({
        ...g,
        roles: g.roles.filter((r) => r !== name),
      }));
    change(patch);
  }
  function discard() {
    return !dirty || confirm("Discard the unsaved changes?");
  }
  async function save() {
    lock(true);
    warn("");
    try {
      const { roles, groups, revision, independent } = data;
      await api("admin/access", { team, roles, groups, revision, independent });
      say("Access saved for " + team + ".");
      mark(false);
      refresh((v) => v + 1);
      await reload();
    } catch (e) {
      warn(e.message);
    } finally {
      lock(false);
    }
  }
  return (
    <div className="access-editor stack">
      <div className="row wrap">
        <label>
          Workspace
          <select
            disabled={busy}
            value={team}
            onChange={(e) => {
              if (discard()) {
                select(e.target.value);
                say("");
              }
            }}
          >
            {teams.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
        </label>
        <button
          className="right"
          disabled={busy}
          onClick={() => {
            if (discard()) {
              refresh((v) => v + 1);
              say("");
            }
          }}
        >
          Reload
        </button>
        <button
          className="primary"
          disabled={busy || !data || !dirty}
          onClick={save}
        >
          Save access
        </button>
      </div>
      {message && <span role="status">{message}</span>}
      {error && <span role="alert">{error}</span>}
      {!data && !error && <small>Loading access…</small>}
      {data && (
        <fieldset disabled={busy} className="stack">
          {["roles", "groups"].map((kind) => {
            const role = kind === "roles",
              title = role ? "role" : "group";
            return (
              <section className="card stack" key={kind}>
                <h2>{role ? "Custom roles" : "Groups"}</h2>
                <p>
                  {role
                    ? "Permissions add to the account’s base role. Assign roles directly or through groups."
                    : "Members inherit every role selected for their groups."}
                </p>
                <form className="row wrap" onSubmit={(e) => add(e, kind)}>
                  <input
                    aria-label={"New " + title + " name"}
                    placeholder={role ? "Role name" : "Group name"}
                    name="title"
                    maxLength={60}
                    required
                  />
                  <button>
                    <Plus />
                    Add {title}
                  </button>
                </form>
                {data[kind].map((row) => {
                  const key = role ? "permissions" : "roles";
                  return (
                    <article className="stack" key={row.name}>
                      <div className="row wrap">
                        <strong>{row.name}</strong>
                        <button
                          className="right"
                          aria-label={"Remove " + title + " " + row.name}
                          onClick={() => remove(kind, row.name)}
                        >
                          <Trash2 />
                        </button>
                      </div>
                      <div className="grant-grid">
                        {(role
                          ? data.permissions
                          : data.roles.map((r) => r.name)
                        ).map((value) => (
                          <Choice
                            key={value}
                            checked={row[key].includes(value)}
                            onChange={() =>
                              edit(kind, row.name, {
                                [key]: toggle(row[key], value),
                              })
                            }
                          >
                            {role ? labels[value] : value}
                          </Choice>
                        ))}
                      </div>
                      {!role && (
                        <label>
                          OIDC group ID or name (optional)
                          <input
                            maxLength={500}
                            value={row.directory || ""}
                            onChange={(e) =>
                              edit(kind, row.name, {
                                directory: e.target.value,
                              })
                            }
                            placeholder="Exact value from the groups claim"
                          />
                        </label>
                      )}
                      {!role && !data.roles.length && (
                        <small>
                          Add a role above to give this group access.
                        </small>
                      )}
                      <details>
                        <summary>
                          {role ? "Direct assignments" : "Group members"} (
                          {row.members.length})
                        </summary>
                        {data.people.map((p) => (
                          <Choice
                            key={p.id}
                            checked={row.members.includes(p.id)}
                            onChange={() =>
                              edit(kind, row.name, {
                                members: toggle(row.members, p.id),
                              })
                            }
                          >
                            {p.email} · {p.role}
                          </Choice>
                        ))}
                      </details>
                    </article>
                  );
                })}
                {!role && (
                  <small>
                    {data.directoryEnabled
                      ? "OIDC configured."
                      : "OIDC is not configured on this server."}{" "}
                    Directory matches update at SSO sign-in. Manual assignments
                    remain in place.
                  </small>
                )}
                {role && (
                  <small>
                    Read pod logs also needs Operations access. Require MFA applies to password accounts and needs
                    SETTINGS_KEY. Studio includes building agents and publishing
                    knowledge. MCP reviewers can see tool arguments. Studio
                    reviewers also need Studio access and can see pending inputs
                    when independent review is on. Only admins can review
                    another admin’s requests.
                  </small>
                )}
              </section>
            );
          })}
          <section className="card stack">
            <h2>Independent review</h2>
            <p>
              Require someone other than the requester to decide existing
              approval requests. These settings do not create new checkpoints.
            </p>
            {data.channels.map((channel) => (
              <Choice
                key={channel}
                checked={data.independent.includes(channel)}
                onChange={() =>
                  change({ independent: toggle(data.independent, channel) })
                }
              >
                {policies[channel]}
              </Choice>
            ))}
            <small>
              Keep two active workspace administrators available. Only
              administrators can review security triage.
            </small>
          </section>
          <section className="card stack">
            <h2>Access preview</h2>
            {data.people.map((p) => {
              const groups = data.groups.filter(
                (g) =>
                  g.members.includes(p.id) ||
                  (g.directory &&
                    p.directory_groups.includes(g.directory.trim())),
              );
              const roles = data.roles.filter(
                (r) =>
                  r.members.includes(p.id) ||
                  groups.some((g) => g.roles.includes(r.name)),
              );
              const grants = [...new Set(roles.flatMap((r) => r.permissions))];
              return (
                <article key={p.id}>
                  <strong>{p.email}</strong> · {p.role}
                  <div>
                    {p.role === "disabled"
                      ? "Account disabled"
                      : grants.length
                        ? "Additional grants · " +
                          grants.map((k) => labels[k]).join(", ")
                        : "Base role only"}
                  </div>
                  {p.directory_synced && (
                    <div>
                      <small>
                        Last directory sync ·{" "}
                        {new Date(p.directory_synced).toLocaleString()}
                      </small>
                    </div>
                  )}
                  {!!roles.length && (
                    <small>Roles · {roles.map((r) => r.name).join(", ")}</small>
                  )}
                </article>
              );
            })}
          </section>
          {dirty && (
            <button className="primary" onClick={save}>
              Save workspace changes
            </button>
          )}
        </fieldset>
      )}
    </div>
  );
}
