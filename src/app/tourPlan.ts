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

type TourFrame = CameraShot & { lavaCloseup: number };

export interface Chapter {
  title: string;
  detail: string;
  duration: number;
  cue?: { at: number; sound: 'arrival' | 'orbit' };
  /** t is local chapter time in [0,1]. The lens is the tangent of half the vertical FOV. */
  sample(t: number, aspect: number, lens: number): TourFrame;
}

const { clamp, lerp, degToRad } = MathUtils;
const dir = (p: Poi) => new Vector3(...p.dir);

/** Cubic interpolation in seconds. Share the velocity at each key and flatten
 * turning points to avoid overshooting a ridge, a pitch limit or the sun. */
function curve(...keys: [seconds: number, value: number][]) {
  const slopes = keys.slice(1).map(([t, v], i) => (v - keys[i][1]) / (t - keys[i][0]));
  const rates = keys.map((_, i) => {
    const a = slopes[i - 1], b = slopes[i];
    if (i === 0) return b;
    if (i === slopes.length) return a;
    return a * b <= 0 ? 0 : 2 * a * b / (a + b);
  });
  return (time: number) => {
    let i = 0;
    while (i < keys.length - 2 && time > keys[i + 1][0]) i++;
    const [start, from] = keys[i], [end, to] = keys[i + 1];
    const t = clamp((time - start) / (end - start), 0, 1);
    return lerp(from, to, t * t * (3 - 2 * t))
      + (end - start) * t * (1 - t) * ((1 - t) * rates[i] - t * rates[i + 1]);
  };
}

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
function clearance(track: (t: number) => Vector3, world: TourWorld) {
  const rate = 12;
  const count = rate * 60;
  const heights = Array.from({ length: count + 1 }, (_, i) => world.surface(track(i / rate)));
  const envelope = heights.map((_, i) => Math.max(...heights.slice(Math.max(0, i - 14), i + 15)));
  const path = envelope.map((_, i) => {
    let sum = 0;
    for (let j = -12; j <= 12; j++) sum += envelope[clamp(i + j, 0, count)] * (13 - Math.abs(j));
    return sum / 169;
  });
  return (seconds: number) => {
    // Quadratic B-spline keeps the climb rate continuous between samples.
    const i = Math.round(seconds * rate);
    const x = seconds * rate - i;
    const left = path[Math.max(i - 1, 0)], right = path[Math.min(i + 1, count)];
    return path[i] + .5 * ((left - path[i]) * (.5 - x) ** 2 + (right - path[i]) * (.5 + x) ** 2);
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
    if (daylight > .88 || (daylight < .15 && sea === 'water') || surface(n) > radius) continue;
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
  let bestMid = centre, bestTurn = 0;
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
        bestMid = mid;
        bestTurn = turn;
      }
    }
  }
  return { mid: bestMid, turn: bestTurn, span };
}

/** One continuous route in solar coordinates. The ground pass sets the
 * direction of the approach and the side of the planet we leave from. */
function flight(world: TourWorld, pass: ReturnType<typeof lowPass>) {
  const { radius: R, sun, surface } = world;
  const { mid, span } = pass;
  const side = tangent(sun, mid);
  const angle = mid.angleTo(sun);
  const turn = Math.abs(pass.turn);
  const sign = Math.sign(pass.turn);
  const sweep = span * Math.sin(turn) / Math.max(.35, Math.sin(angle));
  const rise = span * Math.cos(turn);

  // Longitude winds in the same direction throughout. Measure the
  // heading in the rotating meridian to avoid a sudden roll near eclipse.
  const longitude = curve([0, -1.74], [9, -.88], [19, -.33], [29, -sweep / 2],
    [35, 0], [41, sweep / 2], [45, .28], [49, .55], [60, .55]);
  const phase = curve([0, 1.88], [9, angle + .31], [19, angle + .15], [29, angle + rise / 2],
    [35, angle], [41, angle - rise / 2], [44, angle + .18], [50, Math.PI], [60, Math.PI]);
  const heading = curve([0, .87], [9, 1.24], [18, 1.46], [26, turn - .16],
    [33, turn + .12], [40, turn - .16], [47, 1.58], [49, 1.47], [54, .8], [60, 1.06]);
  const pitch = curve([0, 90], [6, 90], [12, 72], [19, 36], [24, 41],
    [30, 25], [39, 11], [41, 12], [45, 41], [49, 82], [51, 90], [60, 90]);

  const meridian = (s: number) => side.clone().applyAxisAngle(sun, -sign * longitude(s));
  // The framing correction for the eclipse starts only after we are clear of the ground.
  const track = (s: number) => walk(sun, meridian(s), phase(s));
  const gap = clamp(R * span * .035, 2.2, 7);
  const floor = clearance(track, world);
  // Interpolate the logarithm of altitude so the terrain expands at a
  // controlled rate even when the camera is only a few km above it.
  const { log, exp, atan, sin } = Math;
  const height = curve([0, log(2.5)], [9, log(1.1)], [19, log(.115)], [25, log(.049)],
    [31, log(1.5 * gap / R)], [37, log(gap / R)], [41, log(1.6 * gap / R)],
    [45, log(.18)], [50, log(1.23)], [53.65, log(1.92)], [60, log(2.88)]);

  // Measure the silhouette along the final meridian. The star clears
  // it at 53.65 s for any aspect ratio or field of view.
  const limb = meridian(60);
  let edge = 0;
  for (let i = -128; i <= 128; i++) {
    const a = i / 128 * Math.PI / 2;
    edge = Math.max(edge, surface(walk(limb, sun, a)) * Math.cos(a));
  }
  const crossing = curve([0, 0], [45, 0], [50, .89], [53.65, 1], [60, 1.1]);

  return (s: number, aspect: number, lens: number): TourFrame => {
    const fit = lens * Math.min(1, aspect);
    const reveal = atan(fit * .88);
    const a = phase(s) - crossing(s) * reveal;
    const radial = meridian(s);
    const up = walk(sun, radial, a);
    const forward = walk(sun, radial, a - Math.PI / 2).applyAxisAngle(up, sign * heading(s));
    const entryScale = (1 / sin(atan(fit * .72)) - 1) / 2.5;
    const exitScale = (edge / R / sin(reveal) - 1) / 1.92;
    const scale = lerp(entryScale, 1, MathUtils.smoothstep(s, 0, 19))
      * lerp(1, exitScale, MathUtils.smoothstep(s, 43, 50));
    const terrain = MathUtils.smoothstep(s, 10, 19) * (1 - MathUtils.smoothstep(s, 43, 45));
    const distance = lerp(R, floor(s), terrain) + R * exp(height(s)) * scale;
    const lavaCloseup = world.sea === 'lava' ? terrain : 0;
    return { up, forward, lavaCloseup, distance: Math.max(distance, surface(up) + gap), pitch: degToRad(pitch(s)) };
  };
}

export function planTour(world: TourWorld): Chapter[] {
  const { name, archetype, radius: R, sun, pois } = world;
  const hero = pois.find(p => p.kind !== 'cap' && dir(p).dot(sun) > .18 && dir(p).dot(sun) < .78);
  const shore = findCoast(world);
  const target = shore ?? (hero ? dir(hero) : walk(sun, tangent(sun, new Vector3(0, 1, 0)), 1.08));
  const sample = flight(world, lowPass(world, target, shore ? .075 : hero?.radius ?? .13, !!shore));
  const markers: Omit<Chapter, 'sample'>[] = [
    { title: name, detail: `${archetype}  ·  ${Math.round(R).toLocaleString('en-US')} km radius`, duration: 9 },
    { title: 'Approach', detail: 'Descending from orbit', duration: 10 },
    {
      title: shore ? (world.sea === 'lava' ? 'Lava coast' : 'Shoreline') : hero?.name ?? 'High terrain',
      detail: shore ? 'Coastal approach' : hero?.text ?? 'Surface approach', duration: 10,
    },
    { title: 'Low flight', detail: name, duration: 12 },
    { title: 'The terminator', detail: 'Boundary of day and night', duration: 9, cue: { at: .1, sound: 'orbit' } },
    { title: 'First light', detail: name, duration: 10, cue: { at: 3.65, sound: 'arrival' } },
  ];
  let seconds = 0;
  return markers.map(marker => {
    const start = seconds;
    seconds += marker.duration;
    return {
      ...marker,
      sample(t, aspect, lens) {
        return sample(start + t * marker.duration, aspect, lens);
      },
    };
  });
}
