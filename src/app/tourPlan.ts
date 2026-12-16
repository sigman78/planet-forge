import { MathUtils, Vector3 } from 'three';
import type { Poi } from '../core/types.ts';
import type { CameraShot } from '../render/controls.ts';

export interface TourWorld {
  name: string;
  archetype: string;
  radius: number;
  sun: Vector3;
  pois: Poi[];
  sea?: 'lava' | 'water';
  /** Displaced radius in km, including water and a margin for fine relief. */
  surface(dir: Vector3): number;
}

export interface Chapter {
  title: string;
  detail: string;
  duration: number;
  lavaCloseup?: boolean;
  cue?: { at: number; sound: 'arrival' | 'orbit' };
  /** t is local shot time in [0,1]. The lens is the tangent of half the vertical FOV. */
  sample(t: number, aspect: number, lens: number): CameraShot;
}

const { clamp, lerp, degToRad } = MathUtils;
const dir = (p: Poi) => new Vector3(...p.dir);
const ease = (t: number) => t * t * (3 - 2 * t);
// Start and end already moving, so adjacent cuts don't feel like a series of stops.
const glide = (t: number) => lerp(t, ease(t), .32);

function tangent(n: Vector3, v: Vector3) {
  const t = v.clone().addScaledVector(n, -n.dot(v));
  if (t.lengthSq() < 1e-10) t.crossVectors(n, Math.abs(n.y) < .9 ? new Vector3(0, 1, 0) : new Vector3(1, 0, 0));
  return t.normalize();
}

function walk(n: Vector3, along: Vector3, angle: number) {
  return n.clone().multiplyScalar(Math.cos(angle)).addScaledVector(along, Math.sin(angle));
}

/** Preflight a ground track. Smooth a rolling maximum instead of following each
 * height sample: the camera begins climbing before it reaches the ridge. */
function clearance(track: (t: number) => Vector3, world: TourWorld, gap: number) {
  const count = 160;
  const heights = Array.from({ length: count + 1 }, (_, i) => world.surface(track(i / count)));
  const envelope = heights.map((_, i) => Math.max(...heights.slice(Math.max(0, i - 14), i + 15)));
  const path = envelope.map((_, i) => {
    let sum = 0;
    for (let j = -12; j <= 12; j++) sum += envelope[clamp(i + j, 0, count)] * (13 - Math.abs(j));
    return sum / 169 + gap;
  });
  return (t: number) => {
    const i = Math.min(count - 1, Math.floor(t * count));
    return lerp(path[i], path[i + 1], t * count - i);
  };
}

/** Find a shoreline from the actual sea-clamped surface. Prefer shores
 * near the day-night boundary, where the land has relief and lava glows. */
function findCoast({ sea, surface, sun, radius }: TourWorld) {
  if (!sea) return;
  let best = -Infinity;
  let shore: Vector3 | undefined;
  const samples = 2048;
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < samples; i++) {
    const n = new Vector3().setFromSphericalCoords(1, Math.acos(1 - (2 * i + 1) / samples), i * goldenAngle);
    const daylight = n.dot(sun);
    if ((daylight < .15 && sea === 'water') || surface(n) > radius) continue;
    const light = tangent(n, sun);
    for (let j = 0; j < 6; j++) {
      const across = light.clone().applyAxisAngle(n, j * Math.PI / 3);
      const land = walk(n, across, .09);
      const rise = (surface(land) - radius) / radius;
      if (rise <= .002) continue;
      const score = Math.min(.03, rise) - .06 * Math.abs(daylight - .28);
      if (score <= best) continue;
      best = score;
      let water = 0, dry = .09;
      for (let k = 0; k < 8; k++) {
        const mid = (water + dry) * .5;
        if (surface(walk(n, across, mid)) > radius) dry = mid;
        else water = mid;
      }
      shore = walk(n, across, water);
    }
  }
  return shore;
}

/** Find a lit transect with actual relief. A named centre may be a flat crater
 * floor, so also try the flanks and prefer a changing foreground. */
function lowPass(world: TourWorld, centre: Vector3, size: number, coastal: boolean) {
  const { sun, radius: R, surface } = world;
  const light = tangent(centre, sun);
  const span = clamp(110 / R, .065, .17);
  let best = -Infinity;
  let start = centre, along = light;
  for (const offset of [0, -.45, .45, .8]) {
    const mid = walk(centre, light, offset * Math.min(size, .17));
    for (const turn of [-1.35, 1.35, -.86, .86]) {
      const axis = tangent(mid, sun).applyAxisAngle(mid, turn);
      let wet = 0, variation = 0, previous = surface(walk(mid, axis, -span / 2));
      for (let i = 1; i <= 32; i++) {
        const r = surface(walk(mid, axis, span * (i / 32 - .5)));
        if (r <= R) wet++;
        variation += Math.abs(r - previous);
        previous = r;
      }
      // Avoid a single giant cliff dominating an otherwise empty shot.
      const coast = coastal ? Math.min(wet, 32 - wet) / 16 : 0;
      const score = Math.min(variation, R * span * .22) - Math.abs(mid.dot(sun) - .35) * R * .012 + coast * R * .05;
      if (score > best) {
        best = score;
        start = mid;
        along = axis;
      }
    }
  }
  const track = (t: number) => walk(start, along, span * (t - .5));
  const gap = clamp(R * span * .035, 2.2, 7);
  const floor = clearance(track, world, gap);
  return (t: number): CameraShot => {
    const up = track(t);
    const distance = Math.max(floor(t), surface(up) + gap);
    const forward = tangent(up, track(t + .1)).applyAxisAngle(up, .18 * Math.sin(t * Math.PI * 1.5));
    return {
      up, forward, distance: distance + gap * (1.5 * (1 - t) ** 3 + .65 * t ** 4),
      pitch: degToRad(lerp(28, 11, ease(t))),
    };
  };
}

export function planTour(world: TourWorld): Chapter[] {
  const { name, archetype, radius: R, sun, surface, pois } = world;
  // POIs are ranked by the generator. Favour side light, then a second,
  // geographically separate kind of landform for the tighter tracking shot.
  const lit = pois.filter(p => dir(p).dot(sun) > .18 && p.kind !== 'cap');
  const hero = lit.find(p => dir(p).dot(sun) < .78) ?? lit[0];
  const side = tangent(sun, hero ? dir(hero) : new Vector3(0, 1, 0));
  const focus = hero ? dir(hero) : walk(sun, side, 1.08);
  const others = lit.filter(p => p !== hero && dir(p).dot(focus) < .975);
  const second = others.find(p => p.kind !== hero?.kind) ?? others[0];
  const shore = findCoast(world);
  const target = shore ?? (second ? dir(second) : walk(sun, side.clone().applyAxisAngle(sun, .7), 1.12));
  const scale = shore ? .155 : clamp(second?.radius ?? .2, .055, .32);
  const cross = tangent(focus, sun).applyAxisAngle(focus, 1.42);
  const focusR = surface(focus);
  const targetR = surface(target);
  const skim = lowPass(world, shore ?? focus, shore ? .075 : hero?.radius ?? .13, !!shore);

  // In the sun's projection, the star clears the limb when the camera's
  // transverse displacement exceeds the terrain silhouette in this plane.
  const limb = side.clone().applyAxisAngle(sun, -.5);
  let edge = 0;
  for (let i = -128; i <= 128; i++) {
    const a = i / 128 * Math.PI / 2;
    edge = Math.max(edge, surface(walk(limb, sun, a)) * Math.cos(a));
  }

  return [
    {
      title: name, detail: `${archetype}  ·  ${Math.round(R).toLocaleString('en-US')} km radius`, duration: 9,
      sample(t, aspect, lens) {
        const u = glide(t);
        const up = walk(sun, side, degToRad(lerp(106, 58, u)));
        const forward = tangent(up, sun).applyAxisAngle(up, lerp(-.84, -1.13, u));
        const angularRadius = Math.atan(lens * Math.min(1, aspect) * lerp(.72, 1.08, u));
        return { up, forward, distance: R / Math.sin(angularRadius), pitch: Math.PI / 2 };
      },
    },
    {
      title: hero?.name ?? 'The sunlit limb', detail: hero?.text ?? 'Orbital approach', duration: 10,
      sample(t, aspect) {
        const u = glide(t);
        const offset = lerp(.78, .115, u);
        const up = walk(focus, cross, offset);
        const forward = tangent(up, focus).applyAxisAngle(up, lerp(-.28, .05, u) * Math.min(1, aspect));
        const distance = Math.max(focusR + R * lerp(.49, .086, u), surface(up) + R * .055);
        const dip = Math.atan2(distance - focusR * Math.cos(offset), focusR * Math.sin(offset));
        return { up, forward, distance, pitch: dip + lerp(.15, .025, u) };
      },
    },
    {
      title: shore ? (world.sea === 'lava' ? 'Lava coast' : 'Shoreline') : second?.name ?? 'High terrain',
      detail: shore ? 'Oblique pass' : second?.text ?? 'Oblique pass', duration: 10,
      lavaCloseup: !!shore && world.sea === 'lava',
      sample(t, aspect) {
        const u = glide(t);
        const radial = tangent(target, sun).applyAxisAngle(target, lerp(.68, 2.14, u));
        const offset = scale * lerp(1.22, .8, u);
        const up = walk(target, radial, offset);
        const distance = Math.max(targetR + R * scale * lerp(.85, .56, u), surface(up) + R * .04);
        const pitch = Math.atan2(distance - targetR * Math.cos(offset), targetR * Math.sin(offset));
        const forward = tangent(up, target).applyAxisAngle(up, lerp(.18, -.18, u) * Math.min(1, aspect));
        return { up, forward, distance, pitch };
      },
    },
    {
      title: 'Low flight', detail: shore ? name : hero ? `Near ${hero.name}` : 'Surface traverse', duration: 12,
      lavaCloseup: !!shore && world.sea === 'lava',
      sample: skim,
    },
    {
      title: 'The terminator', detail: 'Boundary of day and night', duration: 9,
      cue: { at: .1, sound: 'orbit' },
      sample(t) {
        const u = glide(t);
        const outward = side.clone().applyAxisAngle(sun, lerp(-.76, -.12, u));
        const up = walk(sun, outward, lerp(1.21, 1.49, u));
        const forward = new Vector3().crossVectors(sun, up).normalize().applyAxisAngle(up, lerp(.65, -.45, u));
        const distance = Math.max(R * (1.095 + .63 * u * u), surface(up) + R * .07);
        const dip = Math.acos(Math.min(1, R / distance));
        return { up, forward, distance, pitch: dip + lerp(.21, .05, u) };
      },
    },
    {
      title: 'First light', detail: name, duration: 10,
      cue: { at: 3.65, sound: 'arrival' },
      sample(t, aspect, lens) {
        const u = glide(t);
        const angularRadius = Math.atan(lens * Math.min(1, aspect) * lerp(.95, .62, u));
        const distance = Math.max(R, edge) / Math.sin(angularRadius);
        const offset = edge + R * lerp(-.12, .22, u);
        const up = walk(sun.clone().negate(), limb, Math.asin(offset / distance));
        const forward = tangent(up, sun).applyAxisAngle(up, lerp(.68, 1.06, u));
        return { up, forward, distance, pitch: Math.PI / 2 };
      },
    },
  ];
}
