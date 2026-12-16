import { MathUtils, Vector3 } from 'three';
import type { Poi } from '../core/types.ts';

/** Photograph the strongest non-polar landmark a little off centre. The sun is
 * 62° off the viewing axis, toward the upper left, even at high latitudes. */
export function openingOrbit(pois: Poi[]) {
  const feature = pois.find(p => p.kind !== 'cap');
  const [x, y, z] = feature?.dir ?? [0, 0.24, 1];
  const lat = MathUtils.clamp(Math.asin(y) - 0.10, -0.8, 0.8);
  const lon = Math.atan2(x, z) - 0.18;
  const eye = new Vector3().setFromSphericalCoords(1, Math.PI / 2 - lat, lon);
  const east = new Vector3(Math.cos(lon), 0, -Math.sin(lon));
  const north = new Vector3().crossVectors(eye, east);
  const phase = MathUtils.degToRad(62);
  const light = north.multiplyScalar(0.55).sub(east).normalize()
    .multiplyScalar(Math.sin(phase)).addScaledVector(eye, Math.cos(phase));
  return {
    lat, lon,
    sunAzimuth: MathUtils.radToDeg(Math.atan2(light.x, light.z)),
    sunElevation: MathUtils.radToDeg(Math.asin(light.y)),
  };
}

/** Fit the apparent disc, allowing room for the picker and for irregular bodies.
 * The angular radius of a sphere at distance D is asin(R / D). */
export function orbitAltitude(radius: number, width: number, height: number, fov: number, peak = 0) {
  const margin = height <= 540 ? 72 : 112;
  const diameter = Math.min(width * 0.86, height * 0.74, Math.max(height * 0.55, height - 2 * margin));
  const angle = Math.atan(diameter / height * Math.tan(MathUtils.degToRad(fov / 2)));
  // Allow ordinary relief to fill the margin, and pull back for distorted figures.
  return Math.max(radius, radius * 0.95 + peak) / Math.sin(angle) - radius;
}
