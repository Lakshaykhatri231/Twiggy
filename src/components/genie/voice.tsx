"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Language } from "@/lib/language";

interface SpeechRec {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  start: () => void;
  stop: () => void;
}

/** The browser's own recogniser: only a hidden backup, because it doesn't know Twiggy's dishes. */
function startBackupRecognizer(lang: Language): { text: () => string; stop: () => void } {
  let heard = "";
  try {
    const w = window as unknown as { SpeechRecognition?: new () => SpeechRec; webkitSpeechRecognition?: new () => SpeechRec };
    const Rec = w.SpeechRecognition ?? w.webkitSpeechRecognition;
    if (Rec) {
      const rec = new Rec();
      rec.lang = lang === "en" ? "en-IN" : "hi-IN";
      rec.interimResults = true;
      rec.continuous = true;
      rec.onresult = (e) => {
        heard = Array.from(e.results, (r) => r[0].transcript).join(" ");
      };
      rec.onerror = () => {};
      rec.start();
      return { text: () => heard, stop: () => rec.stop() };
    }
  } catch {
    // no backup: the server transcript is enough
  }
  return { text: () => heard, stop: () => {} };
}

/** Any recording the browser made → 16 kHz mono WAV, which the transcriber accepts from every browser. */
async function toWav(blob: Blob): Promise<Blob> {
  const RATE = 16000;
  const ctx = new AudioContext();
  try {
    const src = await ctx.decodeAudioData(await blob.arrayBuffer());
    const off = new OfflineAudioContext(1, Math.max(1, Math.ceil(src.duration * RATE)), RATE);
    const node = off.createBufferSource();
    node.buffer = src;
    node.connect(off.destination);
    node.start();
    const pcm = (await off.startRendering()).getChannelData(0);
    const v = new DataView(new ArrayBuffer(44 + pcm.length * 2));
    const str = (at: number, s: string) => [...s].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)));
    str(0, "RIFF");
    v.setUint32(4, 36 + pcm.length * 2, true);
    str(8, "WAVEfmt ");
    v.setUint32(16, 16, true);
    v.setUint16(20, 1, true);
    v.setUint16(22, 1, true);
    v.setUint32(24, RATE, true);
    v.setUint32(28, RATE * 2, true);
    v.setUint16(32, 2, true);
    v.setUint16(34, 16, true);
    str(36, "data");
    v.setUint32(40, pcm.length * 2, true);
    pcm.forEach((x, i) => v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, x)) * 0x7fff, true));
    return new Blob([v.buffer], { type: "audio/wav" });
  } finally {
    void ctx.close();
  }
}

const SPEECH_LEVEL = 0.02;
const QUIET_MS = 1500;
const NO_SPEECH_MS = 8000;
const MAX_MS = 25000;

type MicState = "idle" | "listening" | "transcribing";

/** Mic button: records until you stop talking, then transcribes on the server with Twiggy's menu as vocabulary. */
export function VoiceInput({ lang, onStart, onListening, onFinal, disabled }: { lang: Language; /** the click itself */ onStart: () => void; /** the microphone is on */ onListening: () => void; onFinal: (t: string) => void; disabled?: boolean }) {
  const [state, setState] = useState<MicState>("idle");
  const [error, setError] = useState<string | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const cancelled = useRef(false);

  useEffect(() => {
    cancelled.current = false;
    return () => {
      cancelled.current = true;
      if (recorder.current?.state === "recording") recorder.current.stop();
    };
  }, []);

  async function start() {
    setError(null);
    onStart();
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch (e) {
      setError((e as Error).name === "NotAllowedError" ? "Microphone access is blocked. Allow it in the browser’s address bar." : "No microphone found.");
      return;
    }
    const mr = new MediaRecorder(stream);
    const chunks: Blob[] = [];
    const backup = startBackupRecognizer(lang);
    const ctx = new AudioContext();
    const meter = ctx.createAnalyser();
    ctx.createMediaStreamSource(stream).connect(meter);
    const samples = new Float32Array(meter.fftSize);
    const began = Date.now();
    let lastLoud = 0;
    const watch = setInterval(() => {
      meter.getFloatTimeDomainData(samples);
      const level = Math.sqrt(samples.reduce((s, x) => s + x * x, 0) / samples.length);
      const now = Date.now();
      if (level > SPEECH_LEVEL) lastLoud = now;
      const done = lastLoud ? now - lastLoud > QUIET_MS : now - began > NO_SPEECH_MS;
      if ((done || now - began > MAX_MS) && mr.state === "recording") mr.stop();
    }, 100);

    mr.ondataavailable = (e) => chunks.push(e.data);
    mr.onstop = async () => {
      clearInterval(watch);
      backup.stop();
      stream.getTracks().forEach((t) => t.stop());
      void ctx.close();
      if (cancelled.current) return;
      if (!lastLoud && !backup.text()) {
        setState("idle");
        setError("Didn’t hear anything. Try again.");
        return;
      }
      setState("transcribing");
      try {
        const fd = new FormData();
        const wav = await toWav(new Blob(chunks, { type: mr.mimeType })).catch(() => null);
        if (wav) fd.append("audio", wav, "speech.wav");
        fd.append("lang", lang);
        fd.append("heard", backup.text());
        const res = await fetch("/api/transcribe", { method: "POST", body: fd });
        const j = (await res.json().catch(() => ({}))) as { text?: string; error?: { message: string } };
        if (cancelled.current) return;
        if (j.text) onFinal(j.text);
        else setError(j.error?.message ?? "Didn’t catch that. Try again.");
      } catch {
        setError("Couldn’t reach Twiggy. Check your connection.");
      } finally {
        if (!cancelled.current) setState("idle");
      }
    };
    recorder.current = mr;
    mr.start();
    setState("listening");
    onListening();
  }

  const listening = state === "listening";
  const label = listening ? "Stop listening" : state === "transcribing" ? "Writing down what you said" : "Speak your order";
  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => (listening ? recorder.current?.stop() : void start())}
        disabled={disabled || state === "transcribing"}
        aria-pressed={listening}
        aria-label={label}
        title={label}
        className={`grid h-10 w-10 place-items-center rounded-full border transition-colors ${listening ? "border-mirch bg-mirch text-white" : "border-leaf-200 text-ink hover:bg-leaf-100"} disabled:opacity-50`}
      >
        <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
          <rect x="9" y="3" width="6" height="11" rx="3" />
          <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
        </svg>
      </button>
      {state !== "idle" && (
        <p role="status" className="absolute bottom-12 left-0 whitespace-nowrap rounded-lg bg-leaf-100 px-2 py-1 text-xs text-ink">
          {listening ? "Listening… pause when you’re done" : "Got it, one second…"}
        </p>
      )}
      {error && state === "idle" && (
        <p role="alert" className="absolute bottom-12 left-0 w-56 rounded-lg bg-mirch-50 px-2 py-1 text-xs text-mirch">
          {error}
        </p>
      )}
    </div>
  );
}

const PCM_RATE = 24000;

/** Last resort: the browser's voice, sentence by sentence, with pitch and pace that follow the punctuation. */
function speakWithBrowser(text: string, lang: Language, onDone: () => void) {
  const synth = window.speechSynthesis;
  if (!synth) return onDone();
  const tag = lang === "hi" || /[\u0900-\u097F]/.test(text) ? "hi-IN" : "en-IN";
  const voices = synth.getVoices().filter((v) => v.lang.replace("_", "-") === tag);
  const voice = voices.find((v) => /natural|neural|premium|enhanced|google/i.test(v.name)) ?? voices[0] ?? null;
  const parts = text.match(/[^.!?।]+[.!?।]*/g) ?? [text];
  parts.forEach((p, i) => {
    const u = new SpeechSynthesisUtterance(p.trim());
    u.voice = voice;
    u.lang = tag;
    const [pitch, rate] = /!/.test(p) ? [1.25, 1.08] : /\?/.test(p) ? [1.15, 0.98] : /\.\.\./.test(p) ? [0.95, 0.9] : [1.02, 1];
    u.pitch = pitch;
    u.rate = rate;
    if (i === parts.length - 1) u.onend = u.onerror = onDone;
    synth.speak(u);
  });
}

const SILENT_KEY = "genie-voice-silent";

export type SpeakerState = "idle" | "preparing" | "speaking";

/** Reads Genie's replies aloud with the expressive server voice, streamed. */
export function useSpeaker(lang: Language) {
  const [enabled, setEnabledState] = useState(false);
  const enabledRef = useRef(false); // a reply can finish after the box was changed
  const [state, setState] = useState<SpeakerState>("idle");
  const ctxRef = useRef<AudioContext | null>(null);
  const current = useRef<AbortController | null>(null);

  const stop = useCallback(() => {
    current.current?.abort();
    current.current = null;
    window.speechSynthesis?.cancel();
    setState("idle");
  }, []);

  useEffect(
    () => () => {
      current.current?.abort();
      window.speechSynthesis?.cancel();
      void ctxRef.current?.close();
      ctxRef.current = null;
    },
    [],
  );

  /** Browsers only allow sound after a click, so call this from one. */
  const unlock = useCallback(() => {
    ctxRef.current ??= new AudioContext();
    void ctxRef.current.resume();
  }, []);

  const change = useCallback((on: boolean) => {
    enabledRef.current = on;
    setEnabledState(on);
  }, []);

  /** The checkbox. Switching it off is remembered, so using the mic doesn't switch it on again. */
  const setEnabled = useCallback(
    (on: boolean) => {
      change(on);
      if (on) localStorage.removeItem(SILENT_KEY);
      else localStorage.setItem(SILENT_KEY, "1");
      if (on) unlock();
      else stop();
    },
    [change, stop, unlock],
  );

  /** Someone who speaks to Genie hears it answer, unless they switched that off. */
  const enableForMic = useCallback(() => {
    if (!localStorage.getItem(SILENT_KEY)) change(true);
  }, [change]);

  async function speak(text: string) {
    if (!enabledRef.current || !text.trim()) return;
    stop();
    const ctrl = new AbortController();
    current.current = ctrl;
    const mine = () => current.current === ctrl;
    const finish = () => {
      if (mine()) setState("idle");
    };
    setState("preparing");
    try {
      const res = await fetch("/api/speak", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: text.slice(0, 4000), lang }),
        signal: ctrl.signal,
      });
      if (!mine()) return;
      if (!res.ok || !res.body || !res.headers.get("content-type")?.startsWith("audio/")) {
        const j = (await res.json().catch(() => ({}))) as { say?: string };
        if (!mine()) return;
        setState("speaking");
        speakWithBrowser(j.say ?? text.replace(/[*_`#>]/g, ""), lang, finish);
        return;
      }
      const ctx = (ctxRef.current ??= new AudioContext());
      const reader = res.body.getReader();
      let left = new Uint8Array(0);
      let playAt = 0;
      let lastNode: AudioBufferSourceNode | null = null;
      for (;;) {
        const { done, value } = await reader.read();
        if (done || !mine()) break;
        const bytes = new Uint8Array(left.length + value.length);
        bytes.set(left);
        bytes.set(value, left.length);
        const n = bytes.length >> 1; // a 16-bit sample can be split across two chunks
        left = bytes.slice(n * 2);
        if (!n) continue;
        const buf = ctx.createBuffer(1, n, PCM_RATE);
        const out = buf.getChannelData(0);
        const view = new DataView(bytes.buffer);
        for (let i = 0; i < n; i++) out[i] = view.getInt16(i * 2, true) / 32768;
        const node = ctx.createBufferSource();
        node.buffer = buf;
        node.connect(ctx.destination);
        // start slightly late so a slow chunk doesn't leave a gap
        playAt = playAt > ctx.currentTime ? playAt : ctx.currentTime + 0.2;
        node.start(playAt);
        playAt += buf.duration;
        ctrl.signal.addEventListener("abort", () => node.stop(), { once: true });
        if (!lastNode) setState("speaking");
        lastNode = node;
      }
      if (!mine()) return;
      if (lastNode) setTimeout(finish, Math.max(0, playAt - ctx.currentTime) * 1000);
      else finish();
    } catch {
      finish();
    }
  }

  return { enabled, setEnabled, enableForMic, speak, stop, unlock, state };
}
