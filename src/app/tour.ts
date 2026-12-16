import { MathUtils } from 'three';
import { planTour, type Chapter, type TourWorld } from './tourPlan.ts';

/** Playback runs on the render clock. Every chapter is a moving shot, with
 * a clean cut between tracks instead of interpolating through the planet. */
export class Tour {
  private chapters: Chapter[] = [];
  private index = 0;
  private elapsed = 0;
  private duration = 0;
  private startTime = 0;
  paused = false;

  constructor(
    private onStop: () => void,
    private onCue: (cue: 'arrival' | 'orbit') => void,
  ) {}

  get active() { return this.chapters.length > 0; }
  get chapter() { return this.chapters[this.index]; }
  get number() { return this.index + 1; }
  get count() { return this.chapters.length; }
  get progress() { return (this.startTime + this.elapsed) / (this.duration || 1); }
  get titleOpacity() {
    const fade = MathUtils.smoothstep;
    return fade(this.elapsed, .12, .88) * (1 - fade(this.elapsed, 4.3, 5.3));
  }

  start(world: TourWorld) {
    this.chapters = planTour(world);
    this.duration = this.chapters.reduce((sum, c) => sum + c.duration, 0);
    this.paused = false;
    this.jump(0);
  }

  jump(index: number) {
    if (!this.active) return;
    this.index = MathUtils.clamp(index, 0, this.count - 1);
    this.startTime = this.chapters.slice(0, this.index).reduce((sum, c) => sum + c.duration, 0);
    this.elapsed = 0;
  }

  stop() {
    if (!this.active) return;
    this.chapters = [];
    this.paused = false;
    this.onStop();
  }

  update(dt: number, aspect: number, fov: number) {
    if (!this.active) return;
    if (!this.paused) this.elapsed += dt;
    while (this.elapsed >= this.chapter.duration) {
      this.startTime += this.chapter.duration;
      this.elapsed -= this.chapter.duration;
      if (++this.index >= this.count) {
        this.stop();
        return;
      }
    }
    const cue = this.chapter.cue;
    if (!this.paused && cue && this.elapsed >= cue.at && this.elapsed - dt < cue.at) this.onCue(cue.sound);
    return this.chapter.sample(this.elapsed / this.chapter.duration, aspect, Math.tan(MathUtils.degToRad(fov / 2)));
  }
}
