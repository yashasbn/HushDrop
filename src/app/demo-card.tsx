"use client";

import { useEffect, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";

export function shouldFocusResult(anchor: HTMLElement | null) {
  const active = document.activeElement;
  return active === document.body || !!anchor?.closest(".card-body")?.contains(active);
}

export function DemoCard({ title, children }: { title: string; children: ReactNode }) {
  const [cleared, setCleared] = useState(false);
  useEffect(() => {
    // Unmount sensitive content before a browser can restore it from back/forward cache.
    function clear() {
      flushSync(() => setCleared(true));
    }
    window.addEventListener("pagehide", clear);
    return () => window.removeEventListener("pagehide", clear);
  }, []);

  return (
    <div className="preview demo-card">
      <div className="preview-top">
        <span className="preview-icon" aria-hidden="true">✳</span>
        <span>{title}</span>
      </div>
      <div className="card-body">
        {cleared ? <p role="status">Cleared when you left this page. Open the original link or reload to start again.</p> : children}
      </div>
    </div>
  );
}

export function CopyButton({ value, label }: { value: string; label: string }) {
  const [feedback, setFeedback] = useState("");

  async function copy() {
    flushSync(() => setFeedback(""));
    try {
      await navigator.clipboard.writeText(value);
      setFeedback("Copied to clipboard.");
    } catch {
      setFeedback("Could not copy. Select the text and copy it manually.");
    }
  }

  return (
    <>
      <button className="primary" type="button" onClick={copy}>{label}</button>
      <p className="copy-feedback" role="status">{feedback}</p>
    </>
  );
}
