import clean from "dompurify";
import React, { useState, useEffect } from "react";
import Markdown from "react-markdown";
import gfm from "remark-gfm";
import { Star, ArrowUp, ArrowDown, X } from "lucide-react";

export async function extract(file, limit) {
  if (!file) return "";
  if (file.size > 5000000) throw Error("Choose a file up to 5 MB");
  let text = "";
  if (/\.pdf$/i.test(file.name)) {
    const pdf = await import("pdfjs-dist");
    pdf.GlobalWorkerOptions.workerSrc = (
      await import("pdfjs-dist/build/pdf.worker.min.mjs?url")
    ).default;
    const task = pdf.getDocument({
      data: await file.arrayBuffer(),
      isEvalSupported: false,
    });
    try {
      const doc = await task.promise;
      if (doc.numPages > 100) throw Error("Choose up to 100 pages");
      for (let n = 1; n <= doc.numPages; n++) {
        const page = await doc.getPage(n);
        text +=
          (await page.getTextContent()).items.map((x) => x.str).join(" ") +
          "\n";
        if (text.length > limit) break;
      }
    } finally {
      await task.destroy();
    }
  } else if (/\.docx$/i.test(file.name)) {
    const mammoth = await import("mammoth/mammoth.browser.js");
    text = (
      await mammoth.default.extractRawText({
        arrayBuffer: await file.arrayBuffer(),
      })
    ).value;
  } else text = await file.text();
  if (!text.trim() || text.includes("\0"))
    throw Error("Choose a text-based PDF, DOCX or plain text file");
  if (text.length > limit)
    throw Error("Select a shorter document. Limit " + limit + " characters.");
  return text;
}

function Preview({ html }) {
  const [phone, toggle] = useState(false);
  const safe = clean.sanitize(html, {
    ALLOWED_TAGS: [
      "div",
      "p",
      "strong",
      "em",
      "section",
      "article",
      "h1",
      "h2",
      "h3",
      "h4",
      "ul",
      "li",
      "ol",
      "br",
      "header",
      "footer",
      "button",
      "span",
      "main",
      "nav",
      "aside",
      "table",
      "tr",
      "th",
      "td",
      "hr",
      "code",
      "pre",
    ],
    ALLOWED_ATTR: ["class", "style"],
  });
  return (
    <details>
      <summary>Static preview</summary>
      <button onClick={() => toggle(!phone)}>
        {phone ? "Full width" : "Phone width"}
      </button>
      <iframe
        title="Isolated static preview"
        sandbox=""
        className={phone ? "preview phone" : "preview"}
        srcDoc={
          '<meta http-equiv="Content-Security-Policy" content="default-src ' +
          "'none'" +
          "; style-src " +
          "'unsafe-inline'" +
          '">' +
          safe
        }
      />
    </details>
  );
}
export function Answer({ turn, fail, edit, preview }) {
  const html = preview && turn.answer.match(/`{3}html\s+([\s\S]*?)`{3}/i)?.[1];
  const [copied, set] = useState(false);
  return (
    <div className="markdown">
      <Markdown
        skipHtml
        remarkPlugins={[gfm]}
        components={{
          img: () => null,
          a: (props) => (
            <a href={props.href} target="_blank" rel="noreferrer">
              {props.children}
            </a>
          ),
        }}
      >
        {turn.answer}
      </Markdown>
      {html && <Preview html={html} />}
      {turn.sources?.map((s, i) => (
        <small key={i}>
          [{i + 1}] {s.title} · §{s.part}{" "}
        </small>
      ))}
      <div className="row wrap">
        <small>{turn.model}</small>
        <button
          type="button"
          onClick={() =>
            navigator.clipboard
              .writeText(turn.answer)
              .then(() => set(true))
              .catch(fail)
          }
        >
          {copied ? "Copied" : "Copy"}
        </button>
        <button type="button" onClick={() => edit(turn.prompt)}>
          Reuse prompt
        </button>
      </div>
    </div>
  );
}
export function LibraryEditor({ kind, fail }) {
  const blank = () => ({ prompt: "", when: "", otherwise: "" });
  const [steps, set] = useState([blank()]);
  const update = (i, key, value) =>
    set(steps.map((v, j) => (i === j ? { ...v, [key]: value } : v)));
  if (kind === "Studio")
    return (
      <div className="stack">
        {steps.map((s, i) => (
          <div
            key={i}
            className="node"
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              const v = e.dataTransfer.getData("application/virgo-step");
              if (!/^[0-4]$/.test(v) || !steps[+v]) return;
              const a = steps.slice();
              a.splice(i, 0, a.splice(+v, 1)[0]);
              set(a);
            }}
          >
            <div className="row">
              <strong
                className="grip"
                draggable
                onDragStart={(e) =>
                  e.dataTransfer.setData("application/virgo-step", String(i))
                }
              >
                ⠿ Step {i + 1}
              </strong>
              {[-1, 1].map((d) => (
                <button
                  type="button"
                  key={d}
                  disabled={steps[i + d] === undefined}
                  aria-label={d < 0 ? "Move earlier" : "Move later"}
                  onClick={() => {
                    const a = steps.slice();
                    a[i] = a[i + d];
                    a[i + d] = s;
                    set(a);
                  }}
                >
                  {d < 0 ? <ArrowUp /> : <ArrowDown />}
                </button>
              ))}
              <button
                type="button"
                disabled={steps.length === 1}
                aria-label="Remove step"
                onClick={() => set(steps.filter((_, n) => n !== i))}
              >
                <X />
              </button>
            </div>
            <label>
              {i ? "If previous output contains" : "If input contains"}
              <input
                maxLength={120}
                placeholder="Optional · leave blank to always run"
                value={s.when}
                onChange={(e) => update(i, "when", e.target.value)}
              />
            </label>
            <strong>{s.when.trim() ? "Then" : "Instruction"}</strong>
            <textarea
              required
              value={s.prompt}
              placeholder={
                i
                  ? "Transform the previous output…"
                  : "Describe the first task…"
              }
              onChange={(e) => update(i, "prompt", e.target.value)}
            />
            {s.when.trim() && (
              <label>
                Otherwise
                <textarea
                  required
                  value={s.otherwise}
                  onChange={(e) => update(i, "otherwise", e.target.value)}
                />
              </label>
            )}
          </div>
        ))}
        <input
          type="hidden"
          name="body"
          value={"virgo-flow:1\n" + JSON.stringify(steps)}
        />
        <button
          type="button"
          disabled={steps.length >= 5}
          onClick={() => set([...steps, blank()])}
        >
          Add step
        </button>
      </div>
    );
  return (
    <>
      <label>
        Visible to the author and
        <select name="audience">
          {["all", "member", "analyst", "developer", "builder", "admin"].map(
            (r) => (
              <option value={r} key={r}>
                {r === "all" ? "Everyone" : r + " accounts"}
              </option>
            ),
          )}
        </select>
      </label>
      {kind === "Knowledge" && (
        <label>
          Extract text locally
          <input
            type="file"
            onChange={async (e) => {
              const f = e.target.form;
              try {
                const file = e.target.files[0];
                if (!file) return;
                f.elements.body.value = await extract(file, 50000);
                f.elements.title.value ||= file.name;
              } catch (err) {
                fail(err);
              }
            }}
          />
        </label>
      )}
      <textarea
        name="body"
        required
        rows="5"
        maxLength={50000}
        placeholder={
          kind === "Knowledge"
            ? "Review document text"
            : "Assistant instructions"
        }
      />
    </>
  );
}
export function Archive({ threads, select, save }) {
  const [filter, set] = useState("");
  return (
    <>
      <input
        type="search"
        placeholder="Search recent titles"
        value={filter}
        onChange={(e) => set(e.target.value)}
      />
      {threads
        .filter((t) => t.title.toLowerCase().includes(filter.toLowerCase()))
        .map((t) => (
          <div className="row" key={t.thread}>
            <button
              aria-label="Favorite"
              aria-pressed={t.favorite}
              onClick={() => save({ ...t, favorite: !t.favorite })}
            >
              <Star fill={t.favorite ? "currentColor" : "none"} />
            </button>
            <button className="flex" onClick={() => select(t)}>
              {t.title}
            </button>
            <button
              onClick={() => {
                const title = prompt("Conversation title", t.title);
                if (title?.trim()) save({ ...t, title });
              }}
            >
              Rename
            </button>
          </div>
        ))}
    </>
  );
}

export function Activity({ api, fail }) {
  const [days, set] = useState(7),
    [rows, load] = useState([]),
    [mod, filter] = useState("");
  useEffect(() => {
    let live = true;
    api("activity?days=" + days)
      .then((x) => live && load(x))
      .catch(fail);
    return () => {
      live = false;
    };
  }, [days]);
  const view = rows.filter((x) => !mod || x.module === mod);
  const total = view.reduce((n, x) => n + x.total, 0);
  const peak = Math.max(1, ...view.map((x) => x.total));
  const csv = [
    "Date UTC,Module,Events,Failures,Mean ms",
    ...view.map((x) =>
      [x.day, x.module, x.total, x.failures, x.latency].join(","),
    ),
  ].join("\n");
  return (
    <div className="card stack activity">
      <div className="row wrap">
        <h2>Activity report</h2>
        <a
          className="right"
          href={"data:text/csv;charset=utf-8," + encodeURIComponent(csv)}
          download="virgo-activity.csv"
        >
          Export CSV
        </a>
      </div>
      <div className="row">
        <select
          aria-label="Reporting period"
          onChange={(e) => set(e.target.value)}
        >
          {[7, 30, 90].map((n) => (
            <option key={n} value={n}>
              {n} days
            </option>
          ))}
        </select>
        <select
          aria-label="Filter module"
          value={mod}
          onChange={(e) => filter(e.target.value)}
        >
          <option value="">All modules</option>
          {[...new Set([...rows.map((x) => x.module), mod])]
            .filter(Boolean)
            .map((m) => (
              <option key={m}>{m}</option>
            ))}
        </select>
      </div>
      <strong>
        {total} events · {view.reduce((n, x) => n + x.failures, 0)} failures
      </strong>
      <div className="report">
        {view.map((x) => (
          <div key={x.day + x.module}>
            <small>
              {x.day} UTC · {x.module} · {x.total} events · {x.failures} failed
            </small>
            <progress value={x.total} max={peak} />
          </div>
        ))}
      </div>
    </div>
  );
}
