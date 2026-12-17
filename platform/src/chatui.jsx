import React, { useState } from "react";
import {
  Plus,
  Search,
  Star,
  Pencil,
  MessageSquare,
  CircleCheck,
  CircleX,
  LoaderCircle,
} from "lucide-react";

// Persistent conversation list (Chat and Coder on wide screens).
export function ThreadList({
  threads,
  current,
  select,
  save,
  create,
  busy,
  label,
}) {
  const [filter, set] = useState("");
  const shown = threads.filter((t) =>
    t.title.toLowerCase().includes(filter.trim().toLowerCase()),
  );
  const groups = [
    ["Pinned", shown.filter((t) => t.favorite)],
    ["Recent", shown.filter((t) => !t.favorite)],
  ].filter(([, list]) => list.length);
  return (
    <nav className="threads" aria-label={label}>
      <button className="primary threads-new" disabled={busy} onClick={create}>
        <Plus />
        New {label === "Coder sessions" ? "session" : "chat"}
      </button>
      <label className="threads-search">
        <Search />
        <input
          type="search"
          placeholder="Search"
          aria-label={"Search " + label.toLowerCase()}
          value={filter}
          onChange={(e) => set(e.target.value)}
        />
      </label>
      <div className="threads-scroll">
        {!threads.length && (
          <p className="threads-empty">No conversations yet.</p>
        )}
        {!!threads.length && !shown.length && (
          <p className="threads-empty">No matches.</p>
        )}
        {groups.map(([name, list]) => (
          <div key={name} className="threads-group">
            <small>{name}</small>
            {list.map((t) => (
              <div
                className="thread-item"
                key={t.thread}
                aria-current={t.thread === current ? "true" : undefined}
              >
                <button
                  className="thread-open"
                  disabled={busy}
                  title={t.title}
                  onClick={() => select(t)}
                >
                  <MessageSquare />
                  <span>{t.title}</span>
                </button>
                <span className="thread-actions">
                  <button
                    aria-label={t.favorite ? "Unpin" : "Pin"}
                    aria-pressed={t.favorite}
                    onClick={() => save({ ...t, favorite: !t.favorite })}
                  >
                    <Star fill={t.favorite ? "currentColor" : "none"} />
                  </button>
                  <button
                    aria-label="Rename"
                    onClick={() => {
                      const title = prompt("Conversation title", t.title);
                      if (title?.trim()) save({ ...t, title });
                    }}
                  >
                    <Pencil />
                  </button>
                </span>
              </div>
            ))}
          </div>
        ))}
      </div>
    </nav>
  );
}

const ideas = {
  Chat: [
    "Summarize a document I attach",
    "Draft a clear email to my team",
    "Explain a concept in simple terms",
    "Plan the steps for a project",
  ],
  Security: [
    "Triage the most severe open incident",
    "Summarize today's incidents for my manager",
    "Which incidents look related?",
    "Write a detection rule for repeated SSH failures",
  ],
  Coder: [
    "Review this function for bugs",
    "Write unit tests for this code",
    "Explain this stack trace",
    "Refactor this for readability",
  ],
};
export function Suggestions({ page, use }) {
  const list = ideas[page];
  if (!list) return null;
  return (
    <div className="suggestions">
      {list.map((text) => (
        <button key={text} type="button" onClick={() => use(text)}>
          {text}
        </button>
      ))}
    </div>
  );
}

// Tool calls as a step list, live while running and as a record afterwards.
export function Steps({ items }) {
  if (!items?.length) return null;
  return (
    <ol className="steps">
      {items.map((s, i) => (
        <li key={i} data-state={s.state}>
          {s.state === "running" ? (
            <LoaderCircle className="spin" />
          ) : s.state === "failed" ? (
            <CircleX />
          ) : (
            <CircleCheck />
          )}
          <span>{s.label}</span>
        </li>
      ))}
    </ol>
  );
}

export function Typing({ label }) {
  return (
    <div className="typing" role="status" aria-label={label}>
      <i />
      <i />
      <i />
      <small>{label}</small>
    </div>
  );
}
