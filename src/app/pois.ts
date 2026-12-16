import * as THREE from 'three';
import type { Poi } from '../core/types.ts';

/**
 * Landmark labels on the globe: a dot on the feature, a short leader and the name with a one-line note.
 * Shown from orbit only (they fade out as you descend), hidden behind the limb, and decluttered by rank so
 * the strongest feature wins when two labels would overlap.
 */
export class PoiLabels {
  private items: { poi: Poi; el: HTMLDivElement; w: number }[] = [];
  private width = 0;
  private height = 0;
  private p = new THREE.Vector3();
  private camDir = new THREE.Vector3();
  enabled = true;

  constructor(private root: HTMLElement) {}

  set(pois: Poi[]) {
    this.width = 0;
    this.root.replaceChildren();
    this.items = pois.map((poi) => {
      const el = document.createElement('div');
      el.className = `poi poi-${poi.kind}`;
      el.innerHTML = `<i></i><div><b></b><span></span></div>`;
      el.querySelector('b')!.textContent = poi.name;
      el.querySelector('span')!.textContent = poi.text;
      this.root.appendChild(el);
      return { poi, el, w: 0 };
    });
  }

  /** radiusKm: datum radius; altitude: camera height above the datum (km). */
  update(camera: THREE.PerspectiveCamera, radiusKm: number, altitude: number, width: number, height: number) {
    // Globe zoom only: fully shown from ~1 R up, gone below ~0.45 R.
    const zoomK = this.enabled ? THREE.MathUtils.smoothstep(altitude / radiusKm, 0.45, 1.0) : 0;
    this.root.style.opacity = String(zoomK);
    if (zoomK <= 0 || this.root.hidden) return;
    // Measure both lines, including the longer descriptions. Read all widths
    // before writing positions so there is no per-label layout during a drag.
    if (this.width !== width || this.height !== height) {
      this.height = height;
      this.width = width;
      for (const it of this.items) it.w = 40 + it.el.querySelector('div')!.offsetWidth;
    }
    const compact = width <= 900 || height <= 680;
    const limit = width < 640 ? 1 : compact ? 2 : 3;
    const D = camera.position.length();
    this.camDir.copy(camera.position).divideScalar(D);
    const cosHorizon = radiusKm / D;
    const placed: { x: number; y: number; w: number }[] = [];
    for (const it of this.items) {
      it.el.style.visibility = '';
      if (placed.length >= limit) continue;
      const d = it.poi.dir;
      const c = d[0] * this.camDir.x + d[1] * this.camDir.y + d[2] * this.camDir.z;
      // Behind the limb (with a margin so labels do not sit on the silhouette).
      const limb = THREE.MathUtils.smoothstep(c - cosHorizon, 0.03, 0.18);
      if (limb <= 0) continue;
      this.p.set(d[0], d[1], d[2]).multiplyScalar(radiusKm).project(camera);
      if (this.p.z > 1) continue;
      const x = (this.p.x * 0.5 + 0.5) * width;
      const y = (-this.p.y * 0.5 + 0.5) * height;
      const edge = width < 790 ? 12 : 90;
      if (y < (compact ? 165 : 125) || y > height - (compact ? 140 : 130)) continue;
      // Lead outward from the centre, reversing near a viewport edge.
      let left = x < width / 2;
      if (left && x - it.w < edge) left = false;
      else if (!left && x + it.w > width - edge) left = true;
      const start = left ? x - it.w : x;
      if (start < edge || start + it.w > width - edge) continue;
      if (start < 310 && (y < 425 || y > height - 270) && !compact) continue;
      if (placed.some(q => start < q.x + q.w + 12 && q.x < start + it.w + 12 && Math.abs(y - q.y) < 54)) continue;
      placed.push({ x: start, y, w: it.w });
      it.el.classList.toggle('left', left);
      it.el.style.visibility = 'visible';
      it.el.style.opacity = String(limb);
      it.el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
    }
  }
}
