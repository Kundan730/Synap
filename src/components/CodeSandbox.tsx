"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  Code2,
  Copy,
  Eye,
  Loader2,
  Play,
  RefreshCw,
  RotateCcw,
} from "lucide-react";

type ViewSplit = "split" | "code" | "preview";

function buildPreviewDoc(code: string, language: string): string {
  const safeCodeJson = JSON.stringify(code).replace(/<\//g, "<\\/");
  const errBridge = `
<script>
(function(){
  var sent = 0;
  var hadError = false;
  function sendErr(msg, line) {
    hadError = true;
    var text = String(msg || 'Runtime error');
    var box = document.getElementById('__synap_err');
    if (!box) {
      box = document.createElement('pre');
      box.id = '__synap_err';
      box.style.cssText = 'position:fixed;bottom:10px;left:10px;right:10px;margin:0;padding:10px 12px;border-radius:10px;background:rgba(153,27,27,0.94);color:#fff;font:12px/1.4 ui-monospace,monospace;z-index:99999;white-space:pre-wrap;max-height:120px;overflow:auto;';
      document.body.appendChild(box);
    }
    box.textContent = 'Error: ' + text + (line ? ' (line ' + line + ')' : '');
    if (sent < 2 && window.parent && window.parent !== window) {
      sent += 1;
      try {
        window.parent.postMessage({ source: 'synap-sandbox', type: 'RUNTIME_ERROR', message: (text + (line ? ' (line ' + line + ')' : '')).slice(0, 320) }, '*');
      } catch (_e) {}
    }
  }
  window.__synapSendErr = sendErr;
  window.__synapMarkOk = function() {
    setTimeout(function() {
      if (!hadError && window.parent && window.parent !== window) {
        try {
          window.parent.postMessage({ source: 'synap-sandbox', type: 'PREVIEW_OK' }, '*');
        } catch (_e) {}
      }
    }, 450);
  };
  window.onerror = function(msg, _url, line) { sendErr(msg, line); return false; };
  window.addEventListener('unhandledrejection', function(e) {
    var r = e && e.reason;
    sendErr(r && r.message ? r.message : r, 0);
  });
})();
</script>`;

  if (language === "html") {
    const raw = code || "";
    const okPing = '<script>window.addEventListener("load",function(){if(window.__synapMarkOk)window.__synapMarkOk();});</script>';
    if (/<\/body>/i.test(raw)) {
      return raw.replace(/<\/body>/i, () => `${errBridge}\n${okPing}\n</body>`);
    }
    return `<!DOCTYPE html><html><head><meta charset="utf-8" /></head><body>${raw}${errBridge}${okPing}</body></html>`;
  }

  if (language === "react") {
    return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<style>
  html, body, #root { margin: 0; padding: 0; min-height: 100%; font-family: system-ui, -apple-system, sans-serif; background: #ffffff; color: #0f172a; }
</style>
<script src="https://cdnjs.cloudflare.com/ajax/libs/react/18.3.1/umd/react.production.min.js" crossorigin="anonymous"></script>
<script src="https://cdnjs.cloudflare.com/ajax/libs/react-dom/18.3.1/umd/react-dom.production.min.js" crossorigin="anonymous"></script>
<script src="https://cdnjs.cloudflare.com/ajax/libs/babel-standalone/7.26.4/babel.min.js" crossorigin="anonymous"></script>
</head>
<body>
<div id="root"></div>
${errBridge}
<script>
(function(){
  var raw = ${safeCodeJson};
  try {
    if (!window.React || !window.ReactDOM || !window.Babel) {
      throw new Error('Preview runtime CDN failed to load. Check your network connection.');
    }
    // Strip React/CSS/side-effect imports and normalize exports cleanly so Babel never emits CommonJS require().
    var badPkg = raw.match(/^\\s*import\\s+[\\s\\S]*?from\\s+['"](?!react(?:\\/jsx-runtime)?['"])([^'"]+)['"]/m);
    if (badPkg) {
      throw new Error('External import "' + badPkg[1] + '" is not available in the browser sandbox. Use only React hooks and inline SVG/styles.');
    }
    var transformed = raw
      .replace(/^\\s*import\\s+[\\s\\S]*?from\\s+['"]react(?:\\/jsx-runtime)?['"];?\\s*$/gm, '')
      .replace(/^\\s*import\\s+['"][^'"]+\\.css['"];?\\s*$/gm, '')
      .replace(/^\\s*export\\s+default\\s+function\\s+([A-Za-z0-9_]+)/m, 'function $1')
      .replace(/^\\s*export\\s+default\\s+function\\s*\\(/m, 'function __SynapDefault(')
      .replace(/^\\s*export\\s+default\\s+class\\s+([A-Za-z0-9_]+)/m, 'class $1')
      .replace(/^\\s*export\\s+default\\s+/gm, 'const __SynapDefault = ')
      .replace(/^\\s*export\\s+(?=(?:const|let|var|function|class|async\\s+function)\\b)/gm, '');

    var matchFn = raw.match(/export\\s+default\\s+(?:function|class)\\s+([A-Za-z0-9_]+)/);
    var componentExpr = matchFn
      ? matchFn[1]
      : '(typeof __SynapDefault !== "undefined" ? __SynapDefault : (typeof App !== "undefined" ? App : null))';

    var prelude = 'const { useState, useEffect, useMemo, useCallback, useRef, useReducer, useContext, createContext, Fragment } = React;\\n';
    var compiled = window.Babel.transform(
      prelude + transformed + '\\nwindow.__SYNAP_ROOT_COMP = ' + componentExpr + ';',
      { filename: 'App.jsx', presets: ['react', ['env', { modules: false }]] }
    ).code;

    (new Function('React', 'ReactDOM', compiled))(window.React, window.ReactDOM);
    var Comp = window.__SYNAP_ROOT_COMP;
    if (!Comp) throw new Error('No default React component found. Export default function App() { ... }');

    class __SynapErrorBoundary extends window.React.Component {
      constructor(props) { super(props); this.state = { error: null }; }
      static getDerivedStateFromError(error) { return { error: error }; }
      componentDidCatch(error) {
        if (window.__synapSendErr) window.__synapSendErr(error && error.message ? error.message : String(error), 0);
      }
      render() {
        if (this.state.error) {
          return window.React.createElement(
            'pre',
            { style: { margin: 16, padding: 12, borderRadius: 10, background: '#fef2f2', border: '1px solid #fecaca', color: '#991b1b', font: '12px/1.5 ui-monospace, monospace', whiteSpace: 'pre-wrap' } },
            String(this.state.error && this.state.error.message ? this.state.error.message : this.state.error)
          );
        }
        return this.props.children;
      }
    }

    var root = window.ReactDOM.createRoot(document.getElementById('root'));
    root.render(window.React.createElement(__SynapErrorBoundary, null, window.React.createElement(Comp)));
    if (window.__synapMarkOk) window.__synapMarkOk();
  } catch (err) {
    var msg = String(err && err.message ? err.message : err);
    if (window.__synapSendErr) window.__synapSendErr(msg, 0);
  }
})();
</script>
</body>
</html>`;
  }

  if (language === "vue") {
    return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<style>
  html, body { margin: 0; padding: 0; min-height: 100%; font-family: system-ui, -apple-system, sans-serif; background: #fff; color: #0f172a; }
</style>
<script src="https://unpkg.com/vue@3.5.13/dist/vue.global.prod.js" crossorigin="anonymous"></script>
</head>
<body>
<div id="app"></div>
${errBridge}
<script>
(function(){
  var raw = ${safeCodeJson};
  try {
    if (!window.Vue) throw new Error('Vue 3 CDN failed to load. Check your network connection.');
    var tplMatch = raw.match(/<template>([\\s\\S]*?)<\\/template>/i);
    var styleMatch = raw.match(/<style[^>]*>([\\s\\S]*?)<\\/style>/i);
    var scriptSetupMatch = raw.match(/<script\\s+setup[^>]*>([\\s\\S]*?)<\\/script>/i);
    var scriptMatch = !scriptSetupMatch ? raw.match(/<script[^>]*>([\\s\\S]*?)<\\/script>/i) : null;

    if (styleMatch) {
      var st = document.createElement('style');
      st.textContent = styleMatch[1];
      document.head.appendChild(st);
    }

    var template = tplMatch ? tplMatch[1] : '<pre style="padding:16px;font-family:monospace">Vue SFC preview needs a &lt;template&gt; block.</pre>';

    var app;
    if (scriptSetupMatch) {
      var body = scriptSetupMatch[1]
        .replace(/^\\s*import\\s+[\\s\\S]*?from\\s+['"]vue['"];?\\s*$/gm, '');
      var names = [];
      var seen = {};
      var addName = function(n) {
        if (n && /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(n) && !seen[n]) {
          seen[n] = true;
          names.push(n);
        }
      };
      var reDecl = /^(?:const|let|var|function|async\\s+function)\\s+([A-Za-z_$][A-Za-z0-9_$]*)/gm;
      var m;
      while ((m = reDecl.exec(body)) !== null) addName(m[1]);
      var reDestruct = /^(?:const|let|var)\\s+\\{([^}]+)\\}/gm;
      while ((m = reDestruct.exec(body)) !== null) {
        m[1].split(',').forEach(function(part) {
          var rhs = part.split(':').pop() || '';
          addName(rhs.split('=')[0].trim());
        });
      }
      var vueKeys = 'const { ref, reactive, computed, watch, watchEffect, onMounted, onUnmounted, nextTick, toRefs } = Vue;\\n';
      var returnObj = 'return { ' + names.join(', ') + ' };';
      var setupFn = new Function('Vue', vueKeys + body + '\\n' + returnObj);
      app = window.Vue.createApp({ template: template, setup: function() { return setupFn(window.Vue); } });
    } else if (scriptMatch) {
      var optsCode = scriptMatch[1]
        .replace(/^\\s*import\\s+[\\s\\S]*?from\\s+['"]vue['"];?\\s*$/gm, '')
        .replace(/export\\s+default\\s+/, 'return ');
      var opts = (new Function('Vue', optsCode))(window.Vue) || {};
      opts.template = template;
      app = window.Vue.createApp(opts);
    } else {
      app = window.Vue.createApp({ template: template });
    }
    app.config.errorHandler = function(err) {
      if (window.__synapSendErr) window.__synapSendErr(err && err.message ? err.message : String(err), 0);
    };
    app.mount('#app');
    if (window.__synapMarkOk) window.__synapMarkOk();
  } catch (err) {
    var msg = String(err && err.message ? err.message : err);
    if (window.__synapSendErr) window.__synapSendErr(msg, 0);
  }
})();
</script>
</body>
</html>`;
  }

  // javascript / typescript
  const isTs = language === "typescript";
  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<style>
  html, body { margin: 0; padding: 16px; font-family: system-ui, -apple-system, sans-serif; background: #fff; color: #0f172a; }
  #__console { margin-top: 16px; padding: 10px 12px; border-radius: 10px; background: #f8fafc; border: 1px solid #e2e8f0; font: 12px/1.5 ui-monospace, monospace; white-space: pre-wrap; color: #334155; display: none; }
</style>
${isTs ? '<script src="https://cdnjs.cloudflare.com/ajax/libs/babel-standalone/7.26.4/babel.min.js" crossorigin="anonymous"></script>' : ""}
</head>
<body>
${errBridge}
<pre id="__console"></pre>
<script>
(function(){
  var logEl = document.getElementById('__console');
  var origLog = console.log;
  console.log = function() {
    origLog.apply(console, arguments);
    logEl.style.display = 'block';
    logEl.textContent += Array.prototype.map.call(arguments, function(a){
      try { return typeof a === 'object' ? JSON.stringify(a, null, 2) : String(a); } catch (_e) { return String(a); }
    }).join(' ') + '\\n';
  };
  var src = ${safeCodeJson};
  try {
    var cleaned = src.replace(/^\\s*export\\s+(?:default\\s+)?(?=(?:const|let|var|function|class|async\\s+function)\\b)/gm, '');
    var executable = ${isTs ? "window.Babel.transform(cleaned, { filename: 'index.ts', presets: ['typescript', ['env', { modules: false }]] }).code" : "cleaned"};
    (new Function(executable))();
    if (window.__synapMarkOk) window.__synapMarkOk();
  } catch (err) {
    var msg = String(err && err.message ? err.message : err);
    if (window.__synapSendErr) window.__synapSendErr(msg, 0);
  }
})();
</script>
</body>
</html>`;
}

const FILE_EXT: Record<string, string> = {
  react: "App.jsx",
  javascript: "index.js",
  typescript: "index.ts",
  html: "index.html",
  vue: "App.vue",
};

export default function CodeSandbox({
  initialCode,
  language = "react",
  loading = false,
  error,
  version = 0,
  highlightLine,
  onRetry,
  onCodeChange,
  onRuntimeError,
  onPreviewOk,
  onFixWithAi,
}: {
  initialCode?: string;
  language?: string;
  loading?: boolean;
  error?: string;
  version?: number;
  highlightLine?: number | null;
  onRetry?: () => void;
  onCodeChange?: (newCode: string, prevCode: string) => void;
  onRuntimeError?: (message: string) => void;
  onPreviewOk?: () => void;
  onFixWithAi?: (runtimeError: string) => void;
}) {
  const [code, setCode] = useState(initialCode || "");
  const [committedCode, setCommittedCode] = useState(initialCode || "");
  const [runtimeErr, setRuntimeErr] = useState<string | null>(null);
  const [runNonce, setRunNonce] = useState(0);
  const [copied, setCopied] = useState(false);
  const [splitPct, setSplitPct] = useState(50);
  const [view, setView] = useState<ViewSplit>("split");

  const containerRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const gutterRef = useRef<HTMLDivElement>(null);
  const highlightLayerRef = useRef<HTMLDivElement>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const lastVersionRef = useRef(version);
  const lastNotifiedRef = useRef(initialCode || "");
  const onCodeChangeRef = useRef(onCodeChange);
  const onRuntimeErrorRef = useRef(onRuntimeError);
  const onPreviewOkRef = useRef(onPreviewOk);
  const draggingRef = useRef(false);

  useEffect(() => {
    onCodeChangeRef.current = onCodeChange;
  }, [onCodeChange]);

  useEffect(() => {
    onRuntimeErrorRef.current = onRuntimeError;
  }, [onRuntimeError]);

  useEffect(() => {
    onPreviewOkRef.current = onPreviewOk;
  }, [onPreviewOk]);

  // Apply AI updates when version increments without fighting user edits.
  useEffect(() => {
    if (version === lastVersionRef.current) return;
    lastVersionRef.current = version;
    const next = initialCode || "";
    const raf = requestAnimationFrame(() => {
      setCode(next);
      setCommittedCode(next);
      setRuntimeErr(null);
      lastNotifiedRef.current = next;
    });
    return () => cancelAnimationFrame(raf);
  }, [initialCode, version]);

  // Debounce live preview rebuild and AI whiteboard sync while typing.
  useEffect(() => {
    const t = setTimeout(() => {
      setCommittedCode(code);
      if (onCodeChangeRef.current && code !== lastNotifiedRef.current) {
        const prev = lastNotifiedRef.current;
        lastNotifiedRef.current = code;
        setRuntimeErr(null);
        onCodeChangeRef.current(code, prev);
      }
    }, 550);
    return () => clearTimeout(t);
  }, [code]);

  // Listen for runtime errors and clean-mount confirmations from the sandboxed preview iframe.
  useEffect(() => {
    const handleMsg = (evt: MessageEvent) => {
      if (iframeRef.current && evt.source !== iframeRef.current.contentWindow) return;
      const d = evt.data as { source?: unknown; type?: unknown; message?: unknown } | null;
      if (!d || d.source !== "synap-sandbox") return;
      if (d.type === "PREVIEW_OK") {
        setRuntimeErr(null);
        onPreviewOkRef.current?.();
        return;
      }
      if (d.type === "RUNTIME_ERROR" && typeof d.message === "string" && d.message.trim()) {
        const clean = d.message.trim().slice(0, 320);
        setRuntimeErr(clean);
        onRuntimeErrorRef.current?.(clean);
      }
    };
    window.addEventListener("message", handleMsg);
    return () => window.removeEventListener("message", handleMsg);
  }, []);

  const lineCount = useMemo(() => Math.max(1, code.split("\n").length), [code]);
  const srcDoc = useMemo(
    () => (committedCode.trim() ? buildPreviewDoc(committedCode, language) : ""),
    [committedCode, language]
  );

  const handleScrollSync = useCallback(() => {
    const el = textareaRef.current;
    if (!el) return;
    if (gutterRef.current) gutterRef.current.scrollTop = el.scrollTop;
    if (highlightLayerRef.current) highlightLayerRef.current.scrollTop = el.scrollTop;
  }, []);

  // Auto-scroll editor directly to the highlighted line when AI points to code.
  useEffect(() => {
    if (!highlightLine || highlightLine <= 0 || !textareaRef.current) return;
    const lineHeightPx = 12.5 * 1.6; // matches text-[12.5px] leading-[1.6]
    const targetTop = Math.max(0, (highlightLine - 4) * lineHeightPx);
    textareaRef.current.scrollTo({ top: targetTop, behavior: "smooth" });
    if (gutterRef.current) gutterRef.current.scrollTo({ top: targetTop, behavior: "smooth" });
    if (highlightLayerRef.current) {
      highlightLayerRef.current.scrollTo({ top: targetTop, behavior: "smooth" });
    }
  }, [highlightLine]);

  const handleKeyDown = useCallback((e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Tab") {
      e.preventDefault();
      const el = e.currentTarget;
      const start = el.selectionStart;
      const end = el.selectionEnd;
      const next = `${el.value.slice(0, start)}  ${el.value.slice(end)}`;
      setCode(next);
      requestAnimationFrame(() => {
        el.selectionStart = start + 2;
        el.selectionEnd = start + 2;
      });
    }
  }, []);

  const handleCopy = useCallback(() => {
    void navigator.clipboard?.writeText(code).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    });
  }, [code]);

  const startResize = useCallback((e: React.PointerEvent) => {
    e.preventDefault();
    draggingRef.current = true;
    const onMove = (ev: PointerEvent) => {
      if (!draggingRef.current || !containerRef.current) return;
      const rect = containerRef.current.getBoundingClientRect();
      if (rect.width <= 0) return;
      const pct = ((ev.clientX - rect.left) / rect.width) * 100;
      setSplitPct(Math.min(75, Math.max(25, pct)));
    };
    const onUp = () => {
      draggingRef.current = false;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }, []);

  if (loading && !initialCode && !code) {
    return (
      <div className="w-full h-full min-h-[480px] rounded-[20px] border border-slate-200 bg-slate-950 flex flex-col items-center justify-center text-slate-300 gap-3">
        <Loader2 className="w-9 h-9 animate-spin text-indigo-400" />
        <p className="text-xs font-semibold uppercase tracking-widest text-slate-400">
          Writing {language} code…
        </p>
      </div>
    );
  }

  if (error && !initialCode && !code) {
    return (
      <div className="w-full h-full min-h-[480px] rounded-[20px] border border-rose-200 bg-rose-50/70 flex flex-col items-center justify-center text-center p-8 gap-4">
        <AlertTriangle className="w-9 h-9 text-rose-500" />
        <div>
          <p className="text-sm font-bold text-rose-800 mb-1">Could not generate {language} code</p>
          <p className="text-xs text-rose-600 max-w-md">{error}</p>
        </div>
        {onRetry && (
          <button
            type="button"
            onClick={onRetry}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold hover:bg-black transition-colors cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Retry
          </button>
        )}
      </div>
    );
  }

  const filename = FILE_EXT[language] || "App.jsx";

  return (
    <div className="w-full h-full min-h-[480px] min-w-0 flex flex-col rounded-[20px] overflow-hidden border border-slate-200 bg-slate-950 shadow-sm">
      {/* Toolbar */}
      <div className="h-11 shrink-0 px-3 bg-slate-900 border-b border-white/10 flex items-center justify-between gap-2 text-slate-300">
        <div className="flex items-center gap-2 min-w-0">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-white/10 text-[11px] font-mono text-white shrink-0">
            <Code2 className="w-3.5 h-3.5 text-indigo-300" />
            {filename}
          </span>
          {loading && (
            <span className="inline-flex items-center gap-1 text-[11px] text-indigo-300 truncate">
              <Loader2 className="w-3 h-3 animate-spin" /> Updating…
            </span>
          )}
          {highlightLine && highlightLine > 0 && (
            <span className="px-2 py-0.5 rounded bg-amber-500/20 text-amber-200 border border-amber-400/30 text-[10px] font-semibold">
              Line {highlightLine}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <div className="hidden sm:flex items-center rounded-lg bg-white/5 p-0.5 mr-1">
            {(
              [
                { id: "code", label: "Code" },
                { id: "split", label: "Split" },
                { id: "preview", label: "Preview" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setView(opt.id)}
                className={`px-2 py-1 rounded-md text-[10px] font-semibold transition-colors cursor-pointer ${
                  view === opt.id
                    ? "bg-white/15 text-white"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={handleCopy}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
            title="Copy code"
            aria-label="Copy code"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
          </button>
          <button
            type="button"
            onClick={() => {
              setCommittedCode(code);
              setRunNonce((n) => n + 1);
            }}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white text-slate-950 text-[11px] font-semibold hover:bg-slate-200 transition-colors cursor-pointer"
            title="Run preview"
          >
            <Play className="w-3 h-3 fill-current" /> Run
          </button>
          {initialCode && code !== initialCode && (
            <button
              type="button"
              onClick={() => {
                setCode(initialCode);
                setCommittedCode(initialCode);
              }}
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
              title="Reset to last AI version"
              aria-label="Reset code"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {(error || runtimeErr) && (
        <div className="px-3 py-1.5 bg-rose-950/90 border-b border-rose-500/30 text-rose-200 text-[11px] flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-1.5 min-w-0">
            <AlertTriangle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
            <span className="truncate">{error || runtimeErr}</span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {runtimeErr && onFixWithAi && !loading && (
              <button
                type="button"
                onClick={() => onFixWithAi(runtimeErr)}
                className="px-2 py-0.5 rounded bg-indigo-500 hover:bg-indigo-400 text-white font-semibold cursor-pointer"
              >
                Fix with AI
              </button>
            )}
            {onRetry && (
              <button
                type="button"
                onClick={onRetry}
                className="px-2 py-0.5 rounded bg-rose-500 hover:bg-rose-400 text-white font-semibold cursor-pointer"
              >
                Retry
              </button>
            )}
          </div>
        </div>
      )}

      {/* Split Workspace: Native scrollable editor + Instant sandboxed preview */}
      <div ref={containerRef} className="flex-1 min-h-0 flex flex-col md:flex-row relative">
        {view !== "preview" && (
          <div
            className="min-h-0 min-w-0 flex bg-[#0b1120] relative overflow-hidden"
            style={
              view === "split"
                ? { flexBasis: `${splitPct}%`, flexGrow: 0, flexShrink: 0 }
                : { flex: 1 }
            }
          >
            {/* Synchronized line numbers */}
            <div
              ref={gutterRef}
              aria-hidden="true"
              className="w-11 shrink-0 py-4 pr-2.5 text-right select-none overflow-hidden font-mono text-[12px] leading-[1.6] text-slate-600 bg-[#080d1a] border-r border-white/5"
            >
              {Array.from({ length: lineCount }, (_, idx) => {
                const ln = idx + 1;
                const active = highlightLine === ln;
                return (
                  <div
                    key={ln}
                    className={active ? "text-amber-300 font-bold" : ""}
                  >
                    {ln}
                  </div>
                );
              })}
            </div>

            {/* Real native scrollable, clickable, editable textarea with synced line highlight band */}
            <div className="relative flex-1 min-h-0 min-w-0 bg-[#0b1120] overflow-hidden">
              <div
                ref={highlightLayerRef}
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 py-4 overflow-hidden font-mono text-[12.5px] leading-[1.6]"
              >
                {Array.from({ length: lineCount }, (_, idx) => {
                  const ln = idx + 1;
                  const active = highlightLine === ln;
                  return (
                    <div
                      key={ln}
                      data-code-line={ln}
                      style={{ height: "20px" }}
                      className={
                        active
                          ? "w-full bg-amber-400/18 border-l-2 border-amber-400"
                          : "w-full"
                      }
                    />
                  );
                })}
              </div>
              <textarea
                ref={textareaRef}
                value={code}
                onChange={(e) => setCode(e.target.value)}
                onScroll={handleScrollSync}
                onKeyDown={handleKeyDown}
                spellCheck={false}
                autoCapitalize="off"
                autoCorrect="off"
                aria-label={`Code editor for ${filename}`}
                placeholder={`// Write or ask the tutor to generate ${language} code…`}
                className="relative z-10 flex-1 min-h-0 min-w-0 w-full h-full resize-none border-0 outline-none p-4 font-mono text-[12.5px] leading-[1.6] text-slate-100 bg-transparent placeholder:text-slate-600 overflow-auto whitespace-pre"
                style={{ colorScheme: "dark", tabSize: 2 }}
              />
            </div>
          </div>
        )}

        {view === "split" && (
          <div
            role="separator"
            aria-orientation="vertical"
            onPointerDown={startResize}
            className="hidden md:flex w-[6px] shrink-0 bg-slate-800 hover:bg-indigo-500/80 transition-colors cursor-col-resize items-center justify-center select-none"
            title="Drag to resize editor and preview"
          >
            <div className="w-[2px] h-8 rounded-full bg-white/25" />
          </div>
        )}

        {view !== "code" && (
          <div className="flex-1 min-h-[260px] md:min-h-0 min-w-0 flex flex-col bg-white">
            <div className="h-7 shrink-0 px-3 bg-slate-50 border-b border-slate-200 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
              <Eye className="w-3 h-3 text-slate-400" />
              Live Output
            </div>
            {srcDoc ? (
              <iframe
                key={`${language}-${runNonce}-${version}`}
                ref={iframeRef}
                srcDoc={srcDoc}
                sandbox="allow-scripts"
                title="Live Code Output"
                className="flex-1 w-full h-full border-0 bg-white block"
              />
            ) : (
              <div className="flex-1 flex items-center justify-center text-xs text-slate-400 p-6">
                Run or ask the tutor to generate code to see the live output.
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
