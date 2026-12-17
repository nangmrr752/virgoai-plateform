import React, { useEffect, useRef, useState } from "react";
import {
  Plus,
  Search,
  Play,
  MessageSquare,
  Workflow,
  Copy,
  Trash2,
  Eye,
  Sparkles,
  Clock,
  X,
} from "lucide-react";

const copy = {
  Studio: {
    title: "Studio",
    lead: "Build private prompt workflows, run them on demand or on a schedule.",
    create: "Create workflow",
    run: "Run",
    empty: "No workflows yet. Create one from blank or open the canvas.",
  },
  Bots: {
    title: "Bots",
    lead: "Assistants with fixed instructions, shared with your workspace or a role.",
    create: "Create bot",
    run: "Chat",
    empty: "No bots yet.",
  },
  Knowledge: {
    title: "Knowledge",
    lead: "Documents people can search and cite in Chat.",
    create: "Add document",
    run: null,
    empty: "No documents yet.",
  },
};

export const AUDIENCE_LABEL = {
  all: "Workspace",
  member: "Members",
  analyst: "Analysts",
  developer: "Developers",
  builder: "Builders",
  admin: "Administrators",
};
export function describe(kind, item, graphPrefix) {
  const body = item.body || "";
  if (kind === "Studio" && body.startsWith(graphPrefix)) {
    let nodes = 0;
    try {
      nodes = JSON.parse(body.slice(graphPrefix.length)).nodes?.length || 0;
    } catch {}
    return {
      type: "Canvas",
      detail: "v" + item.revision,
      excerpt: nodes + " connected steps",
    };
  }
  if (kind === "Studio" && body.startsWith("virgo-flow:1\n")) {
    let steps = [];
    try {
      steps = JSON.parse(body.slice(13));
    } catch {}
    return {
      type: "Steps",
      detail: steps.length + (steps.length === 1 ? " step" : " steps"),
      excerpt: steps[0]?.prompt || "",
    };
  }
  if (kind === "Studio") {
    // Older step workflows separate prompts with a line of three dashes.
    const steps = body.split(/\r?\n---\r?\n/).filter((x) => x.trim());
    return {
      type: "Steps",
      detail: steps.length + (steps.length === 1 ? " step" : " steps"),
      excerpt: (steps[0] || "").replace(/\s+/g, " ").slice(0, 180),
    };
  }
  return {
    type: kind === "Bots" ? "Assistant" : "Document",
    detail: "",
    excerpt: body.replace(/\s+/g, " ").slice(0, 180),
  };
}

export function Library({
  kind,
  Icon,
  items,
  user,
  canWrite,
  graphPrefix,
  busy,
  indexStatus,
  semantic,
  onCreate,
  onCanvas,
  onAutomations,
  onRun,
  onCopy,
  onRemove,
  onIndex,
}) {
  const text = copy[kind];
  const [query, setQuery] = useState("");
  const [type, setType] = useState("All");
  const [preview, setPreview] = useState(null);
  const types =
    kind === "Studio" ? ["All", "Canvas", "Steps"] : ["All", "Mine", "Shared"];
  const owns = (x) => x.author === user.id;
  const shown = items.filter((x) => {
    const d = describe(kind, x, graphPrefix);
    const matches = (x.title + " " + d.excerpt)
      .toLowerCase()
      .includes(query.trim().toLowerCase());
    const typed =
      type === "All" ||
      (type === "Mine" && owns(x)) ||
      (type === "Shared" && !owns(x)) ||
      d.type === type;
    return matches && typed;
  });
  return (
    <section className="build" data-kind={kind}>
      <div className="page-head build-head">
        <div className="build-title">
          <span className="build-badge" aria-hidden="true">
            <Icon />
          </span>
          <div>
            <h1>{text.title}</h1>
            <p>{text.lead}</p>
          </div>
        </div>
        <div className="row build-actions">
          {onAutomations && (
            <button onClick={onAutomations}>
              <Clock /> Automations
            </button>
          )}
          {onCanvas && canWrite && (
            <button onClick={() => onCanvas(true)}>
              <Workflow /> Open canvas
            </button>
          )}
          {canWrite && (
            <button className="primary" onClick={onCreate}>
              <Plus /> {text.create}
            </button>
          )}
        </div>
        {items.length > 0 && (
          <div className="row build-tools">
            <label className="build-search">
              <Search />
              <input
                type="search"
                placeholder={"Search " + text.title.toLowerCase()}
                aria-label={"Search " + text.title.toLowerCase()}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </label>
            <div
              className="build-chips"
              role="group"
              aria-label="Filter by type"
            >
              {types.map((t) => (
                <button
                  key={t}
                  aria-pressed={type === t}
                  onClick={() => setType(t)}
                >
                  {t}
                </button>
              ))}
            </div>
            <small className="right">
              {shown.length} of {items.length}
            </small>
          </div>
        )}
      </div>

      <div className="build-grid">
        {canWrite && !items.length && (
          <button className="build-card build-new" onClick={onCreate}>
            <span className="build-new-icon">
              <Plus />
            </span>
            <strong>{text.create}</strong>
            <small>
              {kind === "Studio"
                ? "Start from blank steps, or use Open canvas for branches."
                : kind === "Bots"
                  ? "Write instructions and choose who can use it."
                  : "Paste text or attach a file to share."}
            </small>
          </button>
        )}
        {shown.map((x) => {
          const d = describe(kind, x, graphPrefix);
          const mine = canWrite && (owns(x) || user.role === "admin");
          return (
            <article className="build-card" key={x.id} data-type={d.type}>
              <div className="build-card-top">
                <span className="build-icon" aria-hidden="true">
                  {d.type === "Canvas" ? <Workflow /> : <Icon />}
                </span>
                <div className="build-card-title">
                  <strong title={x.title}>{x.title}</strong>
                  <small>
                    <span className="build-type">{d.type}</span>
                    {d.detail && " · " + d.detail}
                    {" · "}
                    {kind === "Studio"
                      ? "Private"
                      : AUDIENCE_LABEL[x.audience] || x.audience}
                  </small>
                </div>
              </div>
              <p className="build-excerpt">{d.excerpt || "No description."}</p>
              {indexStatus?.[x.id] && (
                <small className="build-note">{indexStatus[x.id]}</small>
              )}
              <div className="build-card-actions">
                {text.run && (
                  <button
                    className="primary"
                    disabled={busy}
                    onClick={() => onRun(x)}
                  >
                    {kind === "Bots" ? <MessageSquare /> : <Play />} {text.run}
                  </button>
                )}
                {kind === "Studio" && d.type === "Canvas" && (
                  <button onClick={() => onCanvas(x)}>
                    <Workflow /> Canvas
                  </button>
                )}
                {kind === "Studio" && d.type !== "Canvas" && canWrite && (
                  <button onClick={() => onCopy(x)}>
                    <Copy /> Edit a copy
                  </button>
                )}
                {kind !== "Studio" && (
                  <button onClick={() => setPreview(x)}>
                    <Eye /> View
                  </button>
                )}
                {kind === "Knowledge" && semantic && mine && (
                  <button
                    onClick={() => onIndex(x)}
                    title="Index for semantic search"
                  >
                    <Sparkles /> Index
                  </button>
                )}
                {mine && (
                  <button
                    className="build-remove"
                    aria-label={"Remove " + x.title}
                    onClick={() => onRemove(x)}
                  >
                    <Trash2 />
                  </button>
                )}
              </div>
            </article>
          );
        })}
      </div>
      {!shown.length && (items.length > 0 || !canWrite) && (
        <div className="build-empty">
          <p>
            {items.length
              ? "Nothing matches this search or filter."
              : text.empty}
          </p>
          {items.length > 0 && (
            <button
              onClick={() => {
                setQuery("");
                setType("All");
              }}
            >
              Clear filters
            </button>
          )}
        </div>
      )}
      {preview && (
        <Sheet title={preview.title} close={() => setPreview(null)}>
          <pre className="build-preview">{preview.body}</pre>
        </Sheet>
      )}
    </section>
  );
}

// Modal sheet used for previews and create forms.
export function Sheet({ title, close, children, wide }) {
  const ref = useRef(null);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
    return () => d?.open && d.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className={"build-sheet" + (wide ? " wide" : "")}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => e.target === e.currentTarget && close()}
    >
      <div className="build-sheet-head">
        <strong>{title}</strong>
        <button aria-label="Close" onClick={close}>
          <X />
        </button>
      </div>
      <div className="build-sheet-body">{children}</div>
    </dialog>
  );
}
