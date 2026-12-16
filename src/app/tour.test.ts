import { describe, expect, it, vi } from 'vitest';
import { Vector3 } from 'three';
import { sampleDir } from '../core/cube.ts';
import { GEN_PRESETS, presetParams } from '../gen/params.ts';
import { generatePlanetSync } from '../gen/pipeline.ts';
import { Tour } from './tour.ts';
import { planTour, type TourWorld } from './tourPlan.ts';

const sphere: TourWorld = {
  name: 'Test', archetype: 'Rust', radius: 500, sun: new Vector3(0, 1, 0),
  pois: [], surface: () => 500,
};

describe('tour direction', () => {
  it.each(Object.keys(GEN_PRESETS))('keeps the camera moving above the surface on %s', archetype => {
    const data = generatePlanetSync(presetParams(archetype, { seed: 2, resolution: 32 }));
    const { height, N } = data;
    const radius = data.radius / 1000;
    const kind = data.info!.look.seaKind;
    const sea = kind === 'water' || kind === 'lava' ? kind : undefined;
    const surface = (n: Vector3) => {
      const km = sampleDir(height, N, n.x, n.y, n.z) / 1000;
      return radius + (kind === 'none' ? km : Math.max(0, km));
    };
    const chapters = planTour({ ...sphere, radius, surface, sea, pois: data.info!.pois ?? [] });
    for (const chapter of chapters) {
      let gap = Infinity;
      let error = 0;
      const first = chapter.sample(0, 16 / 9, .414);
      for (let i = 0; i <= 100; i++) {
        const { up, forward, distance, pitch } = chapter.sample(i / 100, 16 / 9, .414);
        gap = Math.min(gap, distance - surface(up));
        error = Math.max(error, Math.abs(up.length() - 1), Math.abs(forward.length() - 1),
          Math.abs(up.dot(forward)), Math.max(0, Math.abs(pitch) - Math.PI / 2));
      }
      expect(gap).toBeGreaterThan(1);
      expect(error).toBeLessThan(1e-6);
      expect(first.up.angleTo(chapter.sample(1, 16 / 9, .414).up)).toBeGreaterThan(.001);
    }
  });

  it('brings the star out from behind an unlabelled world in portrait and landscape', () => {
    const shots = planTour(sphere);
    const end = shots[shots.length - 1];
    for (const aspect of [.46, 1.78]) {
      const offset = (t: number) => {
        const { up, distance } = end.sample(t, aspect, .414);
        return up.cross(sphere.sun).length() * distance;
      };
      expect(offset(0)).toBeLessThan(sphere.radius);
      expect(offset(1)).toBeGreaterThan(sphere.radius);
    }
  });

  it('only selects a lava coast where the sea meets land', () => {
    const wet = planTour({ ...sphere, sea: 'lava', surface: n => 500 + Math.max(0, n.x * 60) });
    const dry = planTour({ ...sphere, sea: 'lava', surface: () => 510 });
    expect(wet.filter(c => c.lavaCloseup)).toHaveLength(2);
    expect(dry.some(c => c.lavaCloseup)).toBe(false);
  });
});

describe('tour clock', () => {
  it('pauses, skips, plays a cue once and ends without a pending callback', () => {
    const done = vi.fn(), cue = vi.fn();
    const tour = new Tour(done, cue);
    tour.start(sphere);
    const first = tour.update(3, 1.5, 45);
    tour.paused = true;
    expect(tour.update(20, 1.5, 45)).toEqual(first);
    tour.jump(tour.count - 1);
    expect(tour.progress).toBeCloseTo(50 / 60);
    tour.paused = false;
    tour.update(4, 1.5, 45);
    tour.update(1, 1.5, 45);
    expect(cue.mock.calls).toEqual([['arrival']]);
    expect(tour.update(5, 1.5, 45)).toBeUndefined();
    tour.stop();
    expect(done).toHaveBeenCalledTimes(1);
    expect(tour.active).toBe(false);
  });
});
