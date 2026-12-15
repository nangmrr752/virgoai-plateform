import React, { useRef, useState, useEffect } from "react";
import { AudioLines } from "lucide-react";

// One request at a time. Never record during synthesis or playback.
async function listen(stream, context, signal) {
  const recorder = new MediaRecorder(stream);
  const source = context.createMediaStreamSource(stream);
  const analyser = context.createAnalyser();
  source.connect(analyser);
  const samples = new Float32Array(analyser.fftSize);
  const parts = [];
  const type = recorder.mimeType.split(";")[0];
  let timer;
  function stop() {
    if (recorder.state === "recording") recorder.stop();
  }
  try {
    await new Promise((resolve, reject) => {
      recorder.ondataavailable = (e) => parts.push(e.data);
      recorder.onstop = resolve;
      recorder.onerror = () => reject(Error("Recording failed"));
      recorder.start();
      const start = performance.now();
      let last = 0;
      signal.addEventListener("abort", stop);
      timer = setInterval(() => {
        const now = performance.now();
        analyser.getFloatTimeDomainData(samples);
        if (
          Math.sqrt(samples.reduce((n, x) => n + x * x, 0) / samples.length) >
          0.025
        )
          last = now;
        if ((last && now - last > 1000) || now - start > 20000) stop();
        if (!last && now - start > 12000) reject(Error("No speech detected"));
      }, 100);
    });
    signal.throwIfAborted();
    return new Blob(parts, { type: type || recorder.mimeType.split(";")[0] });
  } finally {
    stop();
    clearInterval(timer);
    signal.removeEventListener("abort", stop);
    source.disconnect();
  }
}
async function play(blob, signal) {
  signal.throwIfAborted();
  const url = URL.createObjectURL(blob),
    audio = new Audio(url);
  let stop;
  try {
    await new Promise((resolve, reject) => {
      stop = () => {
        audio.pause();
        resolve();
      };
      signal.addEventListener("abort", stop);
      audio.onended = resolve;
      audio.onerror = () => reject(Error("Cannot play audio"));
      audio.play().catch(reject);
    });
  } finally {
    signal.removeEventListener("abort", stop);
    URL.revokeObjectURL(url);
  }
}
export function Conversation({ send, fail, disabled, setTalking, language }) {
  const job = useRef(null),
    latest = useRef(send);
  latest.current = send;
  const [status, set] = useState("");
  useEffect(() => () => job.current?.abort(), []);
  async function toggle() {
    if (job.current) {
      job.current.abort();
      return;
    }
    const ctrl = new AbortController(),
      signal = ctrl.signal;
    job.current = ctrl;
    setTalking(true);
    set("Connecting");
    let stream, context;
    try {
      context = new AudioContext();
      await context.resume();
      signal.throwIfAborted();
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true },
      });
      const tracks = stream.getAudioTracks();
      signal.addEventListener("abort", () => tracks.forEach((t) => t.stop()));
      while (!signal.aborted) {
        tracks.forEach((t) => (t.enabled = true));
        set("Listening");
        const recording = await listen(stream, context, signal);
        tracks.forEach((t) => (t.enabled = false));
        set("Transcribing");
        const r = await fetch("/api/voice/transcribe", {
          method: "POST",
          body: recording,
          headers:
            language === "default" ? {} : { "X-Virgo-Language": language },
          signal,
        });
        const data = await r.json();
        if (!r.ok) throw Error(data.error);
        signal.throwIfAborted();
        set("Thinking");
        let buffer = "",
          remaining = 4096,
          queue = Promise.resolve(),
          failure;
        function enqueue(text) {
          if (!text.trim()) return;
          queue = queue
            .then(async () => {
              if (failure || signal.aborted) return;
              set("Speaking");
              const speech = await fetch("/api/voice/speech", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ language, text }),
                signal,
              });
              if (!speech.ok) throw Error((await speech.json()).error);
              await play(await speech.blob(), signal);
            })
            .catch((e) => {
              failure = e;
            });
        }
        const answer = await latest.current(null, data.text, ctrl, (chunk) => {
          const piece = chunk.slice(0, remaining);
          remaining -= piece.length;
          buffer += piece;
          if (
            buffer.length >= 400 ||
            (buffer.length >= 50 && /[។៕.!?]\s*$/.test(buffer))
          ) {
            enqueue(buffer);
            buffer = "";
          }
        });
        if (!answer) {
          ctrl.abort();
          break;
        }
        enqueue(buffer);
        await queue;
        if (failure) throw failure;
      }
    } catch (e) {
      if (!signal.aborted) fail(e);
    } finally {
      stream?.getTracks().forEach((t) => t.stop());
      context?.close();
      job.current = null;
      setTalking(false);
      set("");
    }
  }
  return (
    <button
      type="button"
      disabled={disabled && !status}
      className="speak"
      aria-label={status ? status + " · Stop" : "Start voice chat"}
      onClick={toggle}
      title="Transcribe, send and read replies until stopped"
    >
      <AudioLines />
      {status ? status + " · Stop" : <span>Start voice chat</span>}
    </button>
  );
}
