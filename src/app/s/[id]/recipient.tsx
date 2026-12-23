"use client";

import { useEffect, useRef, useState } from "react";
import { decryptSecret, isSecretKey } from "../../../lib/crypto";
import { CopyButton, shouldFocusResult } from "../../demo-card";

type Reveal =
  | { state: "ready" | "claiming" | "cleared" }
  | { state: "revealed"; message: string }
  | { state: "error"; reason: string };

export function Recipient({ id, enabled }: { id: string; enabled: boolean }) {
  const key = useRef<string | null>(null);
  const [result, setResult] = useState<Reveal>({ state: "ready" });
  const resultHeading = useRef<HTMLHeadingElement>(null);
  const resultNotice = useRef<HTMLParagraphElement>(null);
  const revealButton = useRef<HTMLButtonElement>(null);
  const messageText = useRef<HTMLPreElement>(null);
  const focusAfterResult = useRef(false);
  const [selectionError, setSelectionError] = useState("");

  useEffect(() => {
    if (!focusAfterResult.current) return;
    focusAfterResult.current = false;
    if (result.state === "ready") revealButton.current?.focus();
    if (result.state === "revealed") resultHeading.current?.focus();
    if (result.state === "error" || result.state === "cleared") resultNotice.current?.focus();
  }, [result.state]);

  function finish(next: Reveal) {
    focusAfterResult.current = shouldFocusResult(revealButton.current ?? resultHeading.current);
    if (next.state !== "revealed") setSelectionError("");
    setResult(next);
  }

  function selectMessage() {
    const text = messageText.current;
    const selection = window.getSelection();
    if (!text || !selection) {
      setSelectionError("Could not select the message. Select it manually.");
      return;
    }
    setSelectionError("");
    text.focus();
    selection.selectAllChildren(text);
  }

  useEffect(() => {
    function takeFragment() {
      const { hash, pathname } = window.location;
      if (!hash) return;
      window.history.replaceState(window.history.state, "", pathname);
      const candidate = hash.slice(3);
      key.current = enabled && hash.startsWith("#k=") && isSecretKey(candidate) ? candidate : null;
    }
    takeFragment();
    function reopen() {
      const previousResult = resultNotice.current ?? resultHeading.current;
      if (previousResult) focusAfterResult.current = shouldFocusResult(previousResult);
      setSelectionError("");
      key.current = null;
      takeFragment();
      setResult((current) => current.state === "claiming" ? current : { state: "ready" });
    }
    window.addEventListener("hashchange", reopen);
    return () => window.removeEventListener("hashchange", reopen);
  }, [enabled]);

  async function reveal() {
    const secretKey = key.current;
    if (result.state !== "ready") return;
    if (!secretKey || !/^[A-Za-z0-9_-]{22}$/.test(id)) {
      finish({ state: "error", reason: "Incomplete or invalid link. Open the full original link to try again." });
      return;
    }
    if (!window.crypto.subtle) {
      finish({ state: "error", reason: "This browser cannot decrypt the message. The link was not claimed." });
      return;
    }
    key.current = null;
    setResult({ state: "claiming" });
    try {
      const response = await fetch(`/api/secrets/${id}/claim`, {
        method: "POST",
        cache: "no-store",
        redirect: "error",
      });
      if (response.status === 404) {
        finish({ state: "error", reason: "Link unavailable. It may have expired, been revoked or already been opened." });
        return;
      }
      if (response.status !== 200) throw new Error("Claim failed");
      const data: unknown = await response.json();
      if (
        typeof data !== "object" || data === null ||
        !("version" in data) || data.version !== 1 ||
        !("ciphertext" in data) || typeof data.ciphertext !== "string" ||
        !("iv" in data) || typeof data.iv !== "string"
      ) throw new Error("Invalid claim response");
      const message = await decryptSecret(data.ciphertext, data.iv, secretKey);
      finish({ state: "revealed", message });
    } catch {
      finish({
        state: "error",
        reason: "Could not reveal the message. If it was claimed, retrying cannot recover it. Ask the sender for a new link.",
      });
    }
  }

  if (!enabled) return <p>Sharing is disabled outside the local demo.</p>;
  if (result.state === "error") return <p ref={resultNotice} tabIndex={-1} role="alert">{result.reason} A failed reveal does not prove someone else opened it.</p>;
  if (result.state === "cleared") return <p ref={resultNotice} tabIndex={-1} role="status">Message cleared. This link cannot reveal it again.</p>;
  if (result.state === "revealed") {
    return (
      <>
        <h2 ref={resultHeading} tabIndex={-1}>Revealed once.</h2>
        <pre ref={messageText} dir="auto" tabIndex={0} role="region" aria-label="Revealed message">{result.message}</pre>
        <CopyButton value={result.message} label="Copy message" />
        <button type="button" onClick={selectMessage}>Select message</button>
        {selectionError && <p role="alert">{selectionError}</p>}
        <button type="button" onClick={() => finish({ state: "cleared" })}>Clear message</button>
      </>
    );
  }
  return (
    <>
      <h2>Ready to open it?</h2>
      <p>Loading this page does not open the message. Reveal it only when you can read it now.</p>
      <p>Once claimed, it cannot be recovered, even if the connection drops.</p>
      <button ref={revealButton} className="primary" type="button" disabled={result.state === "claiming"} onClick={reveal}>
        {result.state === "claiming" ? "Revealing..." : "Reveal"}
      </button>
      {result.state === "claiming" && <p role="status">Revealing message...</p>}
    </>
  );
}
