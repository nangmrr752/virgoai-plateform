import React, { useRef, useState, useEffect } from "react";
export function Playground({ draft, edit, active }) {
  const [source, code] = useState("function add(a,b){return a+b}"),
    [tests, checks] = useState('test("addition", add(2,3) === 5)'),
    [running, busy] = useState(false),
    [result, show] = useState("");
  const worker = useRef(null);
  function stop() {
    worker.current?.terminate();
    worker.current = null;
  }
  useEffect(() => stop, []);
  function run() {
    const w = new Worker(new URL("./runner.js", import.meta.url), {
      type: "module",
    });
    worker.current = w;
    busy(true);
    show("");
    const finish = (text) => {
      if (worker.current !== w) return;
      stop();
      busy(false);
      show(text);
    };
    w.onmessage = (e) => finish((e.data.error ? "Error · " : "") + e.data.text);
    w.onerror = (e) => finish(e.message || "Runner unavailable");
    setTimeout(() => finish("Execution timed out"), 8000);
    w.postMessage({ source, tests });
  }
  return (
    <details className="lab">
      <summary>JavaScript test runner</summary>
      <div className="stack">
        <small>
          Local synchronous JavaScript · No network, imports or file access
        </small>
        <label>
          Source
          <textarea
            disabled={running}
            rows="6"
            spellCheck={false}
            value={source}
            onChange={(e) => code(e.target.value)}
          />
        </label>
        <label>
          Tests
          <textarea
            disabled={running}
            rows="3"
            spellCheck={false}
            value={tests}
            onChange={(e) => checks(e.target.value)}
          />
        </label>
        <div className="row wrap">
          <button
            className="primary"
            onClick={() => {
              if (running) {
                stop();
                busy(false);
                show("Stopped");
              } else run();
            }}
          >
            {running ? "Stop run" : "Run tests"}
          </button>
          <button disabled={running || !draft} onClick={() => code(draft)}>
            Load draft
          </button>
          <button
            disabled={running || !!draft || !!active}
            onClick={() =>
              edit(
                (
                  "Review this JavaScript and test result:\n" +
                  source +
                  "\n" +
                  tests +
                  "\n" +
                  result
                ).slice(0, 32000),
              )
            }
          >
            Prepare review
          </button>
        </div>
        <pre role="status">{result}</pre>
      </div>
    </details>
  );
}
