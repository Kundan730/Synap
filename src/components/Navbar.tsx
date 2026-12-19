"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { ArrowRight, Eye, EyeOff, Loader2, LogOut, Menu, User, X } from "lucide-react";
import Logo from "./Logo";
import { ensureAuthSession, type ClientAuthUser } from "@/lib/clientAuth";

const NAV_LINKS = [
  { label: "Features", href: "/#features" },
  { label: "How It Works", href: "/#how-it-works" },
  { label: "Upload", href: "/upload" },
  { label: "Dashboard", href: "/dashboard" },
  { label: "Analytics", href: "/analytics" },
];

export default function Navbar() {
  const [scrolled, setScrolled] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [user, setUser] = useState<ClientAuthUser | null>(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authMode, setAuthMode] = useState<"login" | "register">("login");
  const [nameInput, setNameInput] = useState("");
  const [emailInput, setEmailInput] = useState("");
  const [passwordInput, setPasswordInput] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 20);
    const raf = requestAnimationFrame(onScroll);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("scroll", onScroll);
    };
  }, []);

  useEffect(() => {
    let active = true;
    void ensureAuthSession().then((u) => {
      if (active) setUser(u);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!authModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setAuthModalOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [authModalOpen]);

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthBusy(true);
    try {
      const endpoint = authMode === "register" ? "/api/auth/register" : "/api/auth/login";
      const res = await fetch(endpoint, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: emailInput.trim(),
          password: passwordInput,
          ...(authMode === "register" ? { name: nameInput.trim() } : {}),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        user?: ClientAuthUser;
        error?: string;
      };
      if (!res.ok) {
        setAuthError(data.error || "Unable to complete sign in. Please try again.");
        return;
      }
      if (data.user) setUser(data.user);
      setAuthModalOpen(false);
      setPasswordInput("");
      setShowPassword(false);
      window.dispatchEvent(new CustomEvent("synap-auth-change"));
    } catch {
      setAuthError("Network error. Please check your connection and try again.");
    } finally {
      setAuthBusy(false);
    }
  };

  const handleLogout = async () => {
    setAuthBusy(true);
    try {
      await fetch("/api/auth/logout", { method: "POST", credentials: "same-origin" });
      const freshGuest = await ensureAuthSession();
      setUser(freshGuest);
      setAuthModalOpen(false);
      window.dispatchEvent(new CustomEvent("synap-auth-change"));
    } finally {
      setAuthBusy(false);
    }
  };

  const initials =
    user && !user.guest && user.name
      ? user.name
          .split(/\s+/)
          .map((p) => p[0])
          .join("")
          .slice(0, 2)
          .toUpperCase()
      : null;

  return (
    <>
      <motion.nav
        initial={{ y: -20, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        transition={{ duration: 0.45 }}
        className={`fixed top-0 left-0 right-0 z-50 transition-all duration-300 border-b ${
          scrolled
            ? "bg-white/88 backdrop-blur-lg border-slate-200/70 shadow-xs"
            : "bg-white/50 backdrop-blur-md border-slate-200/40"
        }`}
      >
        <div className="container flex items-center justify-between gap-4 h-[76px]">
          <Link href="/" className="no-underline group shrink-0">
            <Logo />
          </Link>

          <div className="hidden lg:flex items-center gap-1 min-w-0">
            {NAV_LINKS.map((link) => (
              <Link
                key={link.label}
                href={link.href}
                className="px-3.5 py-2 text-[14px] font-medium rounded-lg transition-colors duration-150 no-underline whitespace-nowrap text-slate-600 hover:text-slate-950 hover:bg-slate-100/80"
              >
                {link.label}
              </Link>
            ))}
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                setAuthError(null);
                setShowPassword(false);
                setAuthModalOpen(true);
              }}
              className="hidden sm:inline-flex items-center gap-2 px-3 py-1.5 h-9 rounded-lg border border-slate-200 bg-white text-[13px] font-medium text-slate-700 hover:border-slate-300 hover:bg-slate-50 hover:text-slate-950 transition-colors cursor-pointer"
              aria-label="Account"
            >
              {initials ? (
                <span className="w-5 h-5 rounded-md bg-slate-900 text-white text-[10px] font-semibold flex items-center justify-center">
                  {initials}
                </span>
              ) : (
                <User className="w-3.5 h-3.5 text-slate-500" />
              )}
              <span className="max-w-[96px] truncate">
                {user && !user.guest ? user.name : "Sign in"}
              </span>
            </button>

            <div className="hidden md:flex">
              <Link href="/session" className="btn-primary text-sm no-underline whitespace-nowrap py-2.5 px-5">
                Start session
                <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            </div>

            <button
              type="button"
              className="lg:hidden flex items-center justify-center w-9 h-9 rounded-lg border border-slate-200 bg-white text-slate-700 cursor-pointer"
              onClick={() => setMobileOpen(!mobileOpen)}
              aria-label="Toggle menu"
            >
              {mobileOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
            </button>
          </div>
        </div>

        <AnimatePresence>
          {mobileOpen && (
            <motion.div
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: "auto", opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ duration: 0.2 }}
              className="lg:hidden overflow-hidden bg-white border-t border-slate-200"
            >
              <div className="container py-3 flex flex-col gap-0.5">
                {NAV_LINKS.map((link) => (
                  <Link
                    key={link.label}
                    href={link.href}
                    className="px-3 py-2.5 text-sm font-medium rounded-lg no-underline text-slate-700 hover:bg-slate-50"
                    onClick={() => setMobileOpen(false)}
                  >
                    {link.label}
                  </Link>
                ))}
                <button
                  type="button"
                  onClick={() => {
                    setMobileOpen(false);
                    setAuthModalOpen(true);
                  }}
                  className="px-3 py-2.5 text-left text-sm font-medium rounded-lg text-slate-900 hover:bg-slate-50 cursor-pointer"
                >
                  {user && !user.guest ? `Account (${user.name})` : "Sign in"}
                </button>
                <Link
                  href="/session"
                  className="btn-primary mt-2 justify-center no-underline text-sm"
                  onClick={() => setMobileOpen(false)}
                >
                  Start session
                  <ArrowRight className="w-4 h-4" />
                </Link>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </motion.nav>

      <AnimatePresence>
        {authModalOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            className="fixed inset-0 z-[100] bg-slate-950/35 backdrop-blur-[3px] flex items-center justify-center p-4"
            onClick={() => setAuthModalOpen(false)}
          >
            <motion.div
              role="dialog"
              aria-modal="true"
              aria-labelledby="synap-auth-title"
              initial={{ opacity: 0, scale: 0.98, y: 6 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.98, y: 6 }}
              transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-[396px] rounded-2xl bg-white border border-slate-200/90 shadow-[0_24px_60px_-15px_rgba(15,23,42,0.22)] overflow-hidden"
            >
              {/* Top header */}
              <div className="px-7 pt-7 pb-5">
                <div className="flex items-start justify-between gap-4">
                  <div className="space-y-3">
                    <Logo iconOnly size="sm" />
                    <div>
                      <h2
                        id="synap-auth-title"
                        className="text-[20px] font-semibold tracking-[-0.02em] text-slate-950 leading-snug"
                      >
                        {user && !user.guest
                          ? "Account"
                          : authMode === "login"
                            ? "Sign in to Synap"
                            : "Create your account"}
                      </h2>
                      <p className="text-[13px] text-slate-500 mt-1 leading-relaxed">
                        {user && !user.guest
                          ? "Signed in and syncing across sessions."
                          : authMode === "login"
                            ? "Welcome back. Enter your email to continue."
                            : "Save your sessions, PDFs, and flashcards in one place."}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setAuthModalOpen(false)}
                    className="p-1.5 -mr-1.5 -mt-1 rounded-lg text-slate-400 hover:text-slate-800 hover:bg-slate-100 transition-colors cursor-pointer"
                    aria-label="Close"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {!(user && !user.guest) && (
                  <div className="flex items-center gap-5 border-b border-slate-200/80 mt-6">
                    {(
                      [
                        { id: "login", label: "Sign in" },
                        { id: "register", label: "Sign up" },
                      ] as const
                    ).map((tab) => {
                      const active = authMode === tab.id;
                      return (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => {
                            setAuthMode(tab.id);
                            setAuthError(null);
                          }}
                          className={`relative pb-2.5 text-[13px] font-medium transition-colors cursor-pointer ${
                            active ? "text-slate-950" : "text-slate-500 hover:text-slate-800"
                          }`}
                        >
                          {tab.label}
                          {active && (
                            <motion.span
                              layoutId="synap-auth-tab-underline"
                              transition={{ type: "spring", stiffness: 520, damping: 38 }}
                              className="absolute inset-x-0 bottom-[-1px] h-[2px] bg-slate-950 rounded-full"
                            />
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Body */}
              <div className="px-7 pb-7">
                {user && !user.guest ? (
                  <div className="space-y-5">
                    <div className="flex items-center gap-3.5 p-3.5 rounded-xl bg-slate-50 border border-slate-200/70">
                      <div className="w-10 h-10 rounded-lg bg-slate-900 text-white text-sm font-semibold flex items-center justify-center shrink-0">
                        {initials || "U"}
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-slate-950 truncate">{user.name}</p>
                        <p className="text-xs text-slate-500 truncate">{user.email}</p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleLogout()}
                      disabled={authBusy}
                      className="w-full h-10 inline-flex items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white text-[13px] font-medium text-slate-700 hover:bg-slate-50 hover:text-rose-600 hover:border-rose-200 transition-colors cursor-pointer disabled:opacity-60"
                    >
                      <LogOut className="w-3.5 h-3.5" /> Sign out
                    </button>
                  </div>
                ) : (
                  <form onSubmit={(e) => void handleAuthSubmit(e)} className="space-y-4">
                    {authMode === "register" && (
                      <div className="space-y-1.5">
                        <label
                          htmlFor="synap-auth-name"
                          className="block text-[12px] font-medium text-slate-700"
                        >
                          Name
                        </label>
                        <input
                          id="synap-auth-name"
                          type="text"
                          autoComplete="name"
                          required
                          maxLength={48}
                          placeholder="Your name"
                          value={nameInput}
                          onChange={(e) => setNameInput(e.target.value)}
                          className="w-full h-10 px-3 rounded-lg border border-slate-200 bg-white text-[13px] text-slate-950 placeholder:text-slate-400 outline-none transition-colors focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10"
                        />
                      </div>
                    )}

                    <div className="space-y-1.5">
                      <label
                        htmlFor="synap-auth-email"
                        className="block text-[12px] font-medium text-slate-700"
                      >
                        Email
                      </label>
                      <input
                        id="synap-auth-email"
                        type="email"
                        autoComplete="email"
                        required
                        placeholder="you@example.com"
                        value={emailInput}
                        onChange={(e) => setEmailInput(e.target.value)}
                        className="w-full h-10 px-3 rounded-lg border border-slate-200 bg-white text-[13px] text-slate-950 placeholder:text-slate-400 outline-none transition-colors focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label
                        htmlFor="synap-auth-password"
                        className="block text-[12px] font-medium text-slate-700"
                      >
                        Password
                      </label>
                      <div className="relative">
                        <input
                          id="synap-auth-password"
                          type={showPassword ? "text" : "password"}
                          autoComplete={
                            authMode === "register" ? "new-password" : "current-password"
                          }
                          required
                          minLength={8}
                          placeholder={authMode === "register" ? "At least 8 characters" : "••••••••"}
                          value={passwordInput}
                          onChange={(e) => setPasswordInput(e.target.value)}
                          className="w-full h-10 pl-3 pr-9 rounded-lg border border-slate-200 bg-white text-[13px] text-slate-950 placeholder:text-slate-400 outline-none transition-colors focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((v) => !v)}
                          aria-label={showPassword ? "Hide password" : "Show password"}
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 transition-colors cursor-pointer"
                        >
                          {showPassword ? (
                            <EyeOff className="w-4 h-4" />
                          ) : (
                            <Eye className="w-4 h-4" />
                          )}
                        </button>
                      </div>
                    </div>

                    {authError && (
                      <div
                        role="alert"
                        className="rounded-lg bg-rose-50/90 border border-rose-200/80 px-3 py-2.5 text-[12px] leading-relaxed text-rose-700"
                      >
                        {authError}
                      </div>
                    )}

                    <button
                      type="submit"
                      disabled={authBusy}
                      className="w-full h-10 mt-1 rounded-lg bg-slate-950 hover:bg-slate-800 active:bg-slate-900 text-white text-[13px] font-medium inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-60"
                    >
                      {authBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                      {authMode === "login" ? "Continue" : "Create account"}
                    </button>

                    <p className="text-[11px] text-center text-slate-400 pt-1">
                      Any current guest sessions transfer to your account automatically.
                    </p>
                  </form>
                )}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
