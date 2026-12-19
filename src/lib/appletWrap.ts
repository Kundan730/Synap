import { stripCodeFences } from "./gemini";

export const ALLOWED_APPLET_CDN_HOSTS = new Set([
  "cdnjs.cloudflare.com",
  "cdn.jsdelivr.net",
  "unpkg.com",
]);

export function isAllowedCdnUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === "https:" && ALLOWED_APPLET_CDN_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

/**
 * Extracts `<script>` tags safely (respecting quoted strings inside inline JS), filters
 * external scripts to an explicit CDN host allowlist, injects a strict CSP meta tag,
 * loads allowed CDNs in parallel while preserving execution order, and forwards runtime
 * errors to the parent window via `postMessage` for automatic self-healing.
 */
export function wrapAppletHtml(rawHtmlInput: string): {
  html: string;
  cdnCount: number;
  blockedCdnCount: number;
  scriptCount: number;
} {
  let rawHtml = stripCodeFences(rawHtmlInput, "html");
  const externalUrls: string[] = [];
  let blockedCdnCount = 0;
  const inlineScripts: string[] = [];

  // Strip untrusted CSP / base tags injected by LLM output so our policy always wins.
  rawHtml = rawHtml.replace(/<meta[^>]+http-equiv\s*=\s*["']?Content-Security-Policy["']?[^>]*>/gi, "");
  rawHtml = rawHtml.replace(/<base\b[^>]*>/gi, "");

  // Walk `<script ...>...</script>` without breaking on literal `</script>` inside JS strings.
  const parts: string[] = [];
  let cursor = 0;
  const lower = rawHtml.toLowerCase();

  while (cursor < rawHtml.length) {
    const openIdx = lower.indexOf("<script", cursor);
    if (openIdx === -1) {
      parts.push(rawHtml.slice(cursor));
      break;
    }
    const nextChar = rawHtml[openIdx + 7];
    if (nextChar && !/[\s>/]/.test(nextChar)) {
      parts.push(rawHtml.slice(cursor, openIdx + 7));
      cursor = openIdx + 7;
      continue;
    }
    parts.push(rawHtml.slice(cursor, openIdx));

    const tagEnd = rawHtml.indexOf(">", openIdx);
    if (tagEnd === -1) break;
    const attrs = rawHtml.slice(openIdx + 7, tagEnd);

    const closeIdx = lower.indexOf("</script>", tagEnd + 1);
    if (closeIdx === -1) break;
    const content = rawHtml.slice(tagEnd + 1, closeIdx);
    cursor = closeIdx + 9;

    const srcMatch = attrs.match(/\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/i);
    if (srcMatch) {
      const candidate = (srcMatch[1] || srcMatch[2] || srcMatch[3] || "").trim();
      if (isAllowedCdnUrl(candidate)) {
        externalUrls.push(candidate);
      } else {
        blockedCdnCount += 1;
      }
      continue;
    }
    if (content.trim()) {
      inlineScripts.push(content);
    }
  }

  rawHtml = parts.join("");

  // Also strip untrusted remote stylesheet links outside the CDN allowlist.
  rawHtml = rawHtml.replace(/<link\b[^>]*>/gi, (tag) => {
    const hrefMatch = tag.match(/\bhref\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/i);
    if (!hrefMatch) return tag;
    const href = (hrefMatch[1] || hrefMatch[2] || hrefMatch[3] || "").trim();
    if (/^data:|^#|^blob:/i.test(href)) return tag;
    if (isAllowedCdnUrl(href)) return tag;
    return "";
  });

  const cspMeta = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' https://cdnjs.cloudflare.com https://cdn.jsdelivr.net https://unpkg.com; style-src 'unsafe-inline' https://cdnjs.cloudflare.com https://cdn.jsdelivr.net https://unpkg.com; img-src 'self' data: blob: https://cdnjs.cloudflare.com https://cdn.jsdelivr.net https://unpkg.com; font-src data: https://cdnjs.cloudflare.com https://cdn.jsdelivr.net https://unpkg.com; connect-src 'none'; media-src data: blob:; worker-src blob:;" />`;

  const safeCdnsJson = JSON.stringify(externalUrls).replace(/<\//g, "<\\/");
  const safeScriptsJson = JSON.stringify(inlineScripts).replace(/<\//g, "<\\/");

  const bootScript = `
<script>
(function(){
  var reported = 0;
  function reportError(msg, line) {
    var text = String(msg || 'Runtime error');
    var logEl = document.getElementById('ai-error-log');
    if (!logEl) {
      logEl = document.createElement('div');
      logEl.id = 'ai-error-log';
      logEl.style.cssText = 'position:fixed;top:0;left:0;width:100%;background:rgba(220,38,38,0.92);color:#fff;padding:10px 14px;font-family:monospace;font-size:12px;z-index:99999;box-sizing:border-box;';
      document.body.appendChild(logEl);
    }
    var p = document.createElement('p');
    p.style.margin = '2px 0';
    p.textContent = 'Error: ' + text + (line ? ' (Line ' + line + ')' : '');
    logEl.appendChild(p);
    if (reported < 2 && window.parent && window.parent !== window) {
      reported += 1;
      try {
        window.parent.postMessage({ source: 'synap-applet', type: 'RUNTIME_ERROR', message: text.slice(0, 300), line: Number(line) || 0 }, '*');
      } catch (_e) {}
    }
  }

  window.onerror = function(msg, _url, line) {
    reportError(msg, line);
    return false;
  };
  window.addEventListener('unhandledrejection', function(evt) {
    var reason = evt && evt.reason;
    reportError(reason && reason.message ? reason.message : reason, 0);
  });

  var cdns = ${safeCdnsJson};
  var code = ${safeScriptsJson};

  function boot() {
    // Parallel CDN download with strict insertion/execution order via async=false.
    var loaded = cdns.map(function(url) {
      return new Promise(function(resolve) {
        var s = document.createElement('script');
        s.src = url;
        s.async = false;
        s.crossOrigin = 'anonymous';
        s.onload = resolve;
        s.onerror = function() { console.warn('CDN failed: ' + url); resolve(); };
        document.head.appendChild(s);
      });
    });

    Promise.all(loaded).then(function() {
      for (var j = 0; j < code.length; j++) {
        var s = document.createElement('script');
        s.textContent = code[j];
        document.body.appendChild(s);
      }
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
</script>`;

  // Inject CSP at top of <head> using function replacers (never `$`-token interpolation).
  if (/<head[^>]*>/i.test(rawHtml)) {
    rawHtml = rawHtml.replace(/<head[^>]*>/i, (match) => `${match}\n${cspMeta}`);
  } else if (/<html[^>]*>/i.test(rawHtml)) {
    rawHtml = rawHtml.replace(/<html[^>]*>/i, (match) => `${match}\n<head>${cspMeta}</head>`);
  } else {
    rawHtml = `<!DOCTYPE html><html><head>${cspMeta}</head><body>${rawHtml}</body></html>`;
  }

  if (/<\/body>/i.test(rawHtml)) {
    rawHtml = rawHtml.replace(/<\/body>/i, () => `${bootScript}\n</body>`);
  } else {
    rawHtml += bootScript;
  }

  return {
    html: rawHtml,
    cdnCount: externalUrls.length,
    blockedCdnCount,
    scriptCount: inlineScripts.length,
  };
}
