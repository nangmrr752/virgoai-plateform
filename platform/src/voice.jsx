import React, { useEffect, useRef, useState } from "react";
import { Mic, Volume2, Square, Loader } from "lucide-react";

export function Voice({ text, edit, fail, language }) {
  const job = useRef(null);
  const [state, set] = useState("idle");
  const speaking = text !== undefined;
  function cleanup() {
    const j = job.current;
    if (!j) return;
    job.current = null;
    clearTimeout(j.timer);
    j.abort.abort();
    j.stream?.getTracks().forEach((t) => t.stop());
    j.audio?.pause();
    if (j.url) URL.revokeObjectURL(j.url);
  }
  useEffect(() => cleanup, []);
  async function click() {
    if (state === "recording") {
      job.current.rec.stop();
      set("loading");
      return;
    }
    if (job.current) {
      cleanup();
      set("idle");
      return;
    }
    const j = { abort: new AbortController() };
    job.current = j;
    set("loading");
    try {
      let body = JSON.stringify({ text, language }),
        type = "application/json";
      if (!speaking) {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: true,
        });
        if (job.current !== j) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        j.stream = stream;
        j.rec = new MediaRecorder(stream);
        const parts = [];
        const recording = new Promise((resolve, reject) => {
          j.rec.ondataavailable = (e) => parts.push(e.data);
          j.rec.onerror = () => reject(Error("Recording failed"));
          j.rec.onstop = () => resolve(new Blob(parts));
        });
        j.rec.start();
        set("recording");
        j.timer = setTimeout(() => {
          if (j.rec.state === "recording") j.rec.stop();
        }, 30000);
        body = await recording;
        stream.getTracks().forEach((t) => t.stop());
        if (job.current !== j) return;
        set("loading");
        type = j.rec.mimeType.split(";")[0];
      }
      const r = await fetch(
        "/api/voice/" + (speaking ? "speech" : "transcribe"),
        {
          method: "POST",
          headers: {
            "Content-Type": type,
            ...(language !== "default" ? { "X-Virgo-Language": language } : {}),
          },
          body,
          signal: j.abort.signal,
        },
      );
      if (!r.ok) throw Error((await r.json()).error);
      if (speaking) {
        const blob = await r.blob();
        if (job.current !== j) return;
        j.url = URL.createObjectURL(blob);
        j.audio = new Audio(j.url);
        set("playing");
        await new Promise((resolve, reject) => {
          j.audio.onended = resolve;
          j.audio.onerror = () => reject(Error("Audio playback failed"));
          j.audio.play().catch(reject);
          j.abort.signal.onabort = resolve;
        });
      } else {
        const transcript = await r.json();
        if (job.current === j) edit((p) => (p + " " + transcript.text).trim());
      }
    } catch (e) {
      if (job.current === j) fail(e);
    } finally {
      if (job.current === j) {
        cleanup();
        set("idle");
      }
    }
  }
  const label =
    state === "idle"
      ? speaking
        ? "Read aloud"
        : "Dictate up to 30 seconds"
      : state === "recording"
        ? "Finish dictation"
        : "Stop";
  return (
    <button type="button" aria-label={label} title={label} onClick={click}>
      {state === "loading" ? (
        <Loader />
      ) : state !== "idle" ? (
        <Square />
      ) : speaking ? (
        <Volume2 />
      ) : (
        <Mic />
      )}{" "}
    </button>
  );
}
