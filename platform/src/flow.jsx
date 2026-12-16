import React, { useState, useRef, useEffect } from "react";
import {
  Plus,
  Minus,
  ArrowLeft,
  ArrowRight,
  Trash2,
  Copy,
  GitBranch,
  Sparkles,
  MoveRight,
  Play,
  Flag,
} from "lucide-react";
import "./flow.css";

const blank = () => ({ when: "", prompt: "", otherwise: "" });
export default function Flow({ initial }) {
  const [steps, set] = useState(() => initial || [blank()]);
  const [index, select] = useState(0),
    [zoom, scale] = useState(1);
  const view = useRef(),
    drag = useRef();
  const step = steps[index];
  const update = (field, value) =>
    set(steps.map((s, i) => (i === index ? { ...s, [field]: value } : s)));
  const move = (from, to) => {
    if (from < 0 || to < 0 || to >= steps.length || from >= steps.length)
      return;
    const next = [...steps];
    next.splice(to, 0, next.splice(from, 1)[0]);
    set(next);
    select(to);
  };
  function insert(item) {
    const next = [...steps];
    next.splice(index + 1, 0, item);
    set(next);
    select(index + 1);
  }
  useEffect(() => {
    const el = view.current;
    el.scrollLeft = (192 + index * 226) * zoom - el.clientWidth / 2;
  }, [index, zoom]);
  function action(label, icon, click, disabled = false) {
    return (
      <button
        type="button"
        aria-label={label}
        title={label}
        disabled={disabled}
        onClick={click}
      >
        {icon}
      </button>
    );
  }
  const width = steps.length * 226 + 168;
  return (
    <div className="flow">
      <input
        type="hidden"
        name="body"
        value={"virgo-flow:1\n" + JSON.stringify(steps)}
      />
      <div className="row wrap">
        <strong>Workflow</strong>
        <small>{steps.length} / 5</small>
        <button
          type="button"
          className="right"
          onClick={() => insert(blank())}
          disabled={steps.length >= 5}
        >
          <Plus />
          Add step
        </button>
      </div>
      <div
        className="board"
        ref={view}
        aria-label="Workflow canvas"
        tabIndex={0}
        onPointerDown={(e) => {
          if (e.pointerType === "mouse" && !e.target.closest("button")) {
            drag.current = [e.clientX, e.currentTarget.scrollLeft];
            e.currentTarget.setPointerCapture(e.pointerId);
          }
        }}
        onPointerMove={(e) => {
          if (drag.current)
            e.currentTarget.scrollLeft =
              drag.current[1] + drag.current[0] - e.clientX;
        }}
        onLostPointerCapture={() => (drag.current = null)}
      >
        <div className="graph" style={{ width, zoom }}>
          <div className="terminal">
            <Play />
            Input
          </div>
          {steps.map((s, i) => (
            <React.Fragment key={i}>
              <MoveRight className="wire" />
              <button
                type="button"
                draggable
                aria-pressed={index === i}
                className="block"
                onClick={() => select(i)}
                onDragStart={(e) =>
                  e.dataTransfer.setData("application/virgo-step", String(i))
                }
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  const v = e.dataTransfer.getData("application/virgo-step");
                  if (/^[0-4]$/.test(v)) move(+v, i);
                }}
              >
                <b>
                  {s.when.trim() ? <GitBranch /> : <Sparkles />} {i + 1} ·{" "}
                  {s.when.trim() ? "Condition" : "Model"}
                </b>
                {s.when.trim() ? (
                  <>
                    <small>Contains “{s.when}”</small>
                    <span>↳ Yes · {s.prompt || "Add prompt"}</span>
                    <span>↳ No · {s.otherwise || "Add prompt"}</span>
                  </>
                ) : (
                  <span>{s.prompt || "Add instruction"}</span>
                )}
              </button>
            </React.Fragment>
          ))}
          <MoveRight className="wire" />
          <div className="terminal">
            <Flag />
            Output
          </div>
        </div>
      </div>
      <div className="row wrap">
        {action("Zoom out", <Minus />, () => scale(zoom - 0.25), zoom <= 0.5)}
        <button type="button" onClick={() => scale(1)} title="Reset zoom">
          {zoom * 100}%
        </button>
        {action("Zoom in", <Plus />, () => scale(zoom + 0.25), zoom >= 1.5)}
        <small className="right">
          Step {index + 1} of {steps.length}
        </small>
      </div>
      <div className="row wrap">
        <strong>Step {index + 1}</strong>
        {action(
          "Move earlier",
          <ArrowLeft />,
          () => move(index, index - 1),
          !index,
        )}
        {action(
          "Move later",
          <ArrowRight />,
          () => move(index, index + 1),
          index === steps.length - 1,
        )}
        {action(
          "Duplicate step",
          <Copy />,
          () => insert({ ...step }),
          steps.length >= 5,
        )}
        {action(
          "Remove step",
          <Trash2 />,
          () => {
            set(steps.filter((_, i) => i !== index));
            select(Math.max(0, index - 1));
          },
          steps.length === 1,
        )}
      </div>
      <label>
        {index ? "If previous output contains" : "If input contains"}
        <input
          maxLength={120}
          value={step.when}
          placeholder="Optional · leave blank to always run"
          onChange={(e) => update("when", e.target.value)}
        />
      </label>
      <label>
        {step.when.trim() ? "Yes · instruction" : "Instruction"}
        <textarea
          required
          placeholder="Describe the task…"
          value={step.prompt}
          onChange={(e) => update("prompt", e.target.value)}
        />
      </label>
      {step.when.trim() && (
        <label>
          No · alternative instruction
          <textarea
            required
            value={step.otherwise}
            onChange={(e) => update("otherwise", e.target.value)}
          />
        </label>
      )}
      {steps.map((s, i) =>
        i !== index &&
        (!s.prompt.trim() || (s.when.trim() && !s.otherwise.trim())) ? (
          <button key={i} type="button" onClick={() => select(i)}>
            Complete step {i + 1}
          </button>
        ) : null,
      )}
    </div>
  );
}
