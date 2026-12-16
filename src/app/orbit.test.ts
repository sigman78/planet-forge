import { describe, expect, it } from 'vitest';
import { MathUtils, Vector3 } from 'three';
import { openingOrbit, orbitAltitude } from './orbit.ts';
import type { Poi } from '../core/types.ts';

describe('opening orbit', () => {
  it('keeps the featured terrain visible under raking light across latitudes', () => {
    for (const y of [-1, -0.7, 0, 0.7, 1]) {
      const dir: Poi['dir'] = [0, y, -Math.sqrt(1 - y * y)];
      const poi = { kind: 'basin', dir, name: 'Basin', text: '', rank: 1, radius: 0.1 };
      const { lat, lon, sunAzimuth, sunElevation } = openingOrbit([poi]);
      const eye = new Vector3().setFromSphericalCoords(1, Math.PI / 2 - lat, lon);
      const sun = new Vector3().setFromSphericalCoords(1, MathUtils.degToRad(90 - sunElevation), MathUtils.degToRad(sunAzimuth));
      expect(MathUtils.radToDeg(eye.angleTo(sun))).toBeCloseTo(62);
      expect(eye.dot(new Vector3(...dir))).toBeGreaterThan(0.7);
    }
  });

  it('fits the projected silhouette on both axes, including on portrait screens', () => {
    for (const [w, h] of [[390, 844], [1440, 900], [832, 375]]) {
      for (const peak of [0, 25, 122]) {
        const altitude = orbitAltitude(500, w, h, 45, peak);
        const angle = Math.asin((500 + peak) / (500 + altitude));
        const diameter = h * Math.tan(angle) / Math.tan(Math.PI / 8);
        expect(diameter).toBeLessThan(w * 0.94);
        expect(diameter).toBeLessThan(h * 0.8);
        expect(diameter).toBeGreaterThan(Math.min(w, h) * 0.55);
      }
    }
  });
});
