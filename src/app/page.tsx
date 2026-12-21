"use client";

import Link from "next/link";
import { motion } from "framer-motion";
import {
  ArrowRight,
  Code2,
  FileSearch,
  Layers,
  Mic,
  Monitor,
  PenTool,
} from "lucide-react";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import WorkspacePreview from "@/components/WorkspacePreview";

const CAPABILITIES = [
  {
    icon: Mic,
    title: "Low-latency voice tutoring",
    desc: "Speak naturally with interruption support and live transcripts, or toggle Push-to-Talk (Space) to cut speaker echo.",
  },
  {
    icon: Monitor,
    title: "Study-focused screen & camera",
    desc: "Share your screen or webcam directly. Study Notes mode reads paper, math, and diagrams without guessing portraits.",
  },
  {
    icon: Code2,
    title: "Live split code editor",
    desc: "Edit runnable React, Vue, HTML, JS, or TS with live preview, runtime error detection, and automatic AI fixes.",
  },
  {
    icon: PenTool,
    title: "Plain board & visual modes",
    desc: "Watch Synap draw step-by-step with a live cursor across multi-topic chapters, plus diagrams, graphs, GeoGebra, sims, Manim, and YouTube.",
  },
  {
    icon: FileSearch,
    title: "Searchable PDF context",
    desc: "Upload lecture notes or chapters. Synap extracts concepts, chunks the text, and cites exact passages during live calls.",
  },
  {
    icon: Layers,
    title: "Study cards, PDF & sharing",
    desc: "Export multi-page board PDFs with KaTeX math, download visual study card PNGs, or share a read-only session link.",
  },
];

const WORKFLOW = [
  {
    num: "01",
    title: "Start or resume a room",
    desc: "Launch a blank session, pick a PDF concept, or reopen any saved workspace from your dashboard.",
  },
  {
    num: "02",
    title: "Talk, type, or share your screen",
    desc: "Ask out loud or paste code. Turn on your camera or screen whenever you want visual feedback.",
  },
  {
    num: "03",
    title: "Learn on the live canvas",
    desc: "The tutor opens the right view—code, diagram, graph, or quiz—and updates it as you follow up.",
  },
  {
    num: "04",
    title: "Keep what you learned",
    desc: "Sessions auto-save with board thumbnails. Export Markdown/PDF, download a study card PNG, or share a read-only link.",
  },
];

const COMPARISON = [
  {
    label: "Pace",
    passive: "Fixed video timeline that moves past confusing steps.",
    synap: "Stops, sketches, and re-explains the exact step you question.",
  },
  {
    label: "Practice",
    passive: "Watching code or math solved without touching it.",
    synap: "Editing runnable code, tweaking graphs, and answering live checks.",
  },
  {
    label: "Context",
    passive: "Copying snippets back and forth into a text chat.",
    synap: "Live screen/camera view and indexed PDFs inside one room.",
  },
  {
    label: "Retention",
    passive: "Closing the tab and forgetting key details a week later.",
    synap: "Auto-saved rooms, board thumbnails, PDF/PNG study cards, and share links.",
  },
];

export default function LandingPage() {
  return (
    <div className="bg-white text-slate-950 min-h-screen">
      <Navbar />

      {/* Hero */}
      <section className="pt-[108px] pb-16 md:pt-[124px] md:pb-20 border-b border-slate-200/70">
        <div className="container">
          <div className="max-w-3xl mx-auto text-center">
            <motion.h1
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
              className="text-[42px] sm:text-6xl md:text-[68px] font-bold leading-[1.04] tracking-[-0.035em] text-slate-950"
            >
              Real-Time Visual{" "}
              <span
                className="bg-clip-text text-transparent"
                style={{
                  backgroundImage:
                    "linear-gradient(135deg, #020617 0%, #0F172A 40%, #312E81 100%)",
                }}
              >
                Intelligence
              </span>{" "}
              for Learning
            </motion.h1>

            <motion.p
              initial={{ opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.08, duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
              className="mt-6 text-[17px] md:text-[19px] leading-relaxed text-slate-600 max-w-2xl mx-auto"
            >
              A voice-first workspace where an AI tutor draws diagrams, runs code, plots math,
              reads your PDFs, and sees your screen as you talk.
            </motion.p>

            <motion.div
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.14, duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
              className="mt-9 flex flex-wrap items-center justify-center gap-3"
            >
              <Link
                href="/session"
                className="inline-flex items-center gap-2 h-11 px-6 rounded-full bg-slate-950 hover:bg-slate-800 text-white text-[14px] font-medium no-underline transition-colors"
                style={{ backgroundImage: "var(--gradient-primary)" }}
              >
                Start session
                <ArrowRight className="w-4 h-4" />
              </Link>
              <a
                href="#how-it-works"
                className="inline-flex items-center gap-2 h-11 px-6 rounded-full border border-slate-200 bg-white hover:bg-slate-50 hover:border-slate-300 text-slate-800 text-[14px] font-medium no-underline transition-colors"
              >
                How it works
              </a>
            </motion.div>
          </div>

          {/* Full Interactive Live Session Preview */}
          <motion.div
            initial={{ opacity: 0, y: 24 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.22, duration: 0.6, ease: [0.16, 1, 0.3, 1] }}
            className="mt-10 max-w-[1080px] mx-auto"
          >
            <WorkspacePreview />
          </motion.div>
        </div>
      </section>

      {/* Why live beats passive */}
      <section className="py-20 md:py-24 border-b border-slate-200/70">
        <div className="container max-w-5xl">
          <div className="max-w-xl mb-12">
            <h2 className="text-3xl md:text-4xl font-bold tracking-[-0.025em] text-slate-950">
              Built for working through problems, not just reading answers
            </h2>
          </div>

          <div className="border-t border-slate-200 divide-y divide-slate-200">
            <div className="hidden md:grid grid-cols-[140px_1fr_1fr] gap-6 py-3 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              <span>Area</span>
              <span>Passive study</span>
              <span>With Synap</span>
            </div>
            {COMPARISON.map((row) => (
              <div
                key={row.label}
                className="grid grid-cols-1 md:grid-cols-[140px_1fr_1fr] gap-2 md:gap-6 py-5"
              >
                <div className="text-sm font-semibold text-slate-950">{row.label}</div>
                <div className="text-sm text-slate-500">{row.passive}</div>
                <div className="text-sm font-medium text-slate-900">{row.synap}</div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Capabilities grid */}
      <section id="features" className="py-20 md:py-24 bg-[#fafafa] border-b border-slate-200/70">
        <div className="container max-w-5xl">
          <div className="max-w-xl mb-12">
            <h2 className="text-3xl md:text-4xl font-bold tracking-[-0.025em] text-slate-950">
              Everything inside one live room
            </h2>
            <p className="mt-3 text-[15px] text-slate-600 leading-relaxed">
              Voice, vision, diagrams, code execution, PDF search, and spaced repetition wired
              together without switching tools.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-px bg-slate-200 border border-slate-200 rounded-2xl overflow-hidden">
            {CAPABILITIES.map((cap) => (
              <div key={cap.title} className="bg-white p-7 flex flex-col gap-3">
                <cap.icon className="w-5 h-5 text-slate-900" strokeWidth={1.75} />
                <h3 className="text-[15px] font-semibold text-slate-950 tracking-[-0.01em]">
                  {cap.title}
                </h3>
                <p className="text-[13.5px] leading-relaxed text-slate-600">{cap.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* How it works */}
      <section id="how-it-works" className="py-20 md:py-24 border-b border-slate-200/70">
        <div className="container max-w-5xl">
          <div className="max-w-xl mb-12">
            <h2 className="text-3xl md:text-4xl font-bold tracking-[-0.025em] text-slate-950">
              How a session runs
            </h2>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-8">
            {WORKFLOW.map((step) => (
              <div key={step.num} className="pt-5 border-t border-slate-900/15">
                <span className="text-xs font-mono font-semibold text-slate-400">{step.num}</span>
                <h3 className="mt-3 text-[15px] font-semibold text-slate-950">{step.title}</h3>
                <p className="mt-2 text-[13.5px] leading-relaxed text-slate-600">{step.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Closing CTA */}
      <section className="py-20 md:py-24">
        <div className="container max-w-5xl">
          <div className="rounded-3xl bg-slate-950 text-white px-8 py-14 md:px-14 md:py-16 flex flex-col md:flex-row md:items-end md:justify-between gap-8">
            <div className="max-w-xl">
              <h2 className="text-3xl md:text-4xl font-bold tracking-[-0.025em] leading-tight">
                Try a live session on whatever you are studying today.
              </h2>
              <p className="mt-3 text-[15px] text-slate-400 leading-relaxed">
                Start immediately as a guest, or create an account to keep your board history,
                visual study cards, and share links synced.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3 shrink-0">
              <Link
                href="/session"
                className="inline-flex items-center gap-2 h-11 px-6 rounded-full bg-white text-slate-950 hover:bg-slate-200 text-[14px] font-medium no-underline transition-colors"
              >
                Open workspace
                <ArrowRight className="w-4 h-4" />
              </Link>
              <Link
                href="/dashboard"
                className="inline-flex items-center gap-2 h-11 px-5 rounded-full border border-white/20 text-white hover:bg-white/10 text-[14px] font-medium no-underline transition-colors"
              >
                Dashboard
              </Link>
            </div>
          </div>
        </div>
      </section>

      <Footer />
    </div>
  );
}
