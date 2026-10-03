import type { ComponentRecord, DetectionStrategy } from '../../shared/types.js';
import { assembleRecord, DocIndex, ExampleIndex } from './assemble.js';
import { Claims, type Candidate, type ComponentDetector } from './candidate.js';
import { ConventionDetector, MetaJsonDetector } from './conventions.js';
import { RegistryDetector } from './registry.js';
import { TransitionsDetector } from './transitions.js';
import type { Workspace } from './workspace.js';

export interface AnalyzeResult {
  records: ComponentRecord[];
  detectors: Record<string, number>;
}

/**
 * Detectors run in order. Each claims the paths it explains so later, less
 * reliable detectors do not produce duplicates from the same files.
 * Repository-specific adapters go first in this list.
 */
export function defaultDetectors(strategy: DetectionStrategy = 'auto', extra: ComponentDetector[] = []): ComponentDetector[] {
  const detectors: ComponentDetector[] = [...extra, new TransitionsDetector()];
  if (strategy === 'auto' || strategy === 'registry') detectors.push(new RegistryDetector());
  detectors.push(new MetaJsonDetector());
  if (strategy === 'auto' || strategy === 'convention') detectors.push(new ConventionDetector());
  return detectors;
}

export function analyzeWorkspace(ws: Workspace, detectors: ComponentDetector[] = defaultDetectors()): AnalyzeResult {
  const claims = new Claims();
  const candidates: Candidate[] = [];
  const counts: Record<string, number> = {};
  const keys = new Set<string>();
  for (const detector of detectors) {
    const found = detector.detect(ws, claims);
    counts[detector.name] = found.length;
    for (const candidate of found) {
      if (keys.has(candidate.key)) continue;
      keys.add(candidate.key);
      candidates.push(candidate);
    }
  }
  const docIndex = new DocIndex(ws);
  docIndex.prepare(candidates);
  const exampleIndex = new ExampleIndex(ws);
  const records = candidates.map((candidate) => assembleRecord(ws, candidate, docIndex, exampleIndex));
  records.sort((a, b) => a.key.localeCompare(b.key));
  return { records, detectors: counts };
}
