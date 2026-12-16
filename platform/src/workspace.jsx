import React, { useEffect, useState } from "react";
import {
  ChevronRight,
  File,
  Folder,
  FolderGit2,
  GitBranch,
  HardDrive,
  MessageSquarePlus,
  Pencil,
  RefreshCw,
  X,
} from "lucide-react";

const lang = (path) => (path.match(/\.([a-z0-9]+)$/i)?.[1] || "").toLowerCase();
const size = (n) =>
  n == null
    ? ""
    : n < 1024
      ? n + " B"
      : (n / 1024).toFixed(n < 10240 ? 1 : 0) + " KB";

// Coder's workspace: a server folder (read-only) or a GitHub repository.
export function Workspace({ api, fail, edit, active }) {
  const [state, setState] = useState(null);
  const [source, setSource] = useState(
    () => localStorage.workspaceSource || "",
  );
  const [path, setPath] = useState("");
  const [entries, setEntries] = useState(null);
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    api("workspace/sources")
      .then((r) => {
        setState(r);
        if (!r.sources.some((s) => s.id === source))
          setSource(r.sources[0]?.id || "");
      })
      .catch((e) => {
        setState({ sources: [], admin: false });
        fail(e);
      });
  }, []);
  useEffect(() => {
    if (!source) return;
    localStorage.workspaceSource = source;
    open("");
  }, [source]);

  async function open(next) {
    setBusy(true);
    try {
      const r = await api("workspace/list", { source, path: next });
      setEntries(r.entries);
      setPath(next);
      setFile(null);
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }
  async function read(p) {
    setBusy(true);
    try {
      setFile(await api("workspace/read", { source, path: p }));
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  if (!state) return <p className="muted ws-loading">Loading workspace…</p>;
  const current = state.sources.find((s) => s.id === source);
  if (!state.sources.length)
    return (
      <div className="ws-empty">
        <FolderGit2 />
        <strong>Connect a repository or folder</strong>
        <small>
          Coder can browse code from a GitHub or GitLab repository or a folder
          on this server, then review files in the conversation.
        </small>
        <ul>
          <li>
            <strong>GitHub or GitLab:</strong> Admin → Source control, and list
            the repositories for Coder.
          </li>
          <li>
            <strong>Server folder:</strong> set <code>WORKSPACE_DIR</code> in{" "}
            <code>.env</code> to a folder and restart. It is mounted read-only.
          </li>
        </ul>
        {state.admin && (
          <a className="button" href="#Admin">
            Open Admin
          </a>
        )}
      </div>
    );

  const crumbs = path ? path.split("/") : [];
  return (
    <div className="ws">
      <div className="ws-source">
        {current?.kind === "local" ? <HardDrive /> : <GitBranch />}
        <select
          aria-label="Workspace source"
          value={source}
          onChange={(e) => setSource(e.target.value)}
        >
          {state.sources.map((s) => (
            <option key={s.id} value={s.id}>
              {s.label} · {s.detail}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="ws-icon"
          aria-label="Reload folder"
          onClick={() => open(path)}
          disabled={busy}
        >
          <RefreshCw />
        </button>
      </div>

      <nav className="ws-crumbs" aria-label="Folder path">
        <button type="button" onClick={() => open("")}>
          {current?.kind === "local" ? "root" : current?.label.split("/").pop()}
        </button>
        {crumbs.map((c, i) => (
          <React.Fragment key={i}>
            <ChevronRight aria-hidden="true" />
            <button
              type="button"
              onClick={() => open(crumbs.slice(0, i + 1).join("/"))}
            >
              {c}
            </button>
          </React.Fragment>
        ))}
      </nav>

      {file ? (
        <div className="ws-file">
          <div className="ws-file-head">
            <File />
            <strong title={file.path}>{file.path.split("/").pop()}</strong>
            <button
              type="button"
              className="ws-icon"
              aria-label="Close file"
              onClick={() => setFile(null)}
            >
              <X />
            </button>
          </div>
          <pre className="ws-code" data-lang={lang(file.path)}>
            <code>{file.content}</code>
          </pre>
          <div className="ws-actions">
            <button
              type="button"
              className="primary"
              disabled={!!active}
              onClick={() =>
                edit(
                  `Review ${file.path}:\n\n\`\`\`${lang(file.path)}\n${file.content.slice(0, 30000)}\n\`\`\`\n`,
                )
              }
            >
              <MessageSquarePlus /> Ask Coder
            </button>
            {current?.commit && (
              <button type="button" onClick={() => setEditing(true)}>
                <Pencil /> Edit and commit
              </button>
            )}
          </div>
        </div>
      ) : (
        <ul className="ws-tree" aria-busy={busy || undefined}>
          {entries?.map((e) => (
            <li key={e.path}>
              <button
                type="button"
                onClick={() => (e.type === "dir" ? open(e.path) : read(e.path))}
              >
                {e.type === "dir" ? <Folder className="ws-dir" /> : <File />}
                <span>{e.name}</span>
                {e.type === "file" && <small>{size(e.size)}</small>}
              </button>
            </li>
          ))}
          {entries && !entries.length && (
            <li className="muted ws-none">This folder is empty.</li>
          )}
        </ul>
      )}
      {editing && file && (
        <Commit
          api={api}
          fail={fail}
          source={source}
          file={file}
          close={() => setEditing(false)}
          done={(r) => {
            setEditing(false);
            edit(
              `Committed ${file.path} to branch ${r.branch}. Open a ${current?.kind === "gitlab" ? "merge request" : "pull request"}: ${r.compare}\n`,
            );
          }}
        />
      )}
    </div>
  );
}

function Commit({ api, fail, source, file, close, done }) {
  const [content, setContent] = useState(file.content);
  const [message, setMessage] = useState(
    "Update " + file.path.split("/").pop(),
  );
  const [busy, setBusy] = useState(false);
  return (
    <dialog
      className="build-sheet ws-commit"
      open
      aria-label={"Edit " + file.path}
    >
      <form
        className="stack"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          try {
            done(
              await api("workspace/commit", {
                source,
                path: file.path,
                content,
                message,
                revision: file.revision,
              }),
            );
          } catch (err) {
            fail(err);
          } finally {
            setBusy(false);
          }
        }}
      >
        <div className="row">
          <strong>Edit {file.path}</strong>
          <button
            type="button"
            className="right ws-icon"
            aria-label="Close"
            onClick={close}
          >
            <X />
          </button>
        </div>
        <textarea
          className="ws-editor"
          spellCheck="false"
          value={content}
          onChange={(e) => setContent(e.target.value)}
        />
        <label>
          Commit message
          <input
            value={message}
            maxLength="180"
            required
            onChange={(e) => setMessage(e.target.value)}
          />
        </label>
        <small className="muted">
          The change goes to a new <code>virgo/…</code> branch, never to the
          default branch. Open a pull or merge request to merge it.
        </small>
        <div className="row">
          <button
            className="primary"
            disabled={busy || content === file.content}
            aria-busy={busy || undefined}
          >
            {busy ? "Committing…" : "Commit to new branch"}
          </button>
          <button type="button" onClick={close}>
            Cancel
          </button>
        </div>
      </form>
    </dialog>
  );
}
