"use client";

import { useState } from "react";
import ReactMarkdown from "react-markdown";
import rehypeSanitize from "rehype-sanitize";
import remarkGfm from "remark-gfm";
import {
  AlertTriangle,
  BookOpen,
  Bot,
  Brain,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Loader2,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  User,
} from "lucide-react";
import { MermaidVisualNote } from "@/components/chat/MermaidVisualNote";
import type { ChatMessage, CitationRef } from "@/types/domain";

interface MessageBubbleProps {
  message: ChatMessage;
  isStreaming?: boolean;
  streamStatus?: string | null;
  onRetry?: (message: ChatMessage) => void;
}

export function MessageBubble({
  message,
  isStreaming,
  streamStatus,
  onRetry,
}: MessageBubbleProps) {
  const [copied, setCopied] = useState(false);
  const [showAttempts, setShowAttempts] = useState(false);
  const [showThinking, setShowThinking] = useState(false);
  const [activeCitation, setActiveCitation] = useState<CitationRef | null>(null);
  const isUser = message.role === "user";

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(message.content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Ignore clipboard failure
    }
  };

  if (isUser) {
    return (
      <div className="flex w-full justify-end px-4 py-3 sm:px-6">
        <div className="flex max-w-[88%] items-start gap-2.5 sm:max-w-[74%]">
          <div className="rounded-2xl border border-white/[0.08] bg-[#21211E] px-4 py-2.5 text-[14.5px] leading-relaxed text-[#ECEAE4]">
            {message.images && message.images.length > 0 && (
              <div className="mb-2 flex flex-wrap gap-2">
                {message.images.map((src, i) => (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    key={i}
                    src={src}
                    alt={`Attachment ${i + 1}`}
                    className="max-h-44 rounded-xl border border-white/[0.1] object-contain"
                  />
                ))}
              </div>
            )}
            <div className="whitespace-pre-wrap break-words">{message.content}</div>
          </div>
          <div className="mt-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-white/[0.08] bg-[#1B1B18] text-[#A3A096]">
            <User className="h-3.5 w-3.5" />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="group flex w-full items-start gap-3.5 px-4 py-5 sm:px-6">
      <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-white/[0.08] bg-[#1B1B18] text-[#C97856]">
        <Bot className="h-3.5 w-3.5" />
      </div>

      <div className="flex min-w-0 flex-1 flex-col gap-2.5">
        <div className="w-full">
          {message.error && !message.content ? (
            <div className="flex items-start gap-2.5 rounded-xl border border-[#D47A7A]/25 bg-[#D47A7A]/10 px-3.5 py-2.5 text-sm text-[#E4AAAA] whitespace-pre-wrap">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#D47A7A]" />
              <span>{message.error}</span>
            </div>
          ) : (
            <div className="space-y-3">
              {message.thinking && (
                <div className="rounded-xl border border-white/[0.07] bg-[#161614] px-3.5 py-2 text-xs text-[#A3A096]">
                  <button
                    type="button"
                    onClick={() => setShowThinking((v) => !v)}
                    className="flex w-full items-center justify-between gap-2 text-left text-[#C9C5BB] hover:text-[#ECEAE4]"
                  >
                    <span className="inline-flex items-center gap-1.5">
                      <Brain className="h-3.5 w-3.5 text-[#A3A096]" />
                      <span className="font-medium">
                        {isStreaming && !message.content
                          ? "Reasoning in progress..."
                          : "Reasoning notes"}
                      </span>
                    </span>
                    {showThinking ? (
                      <ChevronUp className="h-3.5 w-3.5 text-[#6E6C64]" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5 text-[#6E6C64]" />
                    )}
                  </button>
                  {showThinking && (
                    <div className="mt-2 max-h-52 overflow-y-auto whitespace-pre-wrap border-t border-white/[0.06] pt-2 font-mono text-[11px] leading-relaxed text-[#959288]">
                      {message.thinking}
                    </div>
                  )}
                </div>
              )}

              {isStreaming && !message.content ? (
                <div className="flex items-center gap-2.5 py-1 text-xs text-[#A3A096]">
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[#C97856]" />
                  <span>
                    {streamStatus || "Connecting and waiting for response..."}
                  </span>
                </div>
              ) : (
                <div className="prose-editorial max-w-none break-words">
                  <ReactMarkdown
                    remarkPlugins={[remarkGfm]}
                    rehypePlugins={[rehypeSanitize]}
                    components={{
                      code({ className, children, ...props }) {
                        const match = /language-(\w+)/.exec(className || "");
                        const lang = match?.[1]?.toLowerCase();
                        const raw = String(children).replace(/\n$/, "");
                        if (lang === "mermaid" && !isStreaming) {
                          return <MermaidVisualNote chart={raw} />;
                        }
                        return (
                          <code className={className} {...props}>
                            {children}
                          </code>
                        );
                      },
                    }}
                  >
                    {message.content}
                  </ReactMarkdown>
                  {isStreaming && (
                    <span className="ml-1 inline-block h-4 w-1 animate-pulse rounded-full bg-[#C97856] align-middle" />
                  )}
                </div>
              )}
            </div>
          )}

          {message.error && message.content && (
            <div className="mt-3 flex items-start gap-2 rounded-xl border border-[#D4A756]/25 bg-[#D4A756]/10 px-3 py-2 text-xs text-[#DEC083]">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#D4A756]" />
              <span>Interrupted: {message.error}</span>
            </div>
          )}
        </div>

        {!isStreaming && message.citations && message.citations.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
            <span className="inline-flex items-center gap-1 text-[11px] text-[#6E6C64]">
              <BookOpen className="h-3 w-3" />
              Sources:
            </span>
            {message.citations.map((cit, idx) => {
              const unitLabel =
                cit.unitType === "slide"
                  ? `Slide ${cit.unitNumber}`
                  : cit.unitType === "page"
                    ? `Page ${cit.unitNumber}`
                    : `Sec ${cit.unitNumber}`;
              const isActive =
                activeCitation?.documentId === cit.documentId &&
                activeCitation?.unitNumber === cit.unitNumber;

              return (
                <button
                  key={`${cit.documentId}-${cit.unitNumber}-${idx}`}
                  type="button"
                  onClick={() => setActiveCitation(isActive ? null : cit)}
                  className={`rounded-md border px-2 py-0.5 text-[11px] font-medium transition ${
                    isActive
                      ? "border-[#C97856]/50 bg-[#C97856]/15 text-[#E8C5B5]"
                      : "border-white/[0.08] bg-[#191917] text-[#A3A096] hover:border-white/[0.18] hover:text-[#ECEAE4]"
                  }`}
                >
                  {cit.fileName.slice(0, 18)} · {unitLabel}
                </button>
              );
            })}
          </div>
        )}

        {activeCitation && (
          <div className="w-full rounded-xl border border-white/[0.09] bg-[#161614] p-3.5 text-xs text-[#C7C4BA]">
            <div className="mb-1.5 flex items-center justify-between text-[11px] font-medium text-[#E5CFC4]">
              <span>
                {activeCitation.fileName} — {activeCitation.unitTitle}
              </span>
              <button
                type="button"
                onClick={() => setActiveCitation(null)}
                className="text-[#6E6C64] hover:text-[#ECEAE4]"
              >
                Close
              </button>
            </div>
            <p className="whitespace-pre-wrap text-[11.5px] leading-relaxed text-[#9C998F]">
              {activeCitation.snippet}...
            </p>
          </div>
        )}

        {!isStreaming &&
          ((message.unverifiedCitationsCount ?? 0) > 0 ||
            (message.hallucinatedRefs?.length ?? 0) > 0) && (
            <div className="flex items-center gap-1.5 text-[11px] text-[#D4A756]">
              <AlertTriangle className="h-3 w-3 shrink-0" />
              <span>
                {(message.unverifiedCitationsCount ?? 0) > 0
                  ? `${message.unverifiedCitationsCount} unverified source citation(s) stripped.`
                  : ""}
                {message.hallucinatedRefs?.length
                  ? ` Inline ref(s) [${message.hallucinatedRefs.join(", ")}] were not in retrieved chunks.`
                  : ""}
              </span>
            </div>
          )}

        {!isStreaming && (
          <div className="flex flex-wrap items-center gap-2 pt-0.5 text-[11px] text-[#6E6C64]">
            {message.groundedOnly && (
              <span
                className="inline-flex items-center gap-1 rounded-md border border-[#7FA68C]/25 bg-[#7FA68C]/10 px-2 py-0.5 text-[10.5px] font-medium text-[#95B6A0]"
                title="Answered strictly from your uploaded file excerpts"
              >
                <ShieldCheck className="h-3 w-3" />
                PPT-Only
              </span>
            )}

            {message.answeredBy && (
              <span className="inline-flex items-center gap-1.5 rounded-md border border-white/[0.07] bg-[#181816] px-2 py-0.5 text-[#A3A096]">
                <span className="h-1.5 w-1.5 rounded-full bg-[#7FA68C]" />
                <span className="font-medium capitalize text-[#D6D3CB]">
                  {message.answeredBy.provider}
                </span>
                <span className="text-[#56544D]">/</span>
                <span className="font-mono text-[10px] text-[#A3A096]">
                  {message.answeredBy.model}
                </span>
                <span className="text-[#56544D]">·</span>
                <span className="tabular-nums">{message.answeredBy.latencyMs}ms</span>
              </span>
            )}

            {message.answeredBy && message.answeredBy.failovers > 0 && (
              <button
                type="button"
                onClick={() => setShowAttempts((v) => !v)}
                className="inline-flex items-center gap-1 rounded-md border border-[#D4A756]/25 bg-[#D4A756]/10 px-2 py-0.5 text-[#D8B46C] hover:bg-[#D4A756]/15"
              >
                <RefreshCw className="h-2.5 w-2.5" />
                <span>
                  {message.answeredBy.failovers}{" "}
                  {message.answeredBy.failovers === 1 ? "failover" : "failovers"}
                </span>
                {showAttempts ? (
                  <ChevronUp className="h-3 w-3" />
                ) : (
                  <ChevronDown className="h-3 w-3" />
                )}
              </button>
            )}

            <div className="flex items-center gap-1">
              {message.content && (
                <button
                  type="button"
                  onClick={handleCopy}
                  className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[#7A776E] transition hover:bg-white/[0.06] hover:text-[#ECEAE4]"
                  title="Copy response"
                >
                  {copied ? (
                    <>
                      <Check className="h-3 w-3 text-[#7FA68C]" />
                      <span className="text-[#95B6A0]">Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3 w-3" />
                      <span>Copy</span>
                    </>
                  )}
                </button>
              )}

              {onRetry && (
                <button
                  type="button"
                  onClick={() => onRetry(message)}
                  className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[#7A776E] transition hover:bg-white/[0.06] hover:text-[#ECEAE4]"
                  title="Regenerate answer"
                >
                  <RotateCcw className="h-3 w-3" />
                  <span>Retry</span>
                </button>
              )}
            </div>
          </div>
        )}

        {showAttempts && message.answeredBy?.attempts.length ? (
          <div className="mt-0.5 w-full rounded-xl border border-white/[0.07] bg-[#161614] p-3 text-[11px] text-[#9C998F]">
            <div className="mb-1 font-medium text-[#D6D3CB]">Failover trace:</div>
            <ul className="space-y-1">
              {message.answeredBy.attempts.map((a, idx) => (
                <li key={idx} className="break-words">
                  <span className="text-[#ECEAE4]">{a.keyLabel}</span> ({a.model}):{" "}
                  <span className="text-[#D4A756]">{a.reason}</span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
    </div>
  );
}
