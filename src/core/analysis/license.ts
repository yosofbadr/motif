import type { LicenseInfo } from '../../shared/types.js';

interface LicenseRule {
  spdx: string;
  name: string;
  test: (text: string) => boolean;
}

const PERMISSIVE = /^(MIT|ISC|BSD-[23]-Clause|0BSD|Unlicense|Apache-2\.0|Zlib|CC0-1\.0)$/;

/** Whether keeping the notice is all it asks. False for copyleft, extra terms and texts motif does not recognise. */
export function isPermissive(license: LicenseInfo): boolean {
  return !license.restrictions?.length && PERMISSIVE.test(license.spdx ?? '');
}

/** Ordered: more specific texts first. `text` is lowercased with collapsed whitespace. */
const RULES: LicenseRule[] = [
  { spdx: 'AGPL-3.0', name: 'GNU Affero General Public License v3.0', test: (t) => t.includes('gnu affero general public license') },
  { spdx: 'LGPL-3.0', name: 'GNU Lesser General Public License v3.0', test: (t) => t.includes('gnu lesser general public license') && t.includes('version 3') },
  { spdx: 'LGPL-2.1', name: 'GNU Lesser General Public License v2.1', test: (t) => t.includes('gnu lesser general public license') },
  { spdx: 'GPL-3.0', name: 'GNU General Public License v3.0', test: (t) => t.includes('gnu general public license') && t.includes('version 3') },
  { spdx: 'GPL-2.0', name: 'GNU General Public License v2.0', test: (t) => t.includes('gnu general public license') },
  { spdx: 'MPL-2.0', name: 'Mozilla Public License 2.0', test: (t) => t.includes('mozilla public license') },
  { spdx: 'Apache-2.0', name: 'Apache License 2.0', test: (t) => t.includes('apache license') && t.includes('version 2.0') },
  { spdx: 'Unlicense', name: 'The Unlicense', test: (t) => t.includes('free and unencumbered software released into the public domain') },
  { spdx: 'CC0-1.0', name: 'Creative Commons Zero v1.0', test: (t) => t.includes('cc0 1.0') || t.includes('creative commons zero') },
  { spdx: 'CC-BY-NC-4.0', name: 'Creative Commons Attribution-NonCommercial 4.0', test: (t) => t.includes('attribution-noncommercial') },
  { spdx: 'CC-BY-4.0', name: 'Creative Commons Attribution 4.0', test: (t) => t.includes('creative commons attribution 4.0') },
  { spdx: 'ISC', name: 'ISC License', test: (t) => t.includes('permission to use, copy, modify, and/or distribute this software for any purpose') },
  {
    spdx: 'BSD-3-Clause',
    name: 'BSD 3-Clause License',
    test: (t) => t.includes('redistribution and use in source and binary forms') && t.includes('neither the name'),
  },
  { spdx: 'BSD-2-Clause', name: 'BSD 2-Clause License', test: (t) => t.includes('redistribution and use in source and binary forms') },
  {
    spdx: 'MIT',
    name: 'MIT License',
    test: (t) => t.includes('permission is hereby granted, free of charge') && t.includes('the above copyright notice and this permission notice shall be included'),
  },
];

/** Phrases that mean the base licence has been changed. */
const RESTRICTION_MARKERS: { pattern: RegExp; label: string }[] = [
  { pattern: /commons clause/, label: 'Commons Clause: selling the software or the components themselves is restricted' },
  { pattern: /non-?commercial/, label: 'Non-commercial use only' },
  { pattern: /(?:you may not|shall not|must not|are not permitted to) (?:sell|resell|redistribute|sublicense)/, label: 'Restricts selling or redistribution' },
  { pattern: /as part of an application, website, or product/, label: 'Grant limited to use inside an application, website or product' },
];

function normalize(text: string): string {
  return text.toLowerCase().replace(/[*_#`>]/g, ' ').replace(/\s+/g, ' ');
}

/** A first line that names a licence other than the standard one the text contains. */
function isCustomTitle(title: string, rule: LicenseRule): boolean {
  const t = title.toLowerCase();
  if (!/\blicen[cs]e\b/.test(t)) return false;
  const known = [rule.spdx.toLowerCase(), rule.name.toLowerCase(), rule.spdx.split('-')[0]!.toLowerCase()];
  return !known.some((word) => t.includes(word)) && !/^(the )?licen[cs]e$/.test(t) && !t.includes('commons clause');
}

/** Classify the text of a LICENSE-like file. */
export function classifyLicenseText(text: string, path?: string): LicenseInfo {
  const normalized = normalize(text);
  const restrictions = RESTRICTION_MARKERS.filter((marker) => marker.pattern.test(normalized)).map((marker) => marker.label);
  const rule = RULES.find((candidate) => candidate.test(normalized));

  if (rule && restrictions.length === 0) {
    return { spdx: rule.spdx, name: rule.name, basis: 'license-file', path, confidence: 'high' };
  }
  const title = text.split('\n').map((line) => line.trim()).find(Boolean)?.replace(/^#+\s*/, '').slice(0, 80) ?? '';
  if (rule && restrictions.length > 0 && isCustomTitle(title, rule)) {
    // A licence of its own that quotes a standard text for part of the
    // repository, for example "Transitions.dev License" with an MIT section.
    return {
      spdx: null,
      name: title,
      basis: 'license-file',
      path,
      confidence: 'medium',
      restrictions,
      notes: [`A custom licence. It quotes the ${rule.spdx} text for part of the repository, but it is not ${rule.spdx}. Read it before reuse.`],
    };
  }
  if (rule && restrictions.length > 0) {
    const commons = restrictions.some((r) => r.startsWith('Commons Clause'));
    return {
      spdx: null,
      name: commons ? `${rule.spdx} + Commons Clause` : `${rule.spdx} with additional terms`,
      basis: 'license-file',
      path,
      confidence: 'high',
      restrictions,
      notes: ['The licence text modifies a standard licence. It is not equivalent to the standard licence. Read it before reuse.'],
    };
  }
  return {
    spdx: null,
    name: title || 'Unrecognised licence',
    basis: 'license-file',
    path,
    confidence: 'low',
    restrictions: restrictions.length ? restrictions : undefined,
    notes: ['Licence text was not recognised. Treat it as unknown until you read it.'],
  };
}

/** Licence declared in package.json. Medium confidence: no licence text was checked. */
export function licenseFromPackageJson(value: unknown, path: string): LicenseInfo | null {
  let id: string | null = null;
  if (typeof value === 'string') id = value.trim();
  else if (value && typeof value === 'object' && typeof (value as { type?: unknown }).type === 'string') {
    id = String((value as { type: string }).type).trim();
  }
  if (!id || /^UNLICENSED$/i.test(id)) {
    return id
      ? { spdx: null, name: 'UNLICENSED (proprietary)', basis: 'package-json', path, confidence: 'medium' }
      : null;
  }
  if (/^SEE LICEN[CS]E IN/i.test(id)) return null;
  return {
    spdx: /^[A-Za-z0-9.+\-() ]+$/.test(id) ? id : null,
    name: id,
    basis: 'package-json',
    path,
    confidence: 'medium',
    notes: ['Declared in package.json; no licence file was found next to it.'],
  };
}

/** Weak signal: a README that says "MIT license" or similar. */
export function licenseFromReadme(text: string, path: string): LicenseInfo | null {
  const section = /#+\s*licen[cs]e\s*\n+([\s\S]{0,400})/i.exec(text);
  if (!section) return null;
  const snippet = normalize(section[1]!);
  const known = ['MIT', 'Apache-2.0', 'ISC', 'BSD-3-Clause', 'BSD-2-Clause', 'MPL-2.0', 'GPL-3.0', 'Unlicense'];
  const found = known.find((id) => snippet.includes(id.toLowerCase().replace('-2.0', '')) || snippet.includes(id.toLowerCase()));
  if (!found) return null;
  return {
    spdx: null,
    name: `${found} (stated in README only)`,
    basis: 'readme',
    path,
    confidence: 'low',
    notes: [`The README says ${found}, but no licence file was found. Treat it as unverified.`],
  };
}

export const UNKNOWN_LICENSE: LicenseInfo = {
  spdx: null,
  name: 'Unknown',
  basis: 'none',
  confidence: 'none',
  notes: ['No licence information was found. Do not assume reuse is permitted.'],
};

export function isLicenseFileName(name: string): boolean {
  return /^(licen[cs]e|copying)(\.(md|txt|markdown))?$/i.test(name) || /^licen[cs]e-mit/i.test(name);
}
