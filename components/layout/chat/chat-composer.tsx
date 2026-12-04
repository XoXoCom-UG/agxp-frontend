"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { AgentType } from "@/lib/agents";
import { IconArrowUp, IconAttach, IconStop, IconX, IconDoc } from "@/components/layout/agxp-icons";
import { ACCEPT_ATTR, uploadProjectFile, removeProjectFile, fileMarker } from "@/lib/project-files";
import type { FileRef } from "@/lib/message-markers";
import { MAX_COMPOSER_CHARS } from "@/lib/chat-input";
import { useT } from "@/lib/language";

/** The two 30px buttons beside the text, and the gaps between them. */
const BUTTON_W = 30;
const GAP_W = 6;
/** Slack before the text counts as not fitting on the one row. */
const FIT_SLACK = 10;
/** The textarea grows with what you write between these, then scrolls. */
const MIN_H = 30;
const MAX_H = 220;

/**
 * The prompt bar: the text, then paper clip and send — on one row while the
 * text fits, the text on top and the two buttons under it, right-aligned,
 * once it doesn't. Both buttons sit on the right (Ana, 2026-09-28): the clip
 * is a thing you do to the message you are writing, so it belongs with Send,
 * not on the far side of it. No border; the surface and its shadow do the
 * work.
 *
 * The textarea is never disabled while an answer is on its way. Disabling it
 * threw focus to the page after every message, so each reply had to be
 * clicked back into; now only sending is held until the answer lands, and
 * the send button becomes Stop in the meantime.
 */
export function ChatComposer({ role, sending, canSend, projectId, inputRef, onSend, onStop, onAttentiveChange, quote, onClearQuote }: {
  role: AgentType;
  sending: boolean;
  /** False until the history is in. */
  canSend: boolean;
  /** Where attachments are filed. Absent before the project exists, which is
   *  also when there is nothing to attach them to — the clip stays off. */
  projectId?: string;
  inputRef: React.RefObject<HTMLTextAreaElement | null>;
  onSend: (text: string) => void;
  onStop: () => void;
  /** The agent looks at the composer while you are writing to it. */
  onAttentiveChange: (attentive: boolean) => void;
  /** Text selected elsewhere and handed here with "Ask Assistant": it goes
   *  above the question, quoted, the way ChatGPT's "Ask" does (Ana, 2026-12-04). */
  quote?: { id: number; text: string } | null;
  onClearQuote?: () => void;
}) {
  const t = useT();
  const [input, setInput] = useState("");
  const [files, setFiles] = useState<FileRef[]>([]);
  const [uploading, setUploading] = useState(0);
  const [fileError, setFileError] = useState<string | null>(null);
  const pickRef = useRef<HTMLInputElement>(null);
  const measureRef = useRef<HTMLSpanElement>(null);
  const controlsRef = useRef<HTMLDivElement>(null);
  /** One line fits beside the buttons; once it doesn't, the text takes the
   *  whole width and the buttons drop to their own row underneath. */
  const [wide, setWide] = useState(false);
  const who = role === "coach" ? "assistant" : "consultant";
  // A file on its own is a message: "here, look at this" needs no sentence.
  const ready = (!!input.trim() || files.length > 0 || !!quote) && !sending && canSend && uploading === 0;

  // A new quote takes the keyboard: the question about it is what comes next.
  useEffect(() => {
    if (quote) inputRef.current?.focus({ preventScroll: true });
  }, [quote?.id, inputRef]); // eslint-disable-line react-hooks/exhaustive-deps
  const canAttach = !!projectId && !sending;

  // The composer grows with what you write, up to a cap, then scrolls —
  // so a long message stays readable instead of hiding behind one line.
  useLayoutEffect(() => {
    const el = inputRef.current;
    const controls = controlsRef.current;
    const measure = measureRef.current;
    if (!el || !controls || !measure) return;
    const inlineWidth = controls.clientWidth - BUTTON_W * 2 - GAP_W * 2;
    const needsWide = input.includes("\n") || measure.offsetWidth + FIT_SLACK > inlineWidth;
    if (needsWide !== wide) setWide(needsWide);
    el.style.height = "0px";
    const h = el.scrollHeight;
    el.style.height = `${Math.min(Math.max(h, MIN_H), MAX_H)}px`;
    el.style.overflowY = h > MAX_H ? "auto" : "hidden";
  }, [input, wide, inputRef]);

  function submit() {
    if (!ready) return;
    // The markers ride along in the message text, so an attachment is saved,
    // reloaded and re-sent by the same path everything else uses. Nothing
    // downstream needs to know the composer did this.
    const quoted = quote ? `> ${quote.text.replace(/\s+/g, " ").trim()}\n\n` : "";
    const question = input.trim() || (quote ? t("What does this mean?") : "");
    const text = [quoted + question, ...files.map(fileMarker)].filter(Boolean).join("\n");
    setInput("");
    onClearQuote?.();
    setFiles([]);
    setFileError(null);
    onSend(text);
  }

  async function pick(list: FileList | null) {
    if (!list?.length || !projectId) return;
    setFileError(null);
    const chosen = Array.from(list);
    setUploading(n => n + chosen.length);
    for (const file of chosen) {
      try {
        const ref = await uploadProjectFile(projectId, file);
        setFiles(prev => [...prev, ref]);
      } catch (e) {
        setFileError((e as Error).message);
      } finally {
        setUploading(n => n - 1);
      }
    }
    // Lets the same file be picked again after it was removed.
    if (pickRef.current) pickRef.current.value = "";
  }

  function drop(ref: FileRef) {
    setFiles(prev => prev.filter(f => f.path !== ref.path));
    // It was uploaded the moment it was chosen, so taking the chip away has
    // to take the object with it or the bucket fills with files no message
    // ever mentions.
    void removeProjectFile(ref.path).catch(() => { /* a stray object, not the user's problem */ });
  }

  return (
    <>
    <div className={`chat-input pb${wide ? " is-wide" : ""}`} data-tour="composer">
      <span ref={measureRef} className="pb-measure" aria-hidden="true">{input}</span>

      {quote && (
        <div className="pb-quote">
          <span className="pb-quote-t">{quote.text}</span>
          <button type="button" onClick={onClearQuote} aria-label={t("Remove the quote")}><IconX size={10} /></button>
        </div>
      )}

      {(files.length > 0 || uploading > 0 || fileError) && (
        <div className="pb-files">
          {files.map(f => (
            <span key={f.path} className="pb-chip" title={f.name}>
              <IconDoc size={11} />
              <b>{f.name}</b>
              <button type="button" onClick={() => drop(f)} aria-label={t("Remove {name}", { name: f.name })}>
                <IconX size={10} />
              </button>
            </span>
          ))}
          {uploading > 0 && (
            <span className="pb-chip is-busy">
              <IconDoc size={11} />
              <b>{uploading === 1 ? t("Uploading…") : t("Uploading {n}…", { n: uploading })}</b>
            </span>
          )}
          {fileError && <span className="pb-file-error" role="alert">{fileError}</span>}
        </div>
      )}

      <div ref={controlsRef} className="pb-grid">
        <textarea ref={inputRef} className="pb-input" rows={1} value={input} maxLength={MAX_COMPOSER_CHARS}
          onChange={e => setInput(e.target.value)}
          onFocus={() => onAttentiveChange(true)}
          onBlur={() => onAttentiveChange(false)}
          onKeyDown={e => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(); }
          }}
          aria-label={t(`Message your ${who}`)}
          // The consultant asks and the person answers (3.12.: "Es ist kein
          // 'ask the consultant'"); the Assistant is still the one you ask.
          placeholder={t(quote ? "Ask about the quote…" : role === "coach" ? "Ask your assistant…" : "Answer your consultant…")} />
        {/* aria-disabled rather than disabled while it cannot be used, so it
            stays focusable and the tooltip can say why. */}
        <input ref={pickRef} type="file" className="visually-hidden" multiple
          accept={ACCEPT_ATTR} tabIndex={-1} aria-hidden="true"
          onChange={e => pick(e.target.files)} />
        <button type="button" className="pb-btn pb-attach"
          aria-disabled={!canAttach || undefined}
          data-tooltip={t(canAttach ? "Attach a file" : sending ? "Wait for the answer" : "Not available yet")}
          aria-label={t("Attach a file")}
          onClick={() => { if (canAttach) pickRef.current?.click(); }}>
          <IconAttach size={16} />
        </button>
        {sending ? (
          <button key="stop" type="button" className="pb-btn pb-send pb-stop"
            data-tooltip={t("Stop generating")} aria-label={t("Stop generating")} onClick={onStop}>
            <IconStop size={16} />
          </button>
        ) : (
          <button key="send" type="button" className={`pb-btn pb-send${ready ? " can-send" : ""}`}
            data-tooltip={t("Send message")} aria-label={t("Send message")}
            disabled={!ready} onClick={submit}>
            <IconArrowUp size={16} />
          </button>
        )}
      </div>

    </div>

    {/*
      The AI notice, where the output is read rather than buried in the
      terms — these agents write documents people take into real meetings.
      One quiet line UNDER the box (Ana, 2026-10-15), not inside it and not a
      banner: a warning that has to be dismissed is a warning nobody reads
      twice, and this one has to still be true on the hundredth message.
      A sibling of the box rather than a child, so it sits outside its frame.
    */}
    {/* Art. 50 AI Act: say plainly that this is an AI. Plus the two things a
        business user most needs to hear: it is not professional advice, and
        secrets do not belong in the box. */}
    <p className="pb-ai">
      {t("You're talking to an AI agent. It can make mistakes and is no substitute for legal, tax or financial advice. Don't share passwords or payment details.")}
    </p>
    </>
  );
}
