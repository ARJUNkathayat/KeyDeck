"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { useGSAP } from "@gsap/react";
import Lenis from "lenis";
import {
  ArrowRight,
  BookOpen,
  Check,
  FileText,
  GraduationCap,
  KeyRound,
  Layers,
  Lock,
  Plus,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  Zap,
} from "lucide-react";

gsap.registerPlugin(useGSAP, ScrollTrigger);

const PROVIDERS = [
  "OpenRouter",
  "Groq",
  "Gemini AI Studio",
  "Cerebras",
  "Mistral",
  "Transformers.js",
  "Tesseract OCR",
  "WebCrypto AES-GCM",
];

export function LandingPage() {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const progressRef = useRef<HTMLDivElement | null>(null);
  const [previewTab, setPreviewTab] = useState<"overview" | "exam" | "vault">("overview");
  const [top3Hit, setTop3Hit] = useState(94.4);
  const [ocrRecall, setOcrRecall] = useState(96.4);
  const [barWidth, setBarWidth] = useState(75);

  useEffect(() => {
    const lenis = new Lenis({
      duration: 1.05,
      easing: (t) => Math.min(1, 1.001 - Math.pow(2, -10 * t)),
      smoothWheel: true,
    });

    const updateProgress = () => {
      const el = progressRef.current;
      if (!el) return;
      const scrollTop = window.scrollY || document.documentElement.scrollTop;
      const docHeight = document.documentElement.scrollHeight - window.innerHeight;
      const pct = docHeight > 0 ? Math.min(1, Math.max(0, scrollTop / docHeight)) : 0;
      el.style.transform = `scaleX(${pct})`;
    };

    lenis.on("scroll", () => {
      ScrollTrigger.update();
      updateProgress();
    });
    window.addEventListener("scroll", updateProgress, { passive: true });
    updateProgress();

    const tick = (time: number) => {
      lenis.raf(time * 1000);
    };
    gsap.ticker.add(tick);
    gsap.ticker.lagSmoothing(0);
    ScrollTrigger.refresh();

    return () => {
      window.removeEventListener("scroll", updateProgress);
      gsap.ticker.remove(tick);
      lenis.destroy();
    };
  }, []);

  useGSAP(
    () => {
      // Hero entrance stagger (always plays smoothly on load)
      gsap.fromTo(
        "[data-hero-enter]",
        { y: 26, opacity: 0 },
        {
          y: 0,
          opacity: 1,
          duration: 0.78,
          stagger: 0.09,
          ease: "power3.out",
          clearProps: "transform,opacity",
        }
      );

      // Showcase frame lift + subtle scale scrub
      gsap.fromTo(
        "[data-showcase-frame]",
        { y: 34, opacity: 0.92, scale: 0.972 },
        {
          y: 0,
          opacity: 1,
          scale: 1,
          ease: "power2.out",
          scrollTrigger: {
            trigger: "[data-showcase-frame]",
            start: "top 95%",
            end: "top 38%",
            scrub: 0.65,
          },
        }
      );

      // Section headers gentle entrance
      rootRef.current?.querySelectorAll("[data-section-head]").forEach((el) => {
        gsap.fromTo(
          el,
          { y: 22, opacity: 0 },
          {
            y: 0,
            opacity: 1,
            duration: 0.65,
            ease: "power2.out",
            clearProps: "transform,opacity",
            scrollTrigger: {
              trigger: el,
              start: "top 90%",
              once: true,
            },
          }
        );
      });

      const revealGroup = (triggerSelector: string, itemSelector: string, yOffset = 26) => {
        const triggerEl = rootRef.current?.querySelector(triggerSelector);
        const items = rootRef.current?.querySelectorAll(itemSelector);
        if (!triggerEl || !items?.length) return;

        const rect = triggerEl.getBoundingClientRect();
        if (rect.top <= window.innerHeight * 0.92) {
          gsap.fromTo(
            items,
            { y: yOffset, opacity: 0 },
            {
              y: 0,
              opacity: 1,
              duration: 0.62,
              stagger: 0.1,
              ease: "power3.out",
              clearProps: "transform,opacity",
            }
          );
          return;
        }

        gsap.set(items, { y: yOffset, opacity: 0 });
        ScrollTrigger.create({
          trigger: triggerEl,
          start: "top 90%",
          once: true,
          onEnter: () => {
            gsap.to(items, {
              y: 0,
              opacity: 1,
              duration: 0.68,
              stagger: 0.11,
              ease: "power3.out",
              clearProps: "transform,opacity",
            });
          },
        });
      };

      revealGroup("[data-bento-grid]", "[data-bento-card]", 28);
      revealGroup("[data-split-grid]", "[data-split-panel]", 30);
      revealGroup("[data-statement-grid]", "[data-statement-card]", 24);
      revealGroup("[data-security-grid]", "[data-security-item]", 22);
      revealGroup("[data-cta-section]", "[data-cta-item]", 22);

      // Animate syllabus bar & metric counters when split grid enters view
      const splitEl = rootRef.current?.querySelector("[data-split-grid]");
      if (splitEl) {
        const state = { hit: 0, ocr: 0, bar: 0 };
        ScrollTrigger.create({
          trigger: splitEl,
          start: "top 85%",
          once: true,
          onEnter: () => {
            gsap.to(state, {
              hit: 94.4,
              ocr: 96.4,
              bar: 75,
              duration: 1.25,
              ease: "power3.out",
              onUpdate: () => {
                setTop3Hit(Number(state.hit.toFixed(1)));
                setOcrRecall(Number(state.ocr.toFixed(1)));
                setBarWidth(Math.round(state.bar));
              },
            });
          },
        });
      }

      if (typeof document !== "undefined" && document.fonts?.ready) {
        void document.fonts.ready.then(() => ScrollTrigger.refresh());
      }
      const timer = window.setTimeout(() => ScrollTrigger.refresh(), 350);
      return () => window.clearTimeout(timer);
    },
    { scope: rootRef }
  );

  return (
    <div ref={rootRef} className="min-h-screen bg-[#08090a] text-[#f7f8f8]">
      {/* Sticky Minimal Navigation */}
      <header className="sticky top-0 z-40 border-b border-white/[0.06] bg-[#08090a]/90 backdrop-blur-md">
        <div
          ref={progressRef}
          aria-hidden="true"
          className="h-[1.5px] w-full origin-left bg-[#c97856]/80"
          style={{ transform: "scaleX(0)" }}
        />
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-5 sm:px-8">
          <Link href="/" className="flex items-center gap-2.5">
            <span className="flex h-7 w-7 items-center justify-center rounded-md border border-white/[0.12] bg-[#121316] text-[#f7f8f8]">
              <Zap className="h-3.5 w-3.5" />
            </span>
            <span className="text-sm font-semibold tracking-tight text-[#f7f8f8]">
              Keydeck
            </span>
            <span className="hidden rounded border border-white/[0.08] bg-[#121316] px-1.5 py-0.5 font-mono text-[10px] text-[#696f7a] sm:inline-block">
              keydeck.cv
            </span>
          </Link>

          <nav className="hidden items-center gap-7 text-[13px] text-[#8a8f98] md:flex">
            <a href="#capabilities" className="transition hover:text-[#f7f8f8]">
              Capabilities
            </a>
            <a href="#router" className="transition hover:text-[#f7f8f8]">
              Smart Router
            </a>
            <a href="#rag" className="transition hover:text-[#f7f8f8]">
              Study RAG
            </a>
            <a href="#security" className="transition hover:text-[#f7f8f8]">
              Security
            </a>
            <a
              href="https://github.com/ARJUNkathayat"
              target="_blank"
              rel="noreferrer"
              className="transition hover:text-[#f7f8f8]"
            >
              GitHub ↗
            </a>
          </nav>

          <div className="flex items-center gap-2.5">
            <Link
              href="/chat"
              className="hidden rounded-lg px-3 py-1.5 text-[13px] text-[#8a8f98] transition hover:text-[#f7f8f8] sm:inline-block"
            >
              Key Vault
            </Link>
            <Link
              href="/chat"
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#f7f8f8] px-3.5 py-1.5 text-[13px] font-medium text-[#08090a] transition hover:bg-white"
            >
              Open Workspace
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        </div>
      </header>

      {/* Hero Section */}
      <section className="relative overflow-hidden">
        <div
          aria-hidden="true"
          className="kd-hero-ambient pointer-events-none absolute -top-24 left-1/2 h-[380px] w-[720px] -translate-x-1/2 rounded-full bg-[#c97856]/[0.06] blur-[110px]"
        />
        <div className="relative mx-auto max-w-6xl px-5 pt-16 pb-12 sm:px-8 sm:pt-24 sm:pb-16">
        <div className="flex flex-col justify-between gap-8 lg:flex-row lg:items-end">
          <div className="max-w-2xl space-y-5">
            <div
              data-hero-enter
              className="inline-flex items-center gap-2 rounded-full border border-white/[0.09] bg-[#121316] px-3 py-1 text-[11.5px] font-medium text-[#a3a8b3]"
            >
              <span className="kd-pulse-dot h-1.5 w-1.5 rounded-full bg-[#7fa68c]" />
              Local-first AI workspace · Zero server key storage
            </div>

            <h1
              data-hero-enter
              className="text-4xl font-medium tracking-[-0.03em] text-[#f7f8f8] sm:text-5xl lg:text-[56px] lg:leading-[1.06]"
            >
              Where your free keys power focused study.
            </h1>

            <p
              data-hero-enter
              className="max-w-xl text-base leading-relaxed text-[#8a8f98] sm:text-[17px]"
            >
              Bring your own API keys for Groq, OpenRouter, Gemini, Cerebras, and
              Mistral. Automatic 429 failover, 100-slide PPT/PDF grounding, and
              encrypted browser storage in one calm interface.
            </p>

            <div data-hero-enter className="flex flex-wrap items-center gap-3 pt-1">
              <Link
                href="/chat"
                className="inline-flex items-center gap-2 rounded-lg bg-[#f7f8f8] px-4 py-2.5 text-sm font-medium text-[#08090a] transition hover:bg-white"
              >
                Launch Workspace
                <ArrowRight className="h-4 w-4" />
              </Link>
              <a
                href="#capabilities"
                className="inline-flex items-center gap-2 rounded-lg border border-white/[0.1] bg-[#121316] px-4 py-2.5 text-sm font-medium text-[#d2d5dc] transition hover:border-white/[0.18] hover:text-white"
              >
                Explore Architecture
              </a>
            </div>
          </div>

          <div
            data-hero-enter
            className="hidden shrink-0 text-right font-mono text-[11.5px] text-[#696f7a] lg:block"
          >
            <div>AES-GCM-256 · PBKDF2 600k</div>
            <div className="mt-1">0.65 Cosine / 0.35 BM25 Hybrid RAG</div>
          </div>
        </div>

        {/* Live Product Showcase Frame (Modeled after Reference Image 1) */}
        <div
          data-showcase-frame
          className="mt-12 overflow-hidden rounded-2xl border border-white/[0.1] bg-[#0b0c0e]"
        >
          <div className="grid min-h-[430px] md:grid-cols-[220px_1fr]">
            {/* Frame Sidebar */}
            <div className="hidden flex-col justify-between border-r border-white/[0.07] bg-[#0d0e11] p-3 md:flex">
              <div className="space-y-4">
                <div className="flex items-center justify-between px-1.5">
                  <span className="text-xs font-semibold text-[#f7f8f8]">
                    Workspace
                  </span>
                  <span className="flex h-5 w-5 items-center justify-center rounded border border-white/[0.1] bg-[#15161a] text-[#8a8f98]">
                    <Plus className="h-3 w-3" />
                  </span>
                </div>

                <div className="space-y-1">
                  <div className="px-1.5 text-[10px] font-medium uppercase tracking-wider text-[#5e646e]">
                    Study Files
                  </div>
                  <div className="flex items-center gap-2 rounded-md border border-white/[0.07] bg-white/[0.05] px-2 py-1.5 text-xs text-[#f7f8f8]">
                    <BookOpen className="h-3.5 w-3.5 text-[#c97856]" />
                    <span className="truncate">NLP_Unit4_Sequence.pptx</span>
                  </div>
                  <div className="flex items-center gap-2 rounded-md px-2 py-1.5 text-xs text-[#8a8f98]">
                    <FileText className="h-3.5 w-3.5 text-[#5e646e]" />
                    <span className="truncate">Computer_Vision.pdf</span>
                  </div>
                </div>

                <div className="space-y-1">
                  <div className="px-1.5 text-[10px] font-medium uppercase tracking-wider text-[#5e646e]">
                    History
                  </div>
                  <div className="rounded-md px-2 py-1.5 text-xs text-[#8a8f98]">
                    LSTM vs GRU Gates
                  </div>
                  <div className="rounded-md px-2 py-1.5 text-xs text-[#8a8f98]">
                    Attention &amp; Transformers
                  </div>
                </div>
              </div>

              <div className="rounded-lg border border-white/[0.07] bg-[#121316] px-2.5 py-2 text-[11px]">
                <div className="font-medium text-[#f7f8f8]">Browser Key Vault</div>
                <div className="text-[#696f7a]">4 active keys · Encrypted</div>
              </div>
            </div>

            {/* Frame Main Canvas */}
            <div className="relative flex flex-col justify-between bg-[#08090a]">
              {/* Top Breadcrumb + Mode Pills */}
              <div>
                <div className="flex items-center justify-between border-b border-white/[0.06] px-4 py-2.5 text-xs">
                  <div className="flex items-center gap-2 text-[#8a8f98]">
                    <span>Workspace</span>
                    <span>›</span>
                    <span className="font-medium text-[#f7f8f8]">
                      NLP Unit 4 — Exam Revision
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="rounded-md border border-[#7fa68c]/30 bg-[#7fa68c]/10 px-2 py-0.5 text-[10.5px] font-medium text-[#95b6a0]">
                      PPT-Only ON
                    </span>
                    <span className="rounded-md border border-white/[0.08] bg-[#121316] px-2 py-0.5 text-[10.5px] text-[#8a8f98]">
                      Keys 4
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-1 border-b border-white/[0.06] px-4 py-2 text-xs">
                  {(
                    [
                      { id: "overview", label: "Grounded Chat" },
                      { id: "exam", label: "Exam POV" },
                      { id: "vault", label: "Failover Trace" },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setPreviewTab(tab.id)}
                      className={`cursor-pointer rounded-md px-2.5 py-1 text-xs font-medium transition ${
                        previewTab === tab.id
                          ? "border border-white/[0.1] bg-[#16171b] text-[#f7f8f8]"
                          : "text-[#8a8f98] hover:text-[#f7f8f8]"
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                {/* Live Content Switcher */}
                <div key={previewTab} className="kd-fade-up mx-auto max-w-2xl space-y-3 p-5 sm:p-6">
                  {previewTab === "overview" && (
                    <>
                      <div className="flex items-center gap-2.5">
                        <span className="flex h-7 w-7 items-center justify-center rounded-md border border-white/[0.09] bg-[#141518] text-[#c97856]">
                          <BookOpen className="h-3.5 w-3.5" />
                        </span>
                        <div>
                          <div className="text-sm font-semibold text-[#f7f8f8]">
                            Sequence Models &amp; Gated Recurrence
                          </div>
                          <div className="text-[11px] text-[#696f7a]">
                            Indexed 176 slides · Verified against retrieved chunks
                          </div>
                        </div>
                      </div>
                      <p className="text-[13.5px] leading-relaxed text-[#c6cad2]">
                        LSTMs resolve vanishing gradients using an additive cell
                        state regulated by the{" "}
                        <span className="text-[#f7f8f8]">forget gate</span>,{" "}
                        <span className="text-[#f7f8f8]">input gate</span>, and{" "}
                        <span className="text-[#f7f8f8]">output gate</span>.
                        GRUs simplify this architecture into reset and update
                        gates without a separate cell state [Slide 48].
                      </p>
                      <div className="flex flex-wrap items-center gap-2 pt-1 text-[11px]">
                        <span className="rounded-md border border-white/[0.09] bg-[#121316] px-2 py-0.5 text-[#a3a8b3]">
                          NLP_Unit4_Sequence · Slide 48
                        </span>
                        <span className="rounded-md border border-white/[0.09] bg-[#121316] px-2 py-0.5 text-[#a3a8b3]">
                          NLP_Unit4_Sequence · Slide 72
                        </span>
                        <span className="rounded-md border border-white/[0.07] bg-[#121316] px-2 py-0.5 font-mono text-[10.5px] text-[#8a8f98]">
                          groq / llama-4-scout · 284ms
                        </span>
                      </div>
                    </>
                  )}

                  {previewTab === "exam" && (
                    <div className="space-y-2.5 text-[13px]">
                      <div className="font-semibold text-[#f7f8f8]">
                        5-Mark Exam Answer Structure
                      </div>
                      <ul className="list-disc space-y-1.5 pl-4 text-[#b8bcc4]">
                        <li>
                          <strong className="text-[#f7f8f8]">Core Distinction:</strong>{" "}
                          LSTM separates hidden state <code className="font-mono text-xs">h_t</code> and cell state{" "}
                          <code className="font-mono text-xs">c_t</code>; GRU merges both.
                        </li>
                        <li>
                          <strong className="text-[#f7f8f8]">Parameter Count:</strong>{" "}
                          GRU uses ~25% fewer parameters and trains faster on smaller datasets [Slide 72].
                        </li>
                        <li>
                          <strong className="text-[#f7f8f8]">Visual Note Ready:</strong>{" "}
                          Mermaid gate flowchart exportable as PNG for offline revision.
                        </li>
                      </ul>
                    </div>
                  )}

                  {previewTab === "vault" && (
                    <div className="space-y-2 rounded-xl border border-white/[0.08] bg-[#111215] p-3.5 font-mono text-xs">
                      <div className="text-[#8a8f98]">Smart Router Failover Trace</div>
                      <div className="text-[#d4a756]">
                        1. openrouter (gemma-4-26b:free) → 429 upstream → per-model cooldown
                      </div>
                      <div className="text-[#95b6a0]">
                        2. openrouter (openrouter/free) → 200 OK · 312ms · Key preserved
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Floating Command Composer Preview */}
              <div className="p-4 pt-0">
                <div className="mx-auto max-w-2xl rounded-xl border border-white/[0.11] bg-[#111215] p-3">
                  <div className="text-xs text-[#696f7a]">
                    Ask about your attached slides, paste notes, or trigger Exam POV...
                  </div>
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.06] pt-2.5 text-[11px]">
                    <div className="flex flex-wrap items-center gap-1.5 text-[#8a8f98]">
                      <span className="rounded border border-white/[0.09] bg-[#17181c] px-2 py-0.5 text-[#f7f8f8]">
                        Smart Router (Auto)
                      </span>
                      <span className="rounded border border-white/[0.08] bg-[#16171a] px-2 py-0.5">
                        Exam POV
                      </span>
                      <span className="rounded border border-white/[0.08] bg-[#16171a] px-2 py-0.5">
                        Quality 2x
                      </span>
                    </div>
                    <span className="flex h-6 w-6 items-center justify-center rounded-md bg-[#f7f8f8] text-[#08090a]">
                      <Send className="h-3 w-3" />
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
        </div>
      </section>

      {/* Supported Providers & Local Engines Marquee */}
      <section className="overflow-hidden border-y border-white/[0.06] bg-[#0a0b0d] py-6">
        <div className="mx-auto mb-3 max-w-6xl px-5 text-center text-[11px] font-medium uppercase tracking-[0.14em] text-[#5e646e] sm:px-8">
          Works seamlessly with free API tiers &amp; browser-native AI
        </div>
        <div className="kd-marquee-wrap relative w-full overflow-hidden">
          <div className="kd-marquee-track items-center gap-10 whitespace-nowrap text-xs font-medium text-[#9da2ac]">
            {[...PROVIDERS, ...PROVIDERS].map((p, i) => (
              <span
                key={`${p}-${i}`}
                className="inline-flex items-center gap-2.5 px-2 transition hover:text-[#f7f8f8]"
              >
                <span className="h-1 w-1 rounded-full bg-[#c97856]/70" />
                {p}
              </span>
            ))}
          </div>
        </div>
      </section>

      {/* Section 1: Capabilities Bento Grid */}
      <section id="capabilities" className="mx-auto max-w-6xl px-5 py-20 sm:px-8 sm:py-24">
        <div id="router" data-section-head className="max-w-2xl space-y-3">
          <h2 className="text-3xl font-medium tracking-[-0.025em] text-[#f7f8f8] sm:text-4xl">
            Built for zero-loss studying on free tiers
          </h2>
          <p className="text-sm leading-relaxed text-[#8a8f98] sm:text-base">
            Free LLM endpoints drop connections, hit 429 rate limits, and forget
            100-slide decks mid-session. Every layer here is engineered to prevent that.
          </p>
        </div>

        <div
          data-bento-grid
          className="mt-10 grid gap-4 md:grid-cols-3"
        >
          <div
            data-bento-card
            className="kd-card-hover flex flex-col justify-between rounded-xl border border-white/[0.08] bg-[#0d0e11] p-5"
          >
            <div className="space-y-3 rounded-lg border border-white/[0.06] bg-[#08090a] p-3.5 font-mono text-[11px]">
              <div className="flex items-center justify-between text-[#8a8f98]">
                <span>Route Queue</span>
                <RefreshCw className="kd-spin-slow h-3.5 w-3.5 text-[#c97856]" />
              </div>
              <div className="space-y-1.5">
                <div className="flex justify-between text-[#d4a756]">
                  <span>openrouter / gemma-4</span>
                  <span>429 skip</span>
                </div>
                <div className="flex justify-between text-[#95b6a0]">
                  <span>openrouter / free</span>
                  <span>200 OK</span>
                </div>
                <div className="flex justify-between text-[#696f7a]">
                  <span>groq / allam-2-7b</span>
                  <span>standby</span>
                </div>
              </div>
            </div>
            <div className="mt-5 space-y-1.5">
              <h3 className="text-base font-medium text-[#f7f8f8]">
                Per-Model 429 Failover
              </h3>
              <p className="text-xs leading-relaxed text-[#8a8f98]">
                Rotates across your keys and free models automatically without
                losing chat context or burning healthy routes.
              </p>
            </div>
          </div>

          <div
            data-bento-card
            className="flex flex-col justify-between rounded-xl border border-white/[0.08] bg-[#0d0e11] p-5 transition duration-200 hover:-translate-y-0.5 hover:border-white/[0.16]"
          >
            <div className="space-y-2.5 rounded-lg border border-white/[0.06] bg-[#08090a] p-3.5">
              <div className="flex items-center justify-between text-[11px] text-[#8a8f98]">
                <span>Verified Chunks</span>
                <ShieldCheck className="h-3.5 w-3.5 text-[#7fa68c]" />
              </div>
              <div className="text-xs text-[#d6d9df]">
                &ldquo;Minimum Cut separates graph vertices by minimizing edge weight...&rdquo;
              </div>
              <div className="flex gap-1.5 text-[10px]">
                <span className="rounded border border-white/[0.09] bg-[#141518] px-2 py-0.5 text-[#a3a8b3]">
                  Slide 116 · Verified
                </span>
                <span className="rounded border border-white/[0.09] bg-[#141518] px-2 py-0.5 text-[#a3a8b3]">
                  0.65 / 0.35 Hybrid
                </span>
              </div>
            </div>
            <div className="mt-5 space-y-1.5">
              <h3 className="text-base font-medium text-[#f7f8f8]">
                100-Slide Verified RAG
              </h3>
              <p className="text-xs leading-relaxed text-[#8a8f98]">
                Parses PPTX tables, grouped shapes, multi-column PDFs, and
                scanned slides locally, then fuzzy-verifies every citation.
              </p>
            </div>
          </div>

          <div
            data-bento-card
            className="flex flex-col justify-between rounded-xl border border-white/[0.08] bg-[#0d0e11] p-5 transition duration-200 hover:-translate-y-0.5 hover:border-white/[0.16]"
          >
            <div className="space-y-2.5 rounded-lg border border-white/[0.06] bg-[#08090a] p-3.5 font-mono text-[11px]">
              <div className="flex items-center justify-between text-[#8a8f98]">
                <span>vault_backup_v1.byok</span>
                <Lock className="h-3.5 w-3.5 text-[#d4a756]" />
              </div>
              <div className="text-[#a3a8b3]">
                PBKDF2-SHA256 · 600,000 iter
              </div>
              <div className="flex items-center gap-1.5 text-[#95b6a0]">
                <Check className="h-3 w-3" />
                <span>Keys never persisted on server</span>
              </div>
            </div>
            <div className="mt-5 space-y-1.5">
              <h3 className="text-base font-medium text-[#f7f8f8]">
                Encrypted IndexedDB Vault
              </h3>
              <p className="text-xs leading-relaxed text-[#8a8f98]">
                WebCrypto AES-GCM key wrapping with optional master passphrase
                and portable encrypted <code className="font-mono">.byok</code> backups.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Section 2: Split Architecture Showcase */}
      <section id="rag" className="border-t border-white/[0.06] py-20 sm:py-24">
        <div className="mx-auto max-w-6xl px-5 sm:px-8">
          <div className="max-w-2xl space-y-3" data-section-head>
            <h2 className="text-3xl font-medium tracking-[-0.025em] text-[#f7f8f8] sm:text-4xl">
              Exam-POV study modes &amp; visual notes
            </h2>
            <p className="text-sm leading-relaxed text-[#8a8f98] sm:text-base">
              Turn dense lecture decks into structured exam answers, 2-pass verified
              explanations, and downloadable PNG mind-map diagrams without paying for
              external APIs.
            </p>
          </div>

          <div
            data-split-grid
            className="mt-10 grid gap-5 lg:grid-cols-2"
          >
            <div
              data-split-panel
              className="rounded-xl border border-white/[0.08] bg-[#0d0e11] p-6"
            >
              <div className="mb-4 flex items-center justify-between">
                <span className="inline-flex items-center gap-2 text-xs font-medium text-[#f7f8f8]">
                  <GraduationCap className="h-4 w-4 text-[#c97856]" />
                  Syllabus Progress &amp; Token-Safe Splitter
                </span>
                <span className="font-mono text-xs text-[#8a8f98]">3.5k / 6.5k</span>
              </div>
              <div className="space-y-3 rounded-lg border border-white/[0.07] bg-[#08090a] p-4 text-xs">
                <div className="flex items-center justify-between text-[#d6d9df]">
                  <span>Slides 1–25 Covered</span>
                  <span className="font-mono text-[#95b6a0]">100%</span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
                  <div
                    className="h-full bg-[#f7f8f8] transition-[width] duration-150"
                    style={{ width: `${barWidth}%` }}
                  />
                </div>
                <div className="grid grid-cols-2 gap-2 pt-1 text-[11px] text-[#8a8f98]">
                  <div className="rounded border border-white/[0.07] bg-[#121316] p-2.5">
                    Part 1: Slides 1–18 (~3.4k tok)
                  </div>
                  <div className="rounded border border-white/[0.07] bg-[#121316] p-2.5">
                    Part 2: Slides 19–37 (~3.5k tok)
                  </div>
                </div>
              </div>
            </div>

            <div
              data-split-panel
              className="rounded-xl border border-white/[0.08] bg-[#0d0e11] p-6"
            >
              <div className="mb-4 flex items-center justify-between">
                <span className="inline-flex items-center gap-2 text-xs font-medium text-[#f7f8f8]">
                  <Layers className="h-4 w-4 text-[#c97856]" />
                  In-Browser Embeddings + Quality 2x
                </span>
                <span className="font-mono text-xs text-[#8a8f98]">all-MiniLM-L6-v2</span>
              </div>
              <div className="space-y-3 rounded-lg border border-white/[0.07] bg-[#08090a] p-4 text-xs">
                <div className="flex items-center justify-between text-[#d6d9df]">
                  <span>Pass 1/2 Draft → Pass 2/2 Critique</span>
                  <span className="font-mono text-[#a3a8b3]">2x Refine</span>
                </div>
                <div className="grid grid-cols-3 gap-2 font-mono text-[11px]">
                  <div className="rounded border border-white/[0.07] bg-[#121316] p-2.5 text-center">
                    <div className="text-[#f7f8f8]">{top3Hit.toFixed(1)}%</div>
                    <div className="text-[10px] text-[#696f7a]">Top-3 Hit</div>
                  </div>
                  <div className="rounded border border-white/[0.07] bg-[#121316] p-2.5 text-center">
                    <div className="text-[#f7f8f8]">{ocrRecall.toFixed(1)}%</div>
                    <div className="text-[10px] text-[#696f7a]">OCR Recall</div>
                  </div>
                  <div className="rounded border border-white/[0.07] bg-[#121316] p-2.5 text-center">
                    <div className="text-[#f7f8f8]">$0.00</div>
                    <div className="text-[10px] text-[#696f7a]">Infra Cost</div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Section 3: High-Contrast Editorial Cards (Modeled on Reference Image 2, zero neon) */}
      <section className="mx-auto max-w-6xl px-5 pb-20 sm:px-8">
        <div
          data-statement-grid
          className="grid gap-4 md:grid-cols-2"
        >
          <div
            data-statement-card
            className="flex min-h-[240px] flex-col justify-between rounded-2xl bg-[#f4f4f2] p-7 text-[#08090a] transition duration-200 hover:-translate-y-0.5"
          >
            <p className="text-xl font-medium leading-snug tracking-[-0.02em] sm:text-2xl">
              &ldquo;Upload a 150-slide deck once. Switch providers mid-session
              whenever a free tier throttles, and never lose your place.&rdquo;
            </p>
            <div className="flex items-center justify-between pt-6 text-xs font-medium text-[#4a4d54]">
              <span>Zero-Loss Provider Handoff</span>
              <Sparkles className="h-4 w-4 text-[#08090a]" />
            </div>
          </div>

          <div
            data-statement-card
            className="flex min-h-[240px] flex-col justify-between rounded-2xl bg-[#e7e2d8] p-7 text-[#08090a] transition duration-200 hover:-translate-y-0.5"
          >
            <p className="text-xl font-medium leading-snug tracking-[-0.02em] sm:text-2xl">
              &ldquo;Every answer in PPT-Only mode is grounded strictly in your
              slides and checked against retrieved chunks before it renders.&rdquo;
            </p>
            <div className="flex items-center justify-between pt-6 text-xs font-medium text-[#4a4d54]">
              <span>Verified Slide Citations</span>
              <ShieldCheck className="h-4 w-4 text-[#08090a]" />
            </div>
          </div>
        </div>
      </section>

      {/* Section 4: Security Guarantees */}
      <section id="security" className="border-t border-white/[0.06] py-20 sm:py-24">
        <div className="mx-auto max-w-6xl px-5 sm:px-8">
          <h2 className="text-2xl font-medium tracking-[-0.02em] text-[#f7f8f8] sm:text-3xl">
            Built on verifiable local-first guarantees
          </h2>

          <div
            data-security-grid
            className="mt-10 grid gap-6 md:grid-cols-3"
          >
            <div data-security-item className="space-y-2 border-t border-white/[0.08] pt-5">
              <div className="flex items-center gap-2 text-sm font-medium text-[#f7f8f8]">
                <KeyRound className="h-4 w-4 text-[#c97856]" />
                Zero-Log Edge Proxy
              </div>
              <p className="text-xs leading-relaxed text-[#8a8f98]">
                Keys pass strictly via <code className="font-mono">x-byok-key</code>{" "}
                headers per request. Error sanitizers strip tokens before any
                client response.
              </p>
            </div>

            <div data-security-item className="space-y-2 border-t border-white/[0.08] pt-5">
              <div className="flex items-center gap-2 text-sm font-medium text-[#f7f8f8]">
                <Lock className="h-4 w-4 text-[#c97856]" />
                600k-Iteration Vault
              </div>
              <p className="text-xs leading-relaxed text-[#8a8f98]">
                Keys stay encrypted in browser IndexedDB using AES-GCM and
                PBKDF2-SHA256, with portable encrypted <code className="font-mono">.byok</code>{" "}
                backups.
              </p>
            </div>

            <div data-security-item className="space-y-2 border-t border-white/[0.08] pt-5">
              <div className="flex items-center gap-2 text-sm font-medium text-[#f7f8f8]">
                <ShieldCheck className="h-4 w-4 text-[#c97856]" />
                Rate-Limited Endpoints
              </div>
              <p className="text-xs leading-relaxed text-[#8a8f98]">
                Stateless route handlers enforce IP sliding-window limits with
                clean <code className="font-mono">429 Retry-After</code> headers.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Final CTA */}
      <section data-cta-section className="border-t border-white/[0.06] py-20 text-center sm:py-24">
        <div className="mx-auto max-w-xl px-5">
          <h2 data-cta-item className="text-3xl font-medium tracking-[-0.03em] text-[#f7f8f8] sm:text-4xl">
            Built for free tiers.
            <br />
            Ready today.
          </h2>
          <div data-cta-item className="mt-6 flex items-center justify-center gap-3">
            <Link
              href="/chat"
              className="inline-flex items-center gap-2 rounded-lg bg-[#f7f8f8] px-5 py-2.5 text-sm font-medium text-[#08090a] transition hover:bg-white"
            >
              Open Workspace
              <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
        </div>
      </section>

      {/* Clean Footer */}
      <footer className="border-t border-white/[0.06] py-10 text-xs text-[#696f7a]">
        <div className="mx-auto flex max-w-6xl flex-col justify-between gap-4 px-5 sm:flex-row sm:items-center sm:px-8">
          <div className="flex items-center gap-2 text-[#a3a8b3]">
            <Zap className="h-3.5 w-3.5 text-[#c97856]" />
            <span className="font-medium text-[#f7f8f8]">Keydeck</span>
            <span className="font-mono text-[#696f7a]">keydeck.cv</span>
            <span className="text-[#5e646e]">· Local-First Study Studio</span>
          </div>
          <div className="flex flex-wrap gap-5">
            <Link href="/chat" className="hover:text-[#f7f8f8]">
              Workspace
            </Link>
            <a href="#capabilities" className="hover:text-[#f7f8f8]">
              Capabilities
            </a>
            <a href="#rag" className="hover:text-[#f7f8f8]">
              Study RAG
            </a>
            <a href="#security" className="hover:text-[#f7f8f8]">
              Security
            </a>
            <Link href="/admin" className="hover:text-[#f7f8f8]">
              Admin
            </Link>
            <a
              href="https://github.com/ARJUNkathayat"
              target="_blank"
              rel="noreferrer"
              className="hover:text-[#f7f8f8]"
            >
              GitHub ↗
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}
