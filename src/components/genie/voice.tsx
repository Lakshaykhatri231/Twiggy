"use client";

import { useEffect, useRef, useState } from "react";

type Lang = "en-IN" | "hi-IN";

interface SpeechRec {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

function getRecognizer(): (new () => SpeechRec) | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: new () => SpeechRec; webkitSpeechRecognition?: new () => SpeechRec };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

/** Mic button: Web Speech API when available, otherwise records audio and transcribes it on the server (Gemini). */
export function VoiceInput({ lang, onInterim, onFinal, disabled }: { lang: Lang; onInterim: (t: string) => void; onFinal: (t: string) => void; disabled?: boolean }) {
  const [listening, setListening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const recRef = useRef<SpeechRec | null>(null);
  const mediaRef = useRef<MediaRecorder | null>(null);

  async function start() {
    setError(null);
    const Rec = getRecognizer();
    if (Rec) {
      const rec = new Rec();
      rec.lang = lang;
      rec.interimResults = true;
      rec.continuous = false;
      let finalText = "";
      rec.onresult = (e) => {
        let interim = "";
        for (let i = 0; i < e.results.length; i++) {
          const r = e.results[i];
          if (r.isFinal) finalText += r[0].transcript;
          else interim += r[0].transcript;
        }
        onInterim((finalText + interim).trim());
      };
      rec.onerror = (e) => setError(e.error === "not-allowed" ? "Microphone access is blocked." : "Didn’t catch that. Try again.");
      rec.onend = () => {
        setListening(false);
        if (finalText.trim()) onFinal(finalText.trim());
      };
      recRef.current = rec;
      rec.start();
      setListening(true);
      return;
    }
    // Fallback: record and transcribe server-side
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mr = new MediaRecorder(stream);
      const chunks: Blob[] = [];
      mr.ondataavailable = (e) => chunks.push(e.data);
      mr.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        setListening(false);
        const blob = new Blob(chunks, { type: mr.mimeType || "audio/webm" });
        const fd = new FormData();
        fd.append("audio", blob, "speech.webm");
        fd.append("lang", lang);
        onInterim("Transcribing…");
        const res = await fetch("/api/transcribe", { method: "POST", body: fd });
        const j = (await res.json().catch(() => ({}))) as { text?: string; error?: { message: string } };
        if (j.text) onFinal(j.text);
        else {
          onInterim("");
          setError(j.error?.message ?? "Couldn’t transcribe that.");
        }
      };
      mediaRef.current = mr;
      mr.start();
      setListening(true);
      setTimeout(() => mr.state === "recording" && mr.stop(), 12000);
    } catch {
      setError("Microphone isn’t available in this browser.");
    }
  }

  function stop() {
    recRef.current?.stop();
    if (mediaRef.current?.state === "recording") mediaRef.current.stop();
  }

  return (
    <div className="relative">
      <button
        type="button"
        onClick={listening ? stop : start}
        disabled={disabled}
        aria-pressed={listening}
        aria-label={listening ? "Stop listening" : "Speak your order"}
        title={listening ? "Stop" : "Speak your order"}
        className={`grid h-10 w-10 place-items-center rounded-full border transition-colors ${listening ? "border-mirch bg-mirch text-white" : "border-leaf-200 text-ink hover:bg-leaf-100"} disabled:opacity-50`}
      >
        <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
          <rect x="9" y="3" width="6" height="11" rx="3" />
          <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
        </svg>
      </button>
      {error && <p className="absolute bottom-12 left-0 w-56 rounded-lg bg-mirch-50 px-2 py-1 text-xs text-mirch">{error}</p>}
    </div>
  );
}

/** Talk mode: read Genie's replies aloud in an Indian voice. */
export function useSpeaker(lang: Lang) {
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    if (!enabled && typeof window !== "undefined") window.speechSynthesis?.cancel();
  }, [enabled]);
  const speak = (text: string) => {
    if (!enabled || typeof window === "undefined" || !window.speechSynthesis) return;
    const clean = text.replace(/[*_`#>]/g, "").replace(/₹/g, "rupees ").slice(0, 600);
    const u = new SpeechSynthesisUtterance(clean);
    const voices = window.speechSynthesis.getVoices();
    u.voice = voices.find((v) => v.lang === lang) ?? voices.find((v) => v.lang.endsWith("-IN")) ?? null;
    u.lang = lang;
    u.rate = 1.02;
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(u);
  };
  return { enabled, setEnabled, speak };
}
