import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ReactFlow,
  Background,
  Controls,
  Handle,
  Position,
  MarkerType,
  useNodesState,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import {
  Play,
  Sparkles,
  GitBranch,
  BookOpen,
  Globe,
  Braces,
  X,
  Plus,
  Trash2,
  Workflow,
} from "lucide-react";
import "./graph.css";
export const graphPrefix = "virgo-flow:2\n";
const types = {
  start: ["Input", Play],
  model: ["Model", Sparkles],
  if: ["Condition", GitBranch],
  knowledge: ["Knowledge", BookOpen],
  http: ["HTTP GET", Globe],
  parallel: ["Parallel", GitBranch],
  variable: ["Variable", Braces],
};
const node = (id, kind, x, y, text = "", next = "", no = "") => ({
  id,
  kind,
  x,
  y,
  text,
  next,
  no,
  repeat: 1,
  name: "value",
});
const templates = {
  "Branch review": [
    node("input", "start", 0, 108, "", "gate"),
    node("gate", "if", 240, 108, "blocked", "risk", "release"),
    node("risk", "model", 500, 0, "Identify risks in {{input}}", "report"),
    node(
      "release",
      "model",
      500,
      216,
      "Draft release notes for {{input}}",
      "report",
    ),
    node("report", "model", 760, 108, "Summarize {{last}}"),
  ],
  "Knowledge Q&A": [
    node("input", "start", 0, 0, "", "search"),
    node("search", "knowledge", 240, 0, "{{input}}", "answer"),
    node("answer", "model", 480, 0, "Answer using these references: {{last}}"),
  ],
  "Refine twice": [
    node("input", "start", 0, 0, "", "draft"),
    {
      ...node("draft", "model", 240, 0, "Pass {{iteration}}: improve {{last}}"),
      repeat: 2,
    },
  ],
  Blank: [node("input", "start", 0, 0)],
};
function Card({ data }) {
  const [label, Icon] = types[data.kind];
  return (
    <div className={"vg-card vg-" + data.kind}>
      {data.kind !== "start" && (
        <Handle type="target" position={Position.Left} />
      )}
      <strong>
        <Icon />
        {label}
      </strong>
      <small>{data.id}</small>
      <div>
        {data.kind === "start" ? "User message" : data.text || "Configure node"}
      </div>
      {data.kind === "if" ? (
        <>
          <span>Yes / No</span>
          <Handle
            id="no"
            type="source"
            position={Position.Right}
            style={{ top: "78%", background: "#df873c" }}
          />
        </>
      ) : (
        data.kind === "model" && (
          <span>
            {data.repeat > 1 ? "× " + data.repeat + " · " : ""}
            {data.next ? "Continue" : "Output"}
          </span>
        )
      )}
      <Handle
        id="next"
        type="source"
        position={Position.Right}
        style={{ top: data.kind === "if" ? "38%" : "50%" }}
      />
    </div>
  );
}
const nodeTypes = { card: Card };
const layout = (items) =>
  items.map((data) => ({
    id: data.id,
    type: "card",
    position: { x: data.x, y: data.y },
    data,
  }));
export function Graph({ item, api, close, saved }) {
  const dialog = useRef(),
    [flow, init] = useState(null);
  // The editor opens inside an animated dialog, so the first fit runs at the
  // wrong size. Fit again once the dialog has settled, and on resize.
  useEffect(() => {
    if (!flow) return;
    const box = document.querySelector(".vg-map");
    const fit = () => flow.fitView({ padding: 0.2, maxZoom: 1.2 });
    const timer = setTimeout(fit, 320);
    const watch = box && new ResizeObserver(() => fit());
    watch?.observe(box);
    return () => {
      clearTimeout(timer);
      watch?.disconnect();
    };
  }, [flow]);
  const [nodes, setNodes, onNodesChange] = useNodesState(
    layout(
      item
        ? JSON.parse(item.body.slice(graphPrefix.length)).nodes
        : templates["Branch review"],
    ),
  );
  const [current, pick] = useState(item ? nodes[0].id : "gate"),
    [title, rename] = useState(item?.title || "Branch review"),
    [sources, setSources] = useState([]),
    [history, versions] = useState([]),
    [error, fail] = useState(""),
    [busy, saving] = useState(false);
  useEffect(() => {
    dialog.current.showModal();
    api("studio/sources")
      .then(setSources)
      .catch((e) => fail(e.message));
    if (item)
      api("studio/" + item.id + "/history")
        .then(versions)
        .catch((e) => fail(e.message));
  }, []);
  const selected = nodes.find((n) => n.id === current)?.data;
  useEffect(() => {
    if (!flow || window.innerWidth > 760) return;
    const timer = setTimeout(() => {
      const position = flow.getNode(current)?.position;
      if (position)
        flow.setCenter(position.x + 94, position.y + 66, {
          zoom: 1,
          duration: 160,
        });
    }, 110);
    return () => clearTimeout(timer);
  }, [flow, current]);
  function change(id, patch) {
    setNodes((ns) =>
      ns.map((n) =>
        n.id === id ? { ...n, data: { ...n.data, ...patch } } : n,
      ),
    );
  }
  function replace(list, name) {
    if (!confirm("Replace the current canvas? Unsaved edits will be lost."))
      return;
    setNodes(layout(list));
    rename(name);
    pick(list[0].id);
    fail("");
    setTimeout(() => flow?.fitView(), 80);
  }
  function add(kind) {
    const id = "n" + crypto.randomUUID().slice(0, 7);
    const anchor = nodes.find((n) => n.id === current);
    let x = anchor.position.x + 248,
      y = anchor.position.y;
    while (
      nodes.some(
        (n) =>
          Math.abs(n.position.x - x) < 200 && Math.abs(n.position.y - y) < 150,
      )
    )
      y += 170;
    if (!selected.next) change(current, { next: id });
    else if (selected.kind === "if" && !selected.no)
      change(current, { no: id });
    setNodes((ns) => [
      ...ns,
      ...layout([node(id, kind, x, y, kind === "model" ? "{{last}}" : "")]),
    ]);
    pick(id);
    flow?.setCenter(x + 95, y + 64, { zoom: 0.92, duration: 250 });
  }
  function remove() {
    setNodes((ns) =>
      ns
        .filter((n) => n.id !== current)
        .map((n) => ({
          ...n,
          data: {
            ...n.data,
            next: n.data.next === current ? "" : n.data.next,
            no: n.data.no === current ? "" : n.data.no,
          },
        })),
    );
    pick(nodes.find((n) => n.data.kind === "start").id);
  }
  const edges = nodes.flatMap(({ data: n }) =>
    (n.kind === "if" ? ["next", "no"] : ["next"])
      .filter((p) => n[p])
      .map((p) => ({
        id: n.id + "-" + p,
        source: n.id,
        sourceHandle: p,
        target: n[p],
        label: n.kind === "if" ? (p === "no" ? "No" : "Yes") : "",
        style: { stroke: p === "no" ? "#d88c46" : "#517bea", strokeWidth: 2 },
        markerEnd: { type: MarkerType.ArrowClosed, color: "#517bea" },
      })),
  );
  function destination(port, label) {
    return (
      <label>
        {label}
        <select
          value={selected[port] || ""}
          onChange={(e) => change(current, { [port]: e.target.value })}
        >
          <option value="">
            {selected.kind === "model" ? "Return output" : "Connect a node"}
          </option>
          {nodes
            .filter((n) => n.id !== current && n.data.kind !== "start")
            .map((n) => (
              <option key={n.id} value={n.id}>
                {types[n.data.kind][0]} · {n.id}
              </option>
            ))}
        </select>
      </label>
    );
  }
  async function save() {
    saving(true);
    fail("");
    try {
      const body =
        graphPrefix +
        JSON.stringify({
          nodes: nodes.map((n) => ({ ...n.data, ...n.position })),
        });
      await api(item ? "studio/" + item.id + "/save" : "library", {
        kind: "Studio",
        title,
        body,
        revision: item?.revision,
      });
      saved();
    } catch (e) {
      fail(e.message);
    } finally {
      saving(false);
    }
  }
  return createPortal(
    <dialog ref={dialog} className="vg" onCancel={close}>
      <div className="vg-head">
        <Workflow />
        <input
          aria-label="Workflow title"
          value={title}
          onChange={(e) => rename(e.target.value)}
          maxLength={120}
        />
        <button
          className="primary"
          disabled={busy || !title.trim()}
          onClick={save}
        >
          Save
        </button>
        <button aria-label="Close canvas" onClick={close}>
          <X />
        </button>
      </div>
      <div className="vg-bar">
        <select
          aria-label="Templates"
          value=""
          onChange={(e) => replace(templates[e.target.value], e.target.value)}
        >
          <option value="" disabled>
            Templates
          </option>
          {Object.keys(templates).map((k) => (
            <option key={k}>{k}</option>
          ))}
        </select>
        {item && (
          <select
            aria-label="Version history"
            value=""
            onChange={(e) => {
              const v = history[e.target.value];
              replace(
                JSON.parse(v.body.slice(graphPrefix.length)).nodes,
                v.title,
              );
            }}
          >
            <option value="" disabled>
              Version {item.revision}
            </option>
            {history.map((v, i) => (
              <option key={i} value={i}>
                Restore v{v.revision} · {v.title}
              </option>
            ))}
          </select>
        )}
        <select
          className="vg-add"
          value=""
          aria-label="Add node"
          disabled={nodes.length >= 16}
          onChange={(e) => add(e.target.value)}
        >
          <option value="" disabled>
            + Add node
          </option>
          {Object.entries(types)
            .slice(1)
            .map(([kind, [label]]) => (
              <option key={kind} value={kind}>
                {label}
              </option>
            ))}
        </select>
        {Object.entries(types)
          .slice(1)
          .map(([kind, [label, Icon]]) => (
            <button
              key={kind}
              disabled={nodes.length >= 16}
              onClick={() => add(kind)}
            >
              <Icon />
              {label}
            </button>
          ))}
      </div>
      {error && <div role="alert">{error}</div>}
      <div className="vg-body">
        <div className="vg-map">
          <ReactFlow
            nodes={nodes.map((n) => ({ ...n, selected: n.id === current }))}
            edges={edges}
            nodeTypes={nodeTypes}
            onInit={init}
            onNodesChange={onNodesChange}
            onNodeClick={(_, n) => pick(n.id)}
            onConnect={({ source, target, sourceHandle }) => {
              if (source !== target) change(source, { [sourceHandle]: target });
            }}
            deleteKeyCode={null}
            fitView
            minZoom={0.2}
            maxZoom={2}
          >
            <Background gap={18} />
            <Controls showInteractive={false} />
          </ReactFlow>
        </div>
        <div className="vg-config" key={current}>
          <div className="row">
            <strong>
              {types[selected.kind][0]} · {selected.id}
            </strong>
            {selected.kind !== "start" && (
              <button
                className="right"
                aria-label="Delete node"
                onClick={remove}
              >
                <Trash2 />
              </button>
            )}
          </div>
          <select
            aria-label="Select node"
            value={current}
            onChange={(e) => pick(e.target.value)}
          >
            {nodes.map((n) => (
              <option key={n.id} value={n.id}>
                {types[n.data.kind][0]} · {n.id}
              </option>
            ))}
          </select>
          {selected.kind === "variable" && (
            <label>
              Variable name
              <input
                value={selected.name}
                onChange={(e) => change(current, { name: e.target.value })}
              />
            </label>
          )}
          {selected.kind === "parallel" ? (
            <fieldset>
              <legend>Parallel reads · select 2–4</legend>
              {sources.length < 2 && (
                <small>
                  Ask your administrator to configure at least two HTTP sources.
                </small>
              )}
              {sources.map((name) => {
                const chosen = selected.text.split(",").filter(Boolean);
                return (
                  <label key={name}>
                    <input
                      type="checkbox"
                      checked={chosen.includes(name)}
                      onChange={(e) =>
                        change(current, {
                          text: (e.target.checked
                            ? [...chosen, name]
                            : chosen.filter((x) => x !== name)
                          ).join(","),
                        })
                      }
                    />
                    {name}
                  </label>
                );
              })}
            </fieldset>
          ) : selected.kind === "http" ? (
            <label>
              Approved source
              <select
                value={selected.text}
                onChange={(e) => change(current, { text: e.target.value })}
              >
                <option value="">Choose a source</option>
                {sources.map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
              {!sources.length && (
                <small>No sources configured by the administrator.</small>
              )}
            </label>
          ) : (
            selected.kind !== "start" && (
              <label>
                {
                  {
                    if: "Last value contains",
                    model: "Instruction",
                    knowledge: "Search query",
                    variable: "Value",
                  }[selected.kind]
                }
                <textarea
                  maxLength={4000}
                  value={selected.text}
                  onChange={(e) => change(current, { text: e.target.value })}
                />
              </label>
            )
          )}
          {selected.kind === "model" && (
            <label>
              Repeat
              <select
                value={selected.repeat}
                onChange={(e) => change(current, { repeat: +e.target.value })}
              >
                {[1, 2, 3].map((n) => (
                  <option key={n}>{n}</option>
                ))}
              </select>
            </label>
          )}
          {destination("next", selected.kind === "if" ? "Yes" : "Next")}
          {selected.kind === "if" && destination("no", "No")}
          <small>
            Drag nodes to arrange them. Connect ports or choose a destination
            here. End each path with a model.
          </small>
          <small>
            Use {"{{input}}"} for the message, {"{{last}}"} for the latest
            result and {"{{iteration}}"} for the repeat number. Reference
            variables by name, like {"{{value}}"}.
          </small>
        </div>
      </div>
    </dialog>,
    document.body,
  );
}
