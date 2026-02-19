#!/usr/bin/env -S deno run --allow-net --allow-read

/**
 * CORS Proxy for Pixel Diff tool
 * 
 * Proxies arbitrary URLs through localhost so both iframes
 * are same-origin, enabling canvas capture and DOM sync.
 * 
 * Usage:  deno run --allow-net --allow-read proxy.ts
 *         Then open: http://localhost:3333
 * 
 * Iframe URLs become:
 *   http://localhost:3333/proxy?url=https://example.com
 */

const PORT = 3333;
const INDEX = new URL("./index.html", import.meta.url).pathname;

async function handler(req: Request): Promise<Response> {
  const url = new URL(req.url);

  // Serve the diff tool itself
  if (url.pathname === "/" || url.pathname === "/index.html") {
    const html = await Deno.readTextFile(INDEX);
    return new Response(html, {
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  }

  // Proxy endpoint
  if (url.pathname === "/proxy") {
    const target = url.searchParams.get("url");
    if (!target) {
      return new Response("Missing ?url= parameter", { status: 400 });
    }

    try {
      const targetUrl = new URL(target);
      const resp = await fetch(target, {
        headers: {
          "user-agent": req.headers.get("user-agent") || "PixelDiff-Proxy/1.0",
          "accept": req.headers.get("accept") || "*/*",
          "accept-language": req.headers.get("accept-language") || "en-US,en;q=0.9",
        },
        redirect: "follow",
      });

      let body = await resp.text();
      const contentType = resp.headers.get("content-type") || "text/html";

      // Rewrite URLs in HTML so sub-resources also go through the proxy
      if (contentType.includes("text/html")) {
        body = rewriteHtml(body, targetUrl);
      } else if (contentType.includes("text/css")) {
        body = rewriteCssUrls(body, targetUrl);
      }

      const headers = new Headers();
      headers.set("content-type", contentType);
      headers.set("access-control-allow-origin", "*");
      // Strip security headers that block framing
      // (intentionally omit x-frame-options, csp)

      return new Response(body, { status: resp.status, headers });
    } catch (e) {
      return new Response(`Proxy error: ${(e as Error).message}`, { status: 502 });
    }
  }

  return new Response("Not found", { status: 404 });
}

function proxyUrl(href: string, base: URL): string {
  try {
    const abs = new URL(href, base).href;
    return `/proxy?url=${encodeURIComponent(abs)}`;
  } catch {
    return href;
  }
}

function rewriteHtml(html: string, base: URL): string {
  // Inject <base> so relative URLs resolve correctly before our rewrites
  // Then rewrite src=, href=, action= attributes to go through proxy
  const baseTag = `<base href="${base.href}">`;

  // Insert base tag after <head> if present
  if (html.includes("<head")) {
    html = html.replace(/(<head[^>]*>)/i, `$1${baseTag}`);
  } else {
    html = baseTag + html;
  }

  // Rewrite absolute src/href that point to external origins
  // This catches stylesheets, scripts, images, etc.
  html = html.replace(
    /(src|href|action)\s*=\s*["'](https?:\/\/[^"']+)["']/gi,
    (_match, attr, url) => `${attr}="/proxy?url=${encodeURIComponent(url)}"`
  );

  // Rewrite srcset
  html = html.replace(
    /srcset\s*=\s*["']([^"']+)["']/gi,
    (_match, srcset) => {
      const rewritten = srcset.split(",").map((entry: string) => {
        const parts = entry.trim().split(/\s+/);
        if (parts[0].startsWith("http")) {
          parts[0] = `/proxy?url=${encodeURIComponent(parts[0])}`;
        }
        return parts.join(" ");
      }).join(", ");
      return `srcset="${rewritten}"`;
    }
  );

  // Strip X-Frame-Options / CSP meta tags that block framing
  html = html.replace(
    /<meta[^>]*(?:http-equiv\s*=\s*["'](?:x-frame-options|content-security-policy)["'])[^>]*>/gi,
    ""
  );

  return html;
}

function rewriteCssUrls(css: string, base: URL): string {
  return css.replace(
    /url\(\s*["']?(https?:\/\/[^"')]+)["']?\s*\)/gi,
    (_match, url) => `url("/proxy?url=${encodeURIComponent(url)}")`
  );
}

console.log(`
┌─────────────────────────────────────────┐
│  Pixel Diff Proxy                       │
│  http://localhost:${PORT}                  │
│                                         │
│  Use proxied URLs in the tool:          │
│  /proxy?url=https://example.com         │
└─────────────────────────────────────────┘
`);

Deno.serve({ port: PORT }, handler);
