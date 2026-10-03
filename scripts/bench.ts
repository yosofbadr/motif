/**
 * Search benchmark: index size, indexing time, query latency and retrieval
 * quality on labelled queries over the four target libraries.
 *
 *   npm run bench                                  # clones from GitHub into a temp home
 *   npm run bench -- react-bits=/path/to/react-bits magicui=/path/to/magicui ...
 *
 * Each argument is `<source-id>=<git URL, owner/repo or local path>`.
 * Results print as a table and are written to bench-results/<timestamp>.json.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Motif } from '../src/core/motif.js';

const DEFAULT_SOURCES: Record<string, string> = {
  'react-bits': 'DavidHDev/react-bits',
  'motion-primitives': 'ibelick/motion-primitives',
  magicui: 'magicuidesign/magicui',
  'animate-ui': 'imskyleen/animate-ui',
};

/** Relevant components per query. Strings are exact ids; RegExps cover libraries that ship several copies of a component. */
const LABELLED: { query: string; relevant: (string | RegExp)[] }[] = [
  { query: '3d tilt card', relevant: ['react-bits/tilted-card', 'motion-primitives/tilt', 'react-bits/profile-card', /^animate-ui\/.*tilt$/] },
  { query: 'animated number counter', relevant: ['magicui/number-ticker', 'react-bits/count-up', 'react-bits/counter', 'motion-primitives/animated-number', 'motion-primitives/sliding-number', /^animate-ui\/.*(counting|sliding)-number$/] },
  { query: 'typewriter text effect', relevant: ['react-bits/text-type', 'magicui/typing-animation', /^animate-ui\/.*typing(-text)?$/] },
  { query: 'infinite logo marquee', relevant: ['magicui/marquee', 'react-bits/logo-loop', 'motion-primitives/infinite-slider'] },
  { query: 'accordion', relevant: ['motion-primitives/accordion', /^animate-ui\/.*accordion$/] },
  { query: 'macos dock with magnification', relevant: ['magicui/dock', 'motion-primitives/dock', 'react-bits/dock'] },
  { query: 'confetti celebration', relevant: ['magicui/confetti', 'magicui/cool-mode', 'react-bits/click-spark'] },
  { query: 'scroll progress bar', relevant: ['magicui/scroll-progress', 'motion-primitives/scroll-progress', /^animate-ui\/.*scroll-progress$/] },
  { query: 'scramble decrypt text', relevant: ['motion-primitives/text-scramble', 'react-bits/decrypted-text', 'react-bits/scrambled-text', 'magicui/hyper-text'] },
  { query: 'custom cursor that follows the mouse', relevant: ['react-bits/blob-cursor', 'react-bits/target-cursor', 'react-bits/ghost-cursor', 'react-bits/glow-cursor', 'react-bits/splash-cursor', 'react-bits/swarm-cursor', 'react-bits/crosshair', 'magicui/smooth-cursor', 'magicui/pointer', 'motion-primitives/cursor', /^animate-ui\/.*cursor$/] },
  { query: 'image carousel', relevant: ['react-bits/carousel', 'motion-primitives/carousel', 'react-bits/circular-carousel', 'react-bits/depth-carousel', 'react-bits/flex-carousel', 'react-bits/circular-gallery'] },
  { query: 'shimmer button', relevant: ['magicui/shimmer-button', 'magicui/shiny-button', /^animate-ui\/.*shimmer/] },
  { query: 'dot grid background pattern', relevant: ['magicui/dot-pattern', 'react-bits/dot-grid', 'magicui/grid-pattern', 'magicui/animated-grid-pattern', 'react-bits/dot-field', 'magicui/interactive-grid-pattern'] },
  { query: 'card that expands into a dialog', relevant: ['motion-primitives/morphing-dialog', 'motion-primitives/dialog', /^animate-ui\/.*dialog$/] },
  { query: 'magnetic hover effect', relevant: ['motion-primitives/magnetic', 'react-bits/magnet', /^animate-ui\/.*magnetic$/] },
  { query: 'tabs with sliding highlight', relevant: ['motion-primitives/animated-background', /^animate-ui\/.*tabs$/] },
  { query: 'blur fade in on scroll', relevant: ['magicui/blur-fade', 'react-bits/blur-text', 'react-bits/fade-content', 'motion-primitives/in-view', 'react-bits/scroll-reveal', 'react-bits/animated-content'] },
  { query: 'glowing animated border', relevant: ['magicui/border-beam', 'magicui/shine-border', 'react-bits/electric-border', 'react-bits/border-glow', 'motion-primitives/border-trail', 'react-bits/star-border', 'motion-primitives/glow-effect'] },
  { query: 'toast notification', relevant: ['react-bits/swipe-toast', /^animate-ui\/.*(toast|notification|sonner)/] },
  { query: 'before after image comparison slider', relevant: ['motion-primitives/image-comparison'] },
  { query: 'rotating words', relevant: ['magicui/word-rotate', 'react-bits/rotating-text', 'motion-primitives/text-loop', 'react-bits/text-loop', /^animate-ui\/.*rotating-text$/] },
  { query: 'aurora background', relevant: ['react-bits/aurora', 'react-bits/soft-aurora', /^animate-ui\/.*aurora/] },
  { query: 'particles background', relevant: ['magicui/particles', 'react-bits/particles', /^animate-ui\/.*(stars|particles)/] },
  { query: 'collapsible sidebar', relevant: ['react-bits/line-sidebar', /^animate-ui\/.*sidebar$/] },
];

const LATENCY_RUNS = 20;

function isRelevant(id: string, relevant: (string | RegExp)[]): boolean {
  return relevant.some((r) => (typeof r === 'string' ? r === id : r.test(id)));
}

function percentile(values: number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))] ?? 0;
}

function fileSize(file: string): number {
  return fs.existsSync(file) ? fs.statSync(file).size : 0;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const sources: Record<string, string> = args.length
    ? Object.fromEntries(args.map((a) => a.split(/=(.*)/s).slice(0, 2) as [string, string]))
    : DEFAULT_SOURCES;
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'motif-bench-'));
  const motif = Motif.open({ home, env: {} });
  const report: Record<string, unknown> = { date: new Date().toISOString(), node: process.version, platform: `${process.platform}-${process.arch}`, home };

  console.log(`Indexing into ${home}`);
  const indexing: Record<string, unknown>[] = [];
  for (const [id, input] of Object.entries(sources)) {
    const t0 = performance.now();
    const added = await motif.addSource(input, { name: id });
    const total = performance.now() - t0;
    const unchanged = motif.indexOne(id);
    const forced = motif.indexOne(id, { force: true });
    const row = {
      source: id,
      components: added.source.componentCount,
      files: added.index?.filesScanned,
      addMs: Math.round(total),
      indexMs: added.index?.durationMs,
      unchangedMs: unchanged.durationMs,
      forcedWithCacheMs: forced.durationMs,
      forcedFilesParsed: forced.filesAnalyzed,
    };
    indexing.push(row);
    console.log(`  ${id}: ${row.components} components from ${row.files} files; add ${row.addMs} ms (index ${row.indexMs} ms), no-op reindex ${row.unchangedMs} ms, forced reindex ${row.forcedWithCacheMs} ms`);
  }
  report.indexing = indexing;

  motif.store.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  const dbBytes = fileSize(motif.paths.database) + fileSize(`${motif.paths.database}-wal`);
  const totalComponents = motif.store.countComponents();
  report.index = { components: totalComponents, databaseBytes: dbBytes, bytesPerComponent: Math.round(dbBytes / Math.max(1, totalComponents)) };
  console.log(`\nIndex: ${totalComponents} components, database ${(dbBytes / 1024 / 1024).toFixed(1)} MiB (${Math.round(dbBytes / Math.max(1, totalComponents))} bytes per component)`);

  const latencies: number[] = [];
  for (let run = 0; run < LATENCY_RUNS; run++) {
    for (const { query } of LABELLED) {
      const t = performance.now();
      motif.search(query, {}, { limit: 10 });
      latencies.push(performance.now() - t);
    }
  }
  report.latencyMs = { runs: latencies.length, p50: +percentile(latencies, 50).toFixed(2), p95: +percentile(latencies, 95).toFixed(2), max: +Math.max(...latencies).toFixed(2) };
  console.log(`Latency over ${latencies.length} searches: p50 ${percentile(latencies, 50).toFixed(1)} ms, p95 ${percentile(latencies, 95).toFixed(1)} ms, max ${Math.max(...latencies).toFixed(1)} ms`);

  const known = new Set(Object.keys(sources));
  const perQuery: Record<string, unknown>[] = [];
  let hit1 = 0;
  let hit5 = 0;
  let mrr = 0;
  let p5 = 0;
  let recall = 0;
  let recallQueries = 0;
  let evaluated = 0;
  console.log('\nquery                                     hit@1 hit@5   RR   P@5  R@10  top result');
  for (const { query, relevant } of LABELLED) {
    const inScope = relevant.filter((r) => typeof r !== 'string' || known.has(r.split('/')[0]!));
    if (inScope.length === 0) continue;
    evaluated++;
    const ids = motif.search(query, {}, { limit: 10 }).results.map((r) => r.id);
    const firstHit = ids.findIndex((id) => isRelevant(id, inScope));
    const rr = firstHit >= 0 ? 1 / (firstHit + 1) : 0;
    const precision = ids.slice(0, 5).filter((id) => isRelevant(id, inScope)).length / 5;
    const exact = inScope.filter((r): r is string => typeof r === 'string' && motif.store.db.prepare('SELECT 1 FROM components WHERE id = ?').get(r) !== undefined);
    const rec = exact.length ? exact.filter((r) => ids.includes(r)).length / exact.length : null;
    hit1 += firstHit === 0 ? 1 : 0;
    hit5 += firstHit >= 0 && firstHit < 5 ? 1 : 0;
    mrr += rr;
    p5 += precision;
    if (rec != null) {
      recall += rec;
      recallQueries++;
    }
    perQuery.push({ query, top: ids.slice(0, 5), reciprocalRank: rr, precisionAt5: precision, recallAt10: rec });
    console.log(`${query.padEnd(42)} ${firstHit === 0 ? '  yes' : '   no'} ${firstHit >= 0 && firstHit < 5 ? '  yes' : '   no'} ${rr.toFixed(2).padStart(5)} ${precision.toFixed(2).padStart(5)} ${rec == null ? '    -' : rec.toFixed(2).padStart(5)}  ${ids[0] ?? '-'}`);
  }
  const quality = {
    queries: evaluated,
    hitAt1: +(hit1 / evaluated).toFixed(3),
    hitAt5: +(hit5 / evaluated).toFixed(3),
    mrrAt10: +(mrr / evaluated).toFixed(3),
    precisionAt5: +(p5 / evaluated).toFixed(3),
    recallAt10: recallQueries ? +(recall / recallQueries).toFixed(3) : null,
  };
  report.quality = quality;
  report.perQuery = perQuery;
  console.log(`\nQuality over ${evaluated} labelled queries: hit@1 ${quality.hitAt1}, hit@5 ${quality.hitAt5}, MRR@10 ${quality.mrrAt10}, P@5 ${quality.precisionAt5}, R@10 ${quality.recallAt10}`);
  console.log('P@5 counts only labelled components as relevant, so it understates quality when a library has unlabelled good matches.');

  motif.close();
  const outDir = path.resolve('bench-results');
  fs.mkdirSync(outDir, { recursive: true });
  const outFile = path.join(outDir, `${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  fs.writeFileSync(outFile, `${JSON.stringify(report, null, 2)}\n`);
  fs.rmSync(home, { recursive: true, force: true });
  console.log(`\nWrote ${outFile}`);
}

await main();
