/**
 * Stand-ins for framework modules a demo may import that cannot run in a
 * plain page: Next.js components and hooks, fonts, server-only markers and
 * Node built-ins. Shims written as CommonJS let esbuild map any named import
 * to a property, so `import { Inter } from "next/font/google"` works for
 * every font name.
 */

const NAVIGATION = `
import { useMemo } from "react";
const router = { push() {}, replace() {}, back() {}, forward() {}, refresh() {}, prefetch() { return Promise.resolve(); }, pathname: "/", query: {}, asPath: "/", route: "/", events: { on() {}, off() {} }, isReady: true };
export function useRouter() { return router; }
export function usePathname() { return "/"; }
export function useSearchParams() { return useMemo(() => new URLSearchParams(), []); }
export function useParams() { return {}; }
export function useSelectedLayoutSegment() { return null; }
export function useSelectedLayoutSegments() { return []; }
export function redirect() {}
export function permanentRedirect() {}
export function notFound() {}
export default router;
`;

const SHIMS: Record<string, { contents: string; loader: 'js' | 'jsx' }> = {
  'next/link': {
    loader: 'jsx',
    contents: `import { forwardRef } from "react";
const Link = forwardRef(function Link({ href, prefetch, replace, scroll, shallow, passHref, legacyBehavior, locale, ...props }, ref) {
  const url = typeof href === "string" ? href : href && href.pathname ? href.pathname : "#";
  return <a ref={ref} href={url} {...props} />;
});
export default Link;`,
  },
  'next/image': {
    loader: 'jsx',
    contents: `import { forwardRef } from "react";
const Image = forwardRef(function Image({ src, fill, priority, placeholder, blurDataURL, quality, loader, unoptimized, sizes, style, ...props }, ref) {
  const url = typeof src === "string" ? src : src && src.src ? src.src : "";
  const fillStyle = fill ? { position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover" } : {};
  return <img ref={ref} src={url} sizes={sizes} style={{ ...fillStyle, ...style }} {...props} />;
});
export default Image;`,
  },
  'next/navigation': { loader: 'js', contents: NAVIGATION },
  'next/router': { loader: 'js', contents: NAVIGATION },
  'next/dynamic': {
    loader: 'jsx',
    contents: `import { lazy, Suspense } from "react";
export default function dynamic(load, options = {}) {
  const Lazy = lazy(() => Promise.resolve(typeof load === "function" ? load() : load).then((m) => (m && m.default ? m : { default: m })));
  const Loading = options.loading;
  return function Dynamic(props) {
    return <Suspense fallback={Loading ? <Loading /> : null}><Lazy {...props} /></Suspense>;
  };
}`,
  },
  'next/head': { loader: 'js', contents: 'export default function Head() { return null; }' },
  'next/script': { loader: 'js', contents: 'export default function Script() { return null; }' },
  'next/font': {
    loader: 'js',
    contents: `const font = () => ({ className: "", variable: "", style: { fontFamily: "inherit" } });
module.exports = new Proxy({ __esModule: true }, { get: (target, key) => (key in target ? target[key] : font) });`,
  },
  'server-only': { loader: 'js', contents: '' },
  'client-only': { loader: 'js', contents: '' },
  process: { loader: 'js', contents: 'module.exports = { env: { NODE_ENV: "production" }, browser: true, nextTick: (fn, ...args) => queueMicrotask(() => fn(...args)) };' },
  empty: { loader: 'js', contents: 'module.exports = {};' },
};

const NODE_BUILTINS = new Set([
  'assert', 'buffer', 'child_process', 'crypto', 'dns', 'events', 'fs', 'fs/promises', 'http', 'https', 'net', 'os', 'path', 'querystring',
  'readline', 'stream', 'string_decoder', 'tls', 'url', 'util', 'worker_threads', 'zlib',
]);

/** The shim name for an import, or null when the import is not shimmed. */
export function shimFor(spec: string): string | null {
  if (spec in SHIMS && spec !== 'empty') return spec;
  if (spec.startsWith('next/font/')) return 'next/font';
  if (spec.startsWith('node:') || NODE_BUILTINS.has(spec)) return 'empty';
  return null;
}

export function shimSource(name: string): { contents: string; loader: 'js' | 'jsx' } {
  return SHIMS[name] ?? SHIMS.empty!;
}
