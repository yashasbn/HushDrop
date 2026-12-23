"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { createSecret } from "../lib/create-secret";
import { MAX_PLAINTEXT_BYTES, SECRET_TTLS, type SecretTtl } from "../lib/crypto";
import { CopyButton, shouldFocusResult } from "./demo-card";

const ttlLabels: Record<SecretTtl, string> = {
  300: "5 minutes",
  600: "10 minutes",
  1800: "30 minutes",
  3600: "1 hour",
  86400: "24 hours",
};

type Drop = Awaited<ReturnType<typeof createSecret>>;

export function Sender() {
  const [message, setMessage] = useState("");
  const [ttl, setTtl] = useState<SecretTtl>(600);
  const [drop, setDrop] = useState<Drop | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const readyHeading = useRef<HTMLHeadingElement>(null);
  const messageInput = useRef<HTMLTextAreaElement>(null);
  const errorNotice = useRef<HTMLParagraphElement>(null);
  const focusAfterTransition = useRef(false);
  const bytes = new TextEncoder().encode(message).length;
  const tooLarge = bytes > MAX_PLAINTEXT_BYTES;

  useEffect(() => {
    if (!focusAfterTransition.current) return;
    focusAfterTransition.current = false;
    (drop ? readyHeading.current : messageInput.current)?.focus();
  }, [drop]);

  useEffect(() => {
    if (error && document.activeElement === document.body) errorNotice.current?.focus();
  }, [error]);

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !bytes || tooLarge) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const created = await createSecret(message, ttl);
      focusAfterTransition.current = shouldFocusResult(messageInput.current);
      setDrop(created);
      setMessage("");
    } catch {
      setError("Could not create a link. Check the demo server and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function revoke() {
    if (!drop || busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/secrets/${drop.id}/revoke`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ revokeToken: drop.revokeToken }),
        cache: "no-store",
        redirect: "error",
      });
      if (response.status === 204) {
        setNotice("Link revoked. It can no longer be opened.");
      } else if (response.status === 404) {
        setNotice("This link is no longer available. It may have been opened, revoked or expired.");
      } else {
        throw new Error("Revocation failed");
      }
      focusAfterTransition.current = shouldFocusResult(readyHeading.current);
      setDrop(null);
    } catch {
      setError("Could not confirm revocation. Keep this page open and try again.");
    } finally {
      setBusy(false);
    }
  }

  if (drop) {
    return (
      <>
        <h2 ref={readyHeading} tabIndex={-1}>Your link is ready.</h2>
        <label htmlFor="link">One-time link</label>
        <input id="link" readOnly value={drop.shareUrl} autoComplete="off" onFocus={(event) => event.target.select()} />
        <p>Expires <time dateTime={drop.expiresAt}>{new Date(drop.expiresAt).toLocaleString()}</time>.</p>
        <CopyButton value={drop.shareUrl} label="Copy link" />
        <p>Keep this tab open to revoke the link. Starting over or leaving this page removes that option.</p>
        <div className="actions">
          <button type="button" disabled={busy} onClick={revoke}>{busy ? "Revoking..." : "Revoke link"}</button>
          <button type="button" disabled={busy} onClick={() => { focusAfterTransition.current = true; setDrop(null); setError(""); }}>Start over</button>
        </div>
        {busy && <p role="status">Revoking link...</p>}
        {error && <p ref={errorNotice} tabIndex={-1} role="alert">{error}</p>}
      </>
    );
  }

  return (
    <form onSubmit={create} autoComplete="off">
      {notice && <p role="status">{notice}</p>}
      <label htmlFor="message">Your message</label>
      <textarea
        id="message"
        ref={messageInput}
        rows={5}
        placeholder="Type a test message..."
        autoComplete="off"
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
        disabled={busy}
        value={message}
        onChange={(event) => setMessage(event.target.value)}
        aria-describedby="size"
        aria-invalid={tooLarge}
      />
      <p id="size" className={tooLarge ? "size-error" : undefined}>
        <span role="alert">{tooLarge ? "Message too large. " : ""}</span>{bytes} / {MAX_PLAINTEXT_BYTES} UTF-8 bytes
      </p>
      <label htmlFor="expiry">Expires in</label>
      <select
        id="expiry"
        value={ttl}
        onChange={(event) => setTtl(SECRET_TTLS[event.target.selectedIndex])}
        disabled={busy}
      >
        {SECRET_TTLS.map((seconds) => <option key={seconds} value={seconds}>{ttlLabels[seconds]}</option>)}
      </select>
      <button className="primary" disabled={busy || !bytes || tooLarge} type="submit">
        {busy ? "Encrypting..." : "Create link"}
      </button>
      {busy && <p role="status">Creating link...</p>}
      {error && <p ref={errorNotice} tabIndex={-1} role="alert">{error}</p>}
    </form>
  );
}
