import React, { useEffect, useState } from "react";
export function Repository({ info, api, fail, edit, draft }) {
  const [path, select] = useState(info.files[0]),
    [file, set] = useState(null),
    [content, change] = useState(""),
    [busy, run] = useState(""),
    [output, show] = useState(null);
  async function act(action) {
    let message;
    if (action === "commit") {
      message = prompt(
        "Commit " + path + " to " + info.branch + "? Enter the commit message.",
      );
      if (!message?.trim()) return;
    }
    run(action);
    show(null);
    try {
      const result = await api("project/" + action, {
        path,
        content,
        message,
        revision: file?.revision,
      });
      if (action === "open") {
        set(result);
        change(result.content);
      } else if (action === "commit") {
        set(null);
        show({ stdout: "Committed to " + info.branch + ". Reopen to edit." });
      } else show(result);
    } catch (e) {
      fail(e);
    } finally {
      run("");
    }
  }
  const dirty = file && file.content !== content;
  return (
    <details className="lab">
      <summary>
        {info.repo} · {info.branch}
      </summary>
      <fieldset disabled={!!busy} className="stack">
        <div className="row">
          <select
            aria-label="Project file"
            value={path}
            onChange={(e) => {
              if (dirty && !confirm("Discard edits?")) return;
              select(e.target.value);
              set(null);
              show(null);
            }}
          >
            {info.files.map((f) => (
              <option key={f}>{f}</option>
            ))}
          </select>
          <button
            onClick={() => {
              if (!dirty || confirm("Discard edits?")) act("open");
            }}
          >
            Open
          </button>
        </div>
        {file && (
          <>
            <textarea
              spellCheck={false}
              rows="12"
              aria-label="File contents"
              value={content}
              onChange={(e) => {
                change(e.target.value);
                show(null);
              }}
            />
            <div className="row wrap">
              <button
                disabled={!!draft || content.length > 31500}
                onClick={() => edit("Review " + path + "\n" + content)}
              >
                Prepare AI review
              </button>
              {info.executor && (
                <>
                  <button onClick={() => act("validate")}>Run tests</button>
                  <button onClick={() => act("build")}>Docker build</button>
                  {/\.html?$/i.test(path) && (
                    <button onClick={() => act("preview")}>Screenshots</button>
                  )}
                </>
              )}
              {info.write && (
                <button
                  className="primary"
                  disabled={!dirty}
                  onClick={() => act("commit")}
                >
                  Commit edit
                </button>
              )}
            </div>
            {dirty && (
              <details>
                <summary>Original file</summary>
                <pre>{file.content}</pre>
              </details>
            )}
          </>
        )}
        {busy && <p role="status">{busy}…</p>}
        {output?.images
          ? output.images.map((x) => (
              <figure key={x.width}>
                <figcaption>
                  {x.width} × {x.height}
                </figcaption>
                <img
                  width={x.width}
                  src={"data:image/jpeg;base64," + x.base64}
                  alt="Rendered HTML"
                />
              </figure>
            ))
          : output && (
              <pre>
                {output.ok === false ? "Failed\n" : ""}
                {output.stdout}
                {output.stderr}
              </pre>
            )}
      </fieldset>
    </details>
  );
}
export function Runtime({ api, fail }) {
  const [data, set] = useState(null);
  useEffect(() => {
    api("admin/runtime").then(set).catch(fail);
  }, []);
  return (
    <div className="stack card">
      <div className="row wrap">
        <h2>Local inference</h2>
        <button
          className="right"
          onClick={() => api("admin/runtime").then(set).catch(fail)}
        >
          Refresh runtime
        </button>
      </div>
      {!data && <p>Checking the inference server…</p>}
      {data && !data.models && !data.gpu && (
        <p>Set OLLAMA_URL or GPU_METRICS_URL to monitor the local server.</p>
      )}
      {data?.models?.map((m) => (
        <div key={m.name}>
          <strong>{m.name}</strong> · {(m.size / 1e9).toFixed(1)} GB ·{" "}
          {m.loaded
            ? (m.vram / 1e9).toFixed(1) + " GB in GPU memory"
            : "Unloaded"}
          <button
            onClick={() => {
              if (
                confirm(
                  (m.loaded ? "Unload " : "Load ") +
                    m.name +
                    " on the shared model server?",
                )
              )
                api("admin/runtime", { model: m.name, load: !m.loaded })
                  .then(() => api("admin/runtime"))
                  .then(set)
                  .catch(fail);
            }}
          >
            {m.loaded ? "Unload" : "Load for 10 minutes"}
          </button>
        </div>
      ))}
      {data?.gpu?.map((g, i) => (
        <div key={i}>
          GPU {g.gpu} · {g.metric} · {g.value}{" "}
          {g.metric === "GPU_UTIL"
            ? "%"
            : g.metric === "GPU_TEMP"
              ? "°C"
              : "MiB"}
        </div>
      ))}
    </div>
  );
}
