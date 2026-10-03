import { describe, expect, test } from 'vitest';
import { classifyLicenseText, licenseFromPackageJson } from '../../src/core/analysis/license.js';
import { licenseGuidance } from '../../src/core/motif.js';
import { MIT } from '../helpers/fixtures.js';

describe('licence detection', () => {
  test('MIT text', () => {
    expect(classifyLicenseText(MIT, 'LICENSE')).toMatchObject({ spdx: 'MIT' });
  });

  test('Commons Clause is restricted, not plain MIT', () => {
    const info = classifyLicenseText(`${MIT}\n"Commons Clause" License Condition v1.0\n\nThe Software is provided to you by the Licensor under the License, as defined below, subject to the following condition. Without limiting other conditions in the License, the grant of rights under the License will not include, and the License does not grant to you, the right to Sell the Software.`, 'LICENSE.md');
    expect(info.restrictions?.length).toBeGreaterThan(0);
    expect(licenseGuidance(info)).toMatch(/restrictions/);
  });

  test('a custom licence that quotes MIT for part of the repository is named by its title', () => {
    const text = `Transitions.dev License\n\nYou may not redistribute the library itself.\n\n2. Tooling: MIT License\n\n${MIT}`;
    const info = classifyLicenseText(text, 'LICENSE');
    expect(info).toMatchObject({ spdx: null, name: 'Transitions.dev License', restrictions: ['Restricts selling or redistribution'] });
    // A standard title keeps the standard label.
    expect(classifyLicenseText(`MIT License\n\n${MIT}\nYou may not resell the components.`, 'LICENSE').name).toBe('MIT with additional terms');
  });

  test('unrecognised text is not treated as permissive', () => {
    const info = classifyLicenseText('All rights reserved. Do not redistribute.', 'LICENSE');
    expect(info.spdx).toBeNull();
    expect(licenseGuidance(info)).not.toMatch(/permissive/);
  });

  test('package.json licence field', () => {
    expect(licenseFromPackageJson('Apache-2.0', 'package.json')).toMatchObject({ spdx: 'Apache-2.0' });
    expect(licenseFromPackageJson({ type: 'MIT' }, 'package.json')).toMatchObject({ spdx: 'MIT' });
    expect(licenseFromPackageJson('UNLICENSED', 'package.json')).toMatchObject({ spdx: null });
    expect(licenseFromPackageJson(undefined, 'package.json')).toBeNull();
  });

  test('no licence means unknown guidance', () => {
    expect(licenseGuidance(null)).toMatch(/unknown/i);
  });
});
