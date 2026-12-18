import React, { useEffect, useState } from "react";
import { Activity, Plus, Trash2 } from "lucide-react";
const base = "admin/governance";
const number = (n) => Number(n).toLocaleString();
const price = (n) =>
  n === null
    ? "Unpriced"
    : new Intl.NumberFormat("en-US", {
        style: "currency",
        currency: "USD",
        maximumFractionDigits: 6,
      }).format(n);

function Budget({ people, save, busy }) {
  const [selected, choose] = useState("");
  const account = people.find((p) => String(p.id) === selected) ?? people[0];
  return (
    <section className="card stack">
      <h2>Personal token budget</h2>
      <small>
        Both personal and workspace limits apply. Set the workspace limit under
        Usage.
      </small>
      {!account ? (
        <p>No accounts in this workspace.</p>
      ) : (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            save(account.id, Number(e.currentTarget.elements.limit.value));
          }}
        >
          <label>
            Account
            <select value={account.id} onChange={(e) => choose(e.target.value)}>
              {people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.email}
                </option>
              ))}
            </select>
          </label>
          <label>
            Monthly tokens
            <input
              name="limit"
              key={account.id + "-" + account.budget}
              required
              type="number"
              min="0"
              max="1000000000000"
              defaultValue={account.budget}
            />
          </label>
          <small>
            {number(account.used)} tokens used this month. Zero removes the
            personal limit.
          </small>
          <button disabled={busy}>Save personal limit</button>
        </form>
      )}
    </section>
  );
}

export function Governance({ api, user, teams, reload }) {
  const [team, select] = useState(user.team),
    [data, set] = useState(null);
  const [models, editModels] = useState(""),
    [busy, lock] = useState(false),
    [dirty, mark] = useState(false);
  const [error, warn] = useState(""),
    [notice, say] = useState(""),
    [health, status] = useState(""),
    [version, refresh] = useState(0);
  useEffect(() => {
    let active = true;
    set(null);
    mark(false);
    warn("");
    api(base + "?team=" + encodeURIComponent(team))
      .then((result) => {
        if (active) {
          set(result);
          editModels(result.models.join(", "));
        }
      })
      .catch((e) => {
        if (active) warn(e.message);
      });
    return () => {
      active = false;
    };
  }, [team, version]);
  const discard = () => !dirty || confirm("Discard unsaved policy changes?");
  function edit(patch) {
    mark(true);
    say("");
    warn("");
    set({ ...data, ...patch });
  }
  async function checkHealth() {
    lock(true);
    status("Contacting model server…");
    const start = performance.now();
    try {
      const list = await api("admin/models");
      status(
        "Discovery succeeded · " +
          list.length +
          (list.length === 1 ? " model · " : " models · ") +
          Math.round(performance.now() - start) +
          " ms",
      );
    } catch (e) {
      status("Discovery failed · " + e.message);
    } finally {
      lock(false);
    }
  }
  async function save(person, monthly_tokens) {
    lock(true);
    warn("");
    say("");
    try {
      if (person) {
        await api(base + "/budget", { team, person, monthly_tokens });
        set({
          ...data,
          people: data.people.map((p) =>
            p.id === person ? { ...p, budget: String(monthly_tokens) } : p,
          ),
        });
        say("Personal limit saved.");
      } else {
        const { revision, local_only, screen_credentials, prices } = data;
        await api(base, {
          team,
          revision,
          local_only,
          screen_credentials,
          models: models
            .split(",")
            .map((m) => m.trim())
            .filter(Boolean),
          prices: prices.map((p) => ({
            ...p,
            input: Number(p.input),
            output: Number(p.output),
          })),
        });
        mark(false);
        say("Policy saved for " + team + ".");
        refresh((v) => v + 1);
        await reload();
      }
    } catch (e) {
      warn(e.message);
    } finally {
      lock(false);
    }
  }
  return (
    <div className="gov stack">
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
      </div>
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {!data && !error && <small>Loading policy…</small>}
      {data && (
        <>
          <section className="card stack">
            <div className="row wrap">
              <h2>Inference endpoints</h2>
              <button disabled={busy} onClick={checkHealth}>
                <Activity />
                Check discovery
              </button>
            </div>
            <div className="row wrap">
              {[
                ["Model", data.modelPrivate],
                ["Voice", data.voicePrivate],
              ].map(([name, local]) => (
                <span className="tag" key={name}>
                  {name} ·{" "}
                  {local === null
                    ? "Off"
                    : local
                      ? "Local address"
                      : "Other address"}
                </span>
              ))}
            </div>
            {health && <small role="status">{health}</small>}
            <small>
              Discovery checks the deployment model list. It sends no prompt.
            </small>
          </section>
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault();
              save();
            }}
          >
            <section className="card stack">
              <h2>Workspace policy</h2>
              <label>
                Allowed chat model IDs
                <input
                  placeholder="Comma-separated model IDs"
                  value={models}
                  onChange={(e) => {
                    editModels(e.target.value);
                    edit({});
                  }}
                />
              </label>
              <small>
                Leave blank to inherit the deployment policy. Routes outside the
                list will be blocked.
              </small>
              <label className="grant">
                <input
                  type="checkbox"
                  checked={data.local_only}
                  onChange={(e) => edit({ local_only: e.target.checked })}
                />
                Local inference only
              </label>
              <small>
                Restrict model, embedding and voice requests to recognized local
                addresses. Tools and connectors have separate destinations.
              </small>
              {data.local_only &&
                (!data.modelPrivate || data.voicePrivate === false) && (
                  <p role="alert">
                    Saving will block requests to endpoints marked Other
                    address.
                  </p>
                )}
              <label className="grant">
                <input
                  type="checkbox"
                  checked={data.screen_credentials}
                  onChange={(e) =>
                    edit({ screen_credentials: e.target.checked })
                  }
                />
                Block likely credentials
              </label>
              <small>
                Check text for common tokens, private keys and password
                assignments. This also blocks audio uploads. Detection is
                approximate.
              </small>
            </section>
            <section className="card stack">
              <h2>Model rates</h2>
              <small>
                USD per million tokens. Current rates apply to the whole month,
                including earlier usage.
              </small>
              {data.prices.map((p, i) => (
                <div className="rate" key={i}>
                  {["model", "input", "output"].map((k, j) => (
                    <label key={k}>
                      {["Model ID", "Input", "Output"][j]}
                      <input
                        required
                        type={j ? "number" : "text"}
                        min="0"
                        max="1000000"
                        step="any"
                        value={p[k]}
                        onChange={(e) =>
                          edit({
                            prices: data.prices.map((r, n) =>
                              n === i ? { ...r, [k]: e.target.value } : r,
                            ),
                          })
                        }
                      />
                    </label>
                  ))}
                  <button
                    type="button"
                    aria-label={"Remove rate " + (i + 1)}
                    onClick={() =>
                      edit({ prices: data.prices.filter((_, n) => n !== i) })
                    }
                  >
                    <Trash2 />
                  </button>
                </div>
              ))}
              <div className="row wrap">
                <button
                  type="button"
                  onClick={() =>
                    edit({
                      prices: [
                        ...data.prices,
                        { model: "", input: "", output: "" },
                      ],
                    })
                  }
                >
                  <Plus />
                  Add rate
                </button>
                <button className="primary right" disabled={busy || !dirty}>
                  Save policy
                </button>
              </div>
            </section>
          </form>
          <Budget people={data.people} busy={busy} save={save} />
          <section className="card stack">
            <h2>This month by model</h2>
            <small>
              Estimated cost and 95th percentile duration of recorded runs.
            </small>
            {!data.usage.length && <p>No usage recorded yet.</p>}
            {data.usage.map((r) => (
              <article key={r.model}>
                <div className="row wrap">
                  <strong>{r.model}</strong>
                  <strong className="right">{price(r.cost)}</strong>
                </div>
                <p>
                  {number(r.input)} input · {number(r.output)} output tokens
                </p>
                <small>
                  {r.requests} {r.requests === 1 ? "run" : "runs"} ·{" "}
                  {r.estimated} with estimated tokens · p95{" "}
                  {r.p95 === null ? "unavailable" : number(r.p95) + " ms"}
                </small>
              </article>
            ))}
          </section>
        </>
      )}
    </div>
  );
}
