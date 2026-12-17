"use client";

import { useState } from "react";
import {
  Brain,
  Loader2,
  Pin,
  Plus,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { runRoutedChatStream } from "@/lib/router/smart-router";
import type { ChatMessage, ProviderId } from "@/types/domain";

interface MemoryModalProps {
  open: boolean;
  onClose: () => void;
  pinnedFacts: string[];
  rollingSummary: string;
  messages: ChatMessage[];
  preferredProvider: "auto" | ProviderId;
  preferredModel?: string;
  activeKeyCount: number;
  onSavePinnedFacts: (facts: string[]) => Promise<void>;
  onSaveSummary: (summary: string) => Promise<void>;
}

export function MemoryModal({
  open,
  onClose,
  pinnedFacts,
  rollingSummary,
  messages,
  preferredProvider,
  preferredModel,
  activeKeyCount,
  onSavePinnedFacts,
  onSaveSummary,
}: MemoryModalProps) {
  const [newFact, setNewFact] = useState("");
  const [summaryDraft, setSummaryDraft] = useState(rollingSummary);
  const [summarizing, setSummarizing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (!open) return null;

  const handleAddFact = async () => {
    const trimmed = newFact.trim();
    if (!trimmed) return;
    await onSavePinnedFacts([...pinnedFacts, trimmed]);
    setNewFact("");
  };

  const handleAutoSummarize = async () => {
    if (activeKeyCount === 0) {
      setErrorMsg("Add an active API key first to auto-summarize.");
      return;
    }
    if (messages.length < 2) {
      setErrorMsg("Need at least 2 messages in this chat to summarize.");
      return;
    }

    setSummarizing(true);
    setErrorMsg(null);
    let draft = "";

    try {
      const transcript = messages
        .slice(-24)
        .map((m) => `${m.role.toUpperCase()}: ${m.content.slice(0, 1200)}`)
        .join("\n\n");

      const res = await runRoutedChatStream({
        preferredProvider,
        preferredModel,
        systemPrompt:
          "You compress long study conversations into a concise, accurate memory summary (max 10 bullet points). Capture key topics covered, slide/page numbers studied, user goals, and open questions.",
        pinnedFacts,
        rollingSummary,
        history: [
          {
            role: "user",
            content: `Update the rolling summary for this conversation:\n\n${transcript}`,
          },
        ],
        onDelta: (chunk) => {
          draft += chunk;
          setSummaryDraft(draft);
        },
      });

      setSummaryDraft(res.text);
      await onSaveSummary(res.text);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Summarization failed.");
    } finally {
      setSummarizing(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-3 backdrop-blur-sm sm:p-4">
      <div className="flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-white/[0.1] bg-[#161614]">
        <div className="flex items-center justify-between border-b border-white/[0.07] px-5 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/[0.09] bg-[#1D1D1A] text-[#C97856]">
              <Brain className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-base font-semibold tracking-tight text-[#ECEAE4]">
                Conversation Memory
              </h2>
              <p className="text-xs text-[#8E8B82]">
                Pinned facts &amp; rolling summary stay intact even if AI providers switch.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[#8E8B82] transition hover:bg-white/[0.06] hover:text-[#ECEAE4]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto p-5">
          {/* Pinned Facts */}
          <div className="space-y-2.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-[#ECEAE4]">
              <Pin className="h-3.5 w-3.5 text-[#C97856]" />
              Pinned Facts ({pinnedFacts.length})
            </div>
            <p className="text-[11px] text-[#8E8B82]">
              Rules or facts the AI must always remember in this chat (e.g. &quot;Exam is 5-mark theory&quot;).
            </p>

            <div className="flex gap-2">
              <input
                type="text"
                value={newFact}
                onChange={(e) => setNewFact(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void handleAddFact();
                  }
                }}
                placeholder="Add a pinned fact..."
                className="flex-1 rounded-xl border border-white/[0.1] bg-[#121210] px-3 py-2 text-xs text-[#ECEAE4] placeholder:text-[#6E6C64] focus:border-white/30 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => void handleAddFact()}
                className="inline-flex items-center gap-1 rounded-xl bg-[#ECEAE4] px-3.5 py-2 text-xs font-medium text-[#141413] transition hover:bg-white"
              >
                <Plus className="h-3.5 w-3.5" />
                Pin
              </button>
            </div>

            {pinnedFacts.length > 0 && (
              <ul className="space-y-1.5">
                {pinnedFacts.map((fact, idx) => (
                  <li
                    key={`${fact}-${idx}`}
                    className="flex items-center justify-between gap-2 rounded-xl border border-white/[0.07] bg-[#1B1B18] px-3 py-2 text-xs text-[#DFDDD6]"
                  >
                    <span className="break-words">{fact}</span>
                    <button
                      type="button"
                      onClick={() =>
                        void onSavePinnedFacts(pinnedFacts.filter((_, i) => i !== idx))
                      }
                      className="shrink-0 rounded p-1 text-[#6E6C64] transition hover:bg-white/[0.08] hover:text-[#D47A7A]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Rolling Summary */}
          <div className="space-y-2.5 border-t border-white/[0.07] pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#ECEAE4]">
                Rolling Conversation Summary
              </span>
              <button
                type="button"
                disabled={summarizing}
                onClick={() => void handleAutoSummarize()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#1D1D1A] px-2.5 py-1.5 text-[11px] font-medium text-[#ECEAE4] transition hover:border-white/[0.2] hover:bg-[#242420] disabled:opacity-50"
              >
                {summarizing ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[#C97856]" />
                ) : (
                  <Sparkles className="h-3.5 w-3.5 text-[#C97856]" />
                )}
                Auto-Summarize Chat
              </button>
            </div>

            {errorMsg && <p className="text-xs text-[#D47A7A]">{errorMsg}</p>}

            <textarea
              rows={6}
              value={summaryDraft}
              onChange={(e) => setSummaryDraft(e.target.value)}
              placeholder="No summary yet. Click 'Auto-Summarize Chat' on long chats or write notes here..."
              className="w-full rounded-xl border border-white/[0.1] bg-[#121210] p-3 text-xs leading-relaxed text-[#DFDDD6] placeholder:text-[#6E6C64] focus:border-white/30 focus:outline-none"
            />

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => void onSaveSummary(summaryDraft.trim())}
                className="rounded-xl bg-[#ECEAE4] px-3.5 py-2 text-xs font-medium text-[#141413] transition hover:bg-white"
              >
                Save Summary
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
