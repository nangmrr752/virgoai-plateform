import Flow from "./flow";
import clean from "dompurify";
import React, { useState } from "react";
import Markdown from "react-markdown";
import gfm from "remark-gfm";
import { Paperclip, Star } from "lucide-react";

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
const AUDIENCES = [
  ["all", "Everyone in the workspace"],
  ["member", "Members"],
  ["analyst", "Analysts"],
  ["developer", "Developers"],
  ["builder", "Builders"],
  ["admin", "Administrators"],
];
export function LibraryEditor({ kind, fail, initial }) {
  const [file, setFile] = useState("");
  const [reading, setReading] = useState(false);
  if (kind === "Studio") return <Flow initial={initial} />;
  const doc = kind === "Knowledge";
  return (
    <>
      <label>
        Who can see it
        <select name="audience">
          {AUDIENCES.map(([value, label]) => (
            <option value={value} key={value}>
              {label}
            </option>
          ))}
        </select>
        <small className="field-hint">
          You can always see what you publish.
        </small>
      </label>
      {doc && (
        <div className="lib-file">
          <label className="lib-file-button">
            <Paperclip /> {file ? "Replace file" : "Attach a file"}
            <input
              type="file"
              accept=".pdf,.txt,.md,.csv,.json,.log,.html,.xml,.yaml,.yml"
              onChange={async (e) => {
                const f = e.target.form;
                const picked = e.target.files[0];
                if (!picked) return;
                setReading(true);
                try {
                  f.elements.body.value = await extract(picked, 50000);
                  f.elements.title.value ||= picked.name
                    .replace(/\.[^.]+$/, "")
                    .slice(0, 120);
                  setFile(picked.name);
                } catch (err) {
                  fail(err);
                } finally {
                  setReading(false);
                  e.target.value = "";
                }
              }}
            />
          </label>
          <small className="field-hint">
            {reading
              ? "Reading file…"
              : file
                ? file + " · text added below, edit before publishing"
                : "PDF or text, up to 5 MB. Read in your browser; nothing is uploaded until you publish."}
          </small>
        </div>
      )}
      <label>
        {doc ? "Document text" : "Instructions"}
        <textarea
          name="body"
          required
          rows={doc ? 8 : 6}
          maxLength={50000}
          placeholder={
            doc
              ? "Paste the text, or attach a file above"
              : "What should this bot do? e.g. Answer HR policy questions in plain language and cite the policy section."
          }
        />
      </label>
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
              <span>{t.title}</span>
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
