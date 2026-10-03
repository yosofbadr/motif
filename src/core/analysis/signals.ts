/**
 * Code signals: literal patterns found in source text. They are evidence for
 * behaviour tags, not proof of behaviour. Every tag derived from a signal
 * records the signal name as its basis.
 */
export interface SignalRule {
  id: string;
  pattern: RegExp;
  /** Behaviour tags this signal supports. */
  tags: string[];
}

export const CODE_SIGNALS: SignalRule[] = [
  { id: 'AnimatePresence', pattern: /\bAnimatePresence\b/, tags: ['enter-exit-animation'] },
  { id: 'layoutId', pattern: /\blayoutId\s*[=:]/, tags: ['shared-layout-animation'] },
  { id: 'layout-prop', pattern: /<motion\.[a-zA-Z]+[^>]*\slayout(?:[\s=>]|$)/m, tags: ['layout-animation'] },
  { id: 'LayoutGroup', pattern: /\bLayoutGroup\b/, tags: ['layout-animation'] },
  { id: 'Reorder', pattern: /\bReorder\.(?:Group|Item)\b/, tags: ['reorder', 'drag'] },
  { id: 'drag-prop', pattern: /\bdrag(?:Constraints|Elastic|Snap|Listener|Controls)?\s*[=:{]|\buseDrag\b|onDragEnd\b/, tags: ['drag'] },
  { id: 'sortable', pattern: /@dnd-kit\/sortable|\buseSortable\b|react-beautiful-dnd|SortableContext/, tags: ['reorder', 'drag'] },
  { id: 'useScroll', pattern: /\buseScroll\b|\bScrollTrigger\b|\bwhileInView\b|\buseInView\b|IntersectionObserver/, tags: ['scroll-animation'] },
  { id: 'hover', pattern: /\bwhileHover\b|\bonMouseEnter\b|\bonHoverStart\b|\bonPointerEnter\b/, tags: ['hover-effect'] },
  { id: 'whileTap', pattern: /\bwhileTap\b|\bonTapStart\b/, tags: ['press-feedback'] },
  { id: 'spring', pattern: /\buseSpring\b|type:\s*['"]spring['"]|\bstiffness\s*:|@react-spring\//, tags: ['spring-physics'] },
  { id: 'pointer-move', pattern: /\bonMouseMove\b|\bonPointerMove\b|['"](?:mousemove|pointermove)['"]/, tags: ['pointer-tracking'] },
  { id: 'arrow-keys', pattern: /['"]Arrow(?:Up|Down|Left|Right)['"]/, tags: ['keyboard-navigation'] },
  { id: 'keydown', pattern: /\bonKeyDown\b|['"]keydown['"]/, tags: ['keyboard-interaction'] },
  { id: 'reduced-motion', pattern: /useReducedMotion|prefers-reduced-motion|useShouldReduceMotion|ReducedMotionConfig/, tags: ['respects-reduced-motion'] },
  { id: 'aria-expanded', pattern: /aria-expanded|data-\[?state[=\]]?.{0,6}(?:open|closed)|['"]data-state['"]/, tags: ['expand-collapse'] },
  { id: 'height-auto', pattern: /height:\s*['"]auto['"]|grid-template-rows|gridTemplateRows|--radix-(?:accordion|collapsible)-content-height/, tags: ['expand-collapse', 'height-animation'] },
  { id: 'role-tablist', pattern: /role=["']tablist["']|\bTabsList\b|\bTabList\b/, tags: ['tabs-pattern'] },
  { id: 'role-dialog', pattern: /role=["'](?:dialog|alertdialog)["']|aria-modal/, tags: ['dialog-pattern'] },
  { id: 'role-tree', pattern: /role=["'](?:tree|treeitem)["']|\btreeitem\b/, tags: ['tree-pattern'] },
  { id: 'role-listbox', pattern: /role=["'](?:listbox|option|combobox|menu|menuitem)["']/, tags: ['listbox-pattern'] },
  { id: 'aria-attributes', pattern: /\baria-[a-z]+=/, tags: ['uses-aria'] },
  { id: 'requestAnimationFrame', pattern: /\brequestAnimationFrame\b|\buseAnimationFrame\b|\buseFrame\b/, tags: ['animation-loop'] },
  { id: 'stagger', pattern: /\bstaggerChildren\b|\bstagger\s*[:(]|\bstaggerDelay\b/, tags: ['staggered-animation'] },
  { id: 'infinite', pattern: /repeat:\s*Infinity|\binfinite\b|repeat:\s*-1/, tags: ['looping-animation'] },
  { id: 'split-chars', pattern: /\.split\(\s*(?:''|""|``)\s*\)|Array\.from\(\s*(?:text|children|word|label)\b/, tags: ['per-character-animation'] },
  { id: 'split-words', pattern: /\.split\(\s*(?:' '|" "|\/\\s\+\/)\s*\)/, tags: ['per-word-animation'] },
  { id: 'canvas-2d', pattern: /getContext\(\s*['"]2d['"]\s*\)|<canvas\b/, tags: ['canvas'] },
  { id: 'webgl', pattern: /getContext\(\s*['"](?:webgl2?|experimental-webgl)['"]|gl_FragColor|gl_Position|precision\s+(?:highp|mediump)\s+float|\bfragmentShader\b/, tags: ['webgl', 'shader'] },
  { id: 'view-transition', pattern: /startViewTransition|view-transition-name|viewTransitionName/, tags: ['view-transition'] },
  { id: 'web-animations', pattern: /\.animate\(\s*\[/, tags: ['web-animations-api'] },
  { id: 'number-format', pattern: /Intl\.NumberFormat|toLocaleString\(|useMotionValue|\bAnimatedNumber\b|\bNumberFlow\b/, tags: ['number-animation'] },
  { id: 'blur', pattern: /blur\(\s*\d|backdrop-blur|backdropFilter|filter:\s*['"`]blur/, tags: ['blur-effect'] },
  { id: 'gradient', pattern: /(?:linear|radial|conic)-gradient|bg-gradient-to-|bg-linear-to-/, tags: ['gradient'] },
  { id: 'particles', pattern: /\bparticles?\b/i, tags: ['particles'] },
  { id: 'typewriter', pattern: /\btypewriter\b|\btypingSpeed\b|\bcursorChar\b/i, tags: ['typewriter'] },
  { id: 'marquee', pattern: /animate-marquee|\bmarquee\b/i, tags: ['marquee', 'looping-animation'] },
  { id: 'clip-path', pattern: /clip-path|clipPath/, tags: ['clip-path-animation'] },
  { id: '3d-transform', pattern: /perspective\(|rotateX\(|rotateY\(|transform-style:\s*preserve-3d|transformStyle:\s*['"]preserve-3d/, tags: ['3d-transform'] },
  { id: 'svg-path', pattern: /\bpathLength\b|stroke-dashoffset|strokeDashoffset/, tags: ['svg-path-animation'] },
  { id: 'resize-observer', pattern: /\bResizeObserver\b|useMeasure\b/, tags: ['measures-layout'] },
  { id: 'cookie-state', pattern: /document\.cookie/, tags: ['persists-state'] },
  { id: 'shortcut', pattern: /(?:metaKey|ctrlKey)\s*(?:&&|\|\|)|['"]mod\+|⌘/, tags: ['keyboard-shortcut'] },
  { id: 'css-keyframes', pattern: /@keyframes\b|\banimate-(?:spin|pulse|ping|bounce|\[)/, tags: ['css-animation'] },
  { id: 'css-transition', pattern: /\btransition(?:-[a-z]+)?\s*:|\btransition-(?:all|colors|opacity|transform|\[)|\bduration-\d/, tags: ['css-transition'] },
  { id: 'skeleton', pattern: /\bskeleton\b|\bshimmer\b/i, tags: ['loading-state'] },
  { id: 'spinner', pattern: /\bspinner\b|\bloader\b|animate-spin/i, tags: ['loading-state'] },
];

export function detectSignals(text: string): string[] {
  const found: string[] = [];
  for (const rule of CODE_SIGNALS) if (rule.pattern.test(text)) found.push(rule.id);
  return found;
}

const SIGNAL_BY_ID = new Map(CODE_SIGNALS.map((rule) => [rule.id, rule]));

export function tagsForSignal(id: string): string[] {
  return SIGNAL_BY_ID.get(id)?.tags ?? [];
}

/** npm package -> animation engine name. Matched against import specifiers. */
export const ANIMATION_ENGINES: { engine: string; match: (pkg: string) => boolean }[] = [
  { engine: 'motion', match: (p) => p === 'motion' || p === 'framer-motion' || p === 'motion-v' || p === '@vueuse/motion' || p === 'framer-motion-3d' || p === 'svelte-motion' },
  { engine: 'gsap', match: (p) => p === 'gsap' || p.startsWith('@gsap/') },
  { engine: 'react-spring', match: (p) => p.startsWith('@react-spring/') || p === 'react-spring' },
  { engine: 'three.js', match: (p) => p === 'three' || p.startsWith('@react-three/') || p === 'postprocessing' },
  { engine: 'ogl', match: (p) => p === 'ogl' },
  { engine: 'lottie', match: (p) => p.startsWith('lottie') || p.startsWith('@lottiefiles/') },
  { engine: 'animejs', match: (p) => p === 'animejs' || p === 'anime.js' },
  { engine: 'auto-animate', match: (p) => p === '@formkit/auto-animate' },
  { engine: 'popmotion', match: (p) => p === 'popmotion' },
  { engine: 'matter-js', match: (p) => p === 'matter-js' },
  { engine: 'rive', match: (p) => p.startsWith('@rive-app/') },
  { engine: 'pixi.js', match: (p) => p === 'pixi.js' || p.startsWith('@pixi/') },
  { engine: 'tailwindcss-animate', match: (p) => p === 'tailwindcss-animate' || p === 'tw-animate-css' },
];

export function enginesForPackages(packages: Iterable<string>): string[] {
  const engines = new Set<string>();
  for (const pkg of packages) {
    for (const { engine, match } of ANIMATION_ENGINES) if (match(pkg)) engines.add(engine);
  }
  return [...engines].sort();
}
