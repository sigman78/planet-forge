import type { Archetype } from '../gen/params.ts';

// The root, upper interval and wind filter give each archetype a distinct colour.
// Intervals are in semitones. Keep the high partials sparse on the hotter worlds.
const VOICES: Record<Archetype, [number, number, number]> = {
  rust: [73, 14, 460],
  cinder: [65, 10, 240],
  'grey moon': [82, 19, 310],
  'ice shell': [110, 26, 1250],
  'old ice': [87, 22, 720],
  sulfur: [61, 13, 590],
  basalt: [55, 12, 170],
  cryo: [98, 24, 980],
  wild: [78, 17, 650],
};

export interface Mix {
  ambience: number;
  effects: number;
}

export type Cue = 'forge' | 'arrival' | 'orbit' | 'tour' | 'switch';

/** A single persistent synthesis graph. Changing planets retunes it in place.
 * Short, self-terminating notes use a separate bus from the ambient layers. */
export class Soundscape {
  private bed: GainNode;
  private fx: GainNode;
  private notes: GainNode;
  private wind: GainNode;
  private filter: BiquadFilterNode;
  private voices: OscillatorNode[] = [];
  private root = 73;
  private cutoff = 460;
  private lastHeight = -1;
  private lastCue = -1;

  constructor(private ctx: BaseAudioContext, output: AudioNode) {
    this.bed = ctx.createGain();
    this.fx = ctx.createGain();
    this.bed.gain.value = this.fx.gain.value = 0;
    this.bed.connect(output);
    this.fx.connect(output);

    // Two quiet reflections widen the mono chimes. Keep them upstream of the
    // effects fader so muting also silences any tails already in flight.
    this.notes = ctx.createGain();
    this.notes.connect(this.fx);
    for (const [seconds, pan, level] of [[.14, -.66, .22], [.28, .66, .13]]) {
      const delay = ctx.createDelay();
      const stereo = ctx.createStereoPanner();
      const send = ctx.createGain();
      delay.delayTime.value = seconds;
      stereo.pan.value = pan;
      send.gain.value = level;
      this.notes.connect(delay).connect(stereo).connect(send).connect(this.fx);
    }

    // Let the partials swell independently, with a slight stereo spread.
    for (const [level, pan, rate] of [[0.105, 0, .043], [.054, -.44, .071], [.031, .52, .037], [.014, -.3, .097]]) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const stereo = ctx.createStereoPanner();
      const lfo = ctx.createOscillator();
      const depth = ctx.createGain();
      gain.gain.value = level;
      stereo.pan.value = pan;
      lfo.frequency.value = rate;
      depth.gain.value = level * .7;
      lfo.connect(depth).connect(gain.gain);
      osc.connect(gain).connect(stereo).connect(this.bed);
      osc.start();
      lfo.start();
      this.voices.push(osc);
    }

    // Independent noise in each ear. Filtering gives a low rumble or airy wind.
    const noise = ctx.createBufferSource();
    const buffer = ctx.createBuffer(2, ctx.sampleRate * 4, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    }
    noise.buffer = buffer;
    noise.loop = true;
    this.filter = ctx.createBiquadFilter();
    this.filter.type = 'lowpass';
    this.wind = ctx.createGain();
    this.wind.gain.value = .04;
    noise.connect(this.filter).connect(this.wind).connect(this.bed);
    noise.start();
  }

  mix(levels: Mix) {
    const now = this.ctx.currentTime;
    this.bed.gain.setTargetAtTime(levels.ambience, now, .035);
    this.fx.gain.setTargetAtTime(levels.effects, now, .035);
  }

  tune(key: Archetype, seed: number, instant = false) {
    const [base, interval, cutoff] = VOICES[key];
    this.root = base * 2 ** ((seed % 5 - 2) / 12);
    this.cutoff = cutoff;
    this.lastHeight = -1;
    const ratios = [1, 1.5, 2.003, 2 ** (interval / 12)];
    this.voices.forEach((osc, i) => {
      const hz = this.root * ratios[i];
      if (instant) osc.frequency.value = hz;
      else osc.frequency.setTargetAtTime(hz, this.ctx.currentTime, .45);
    });
    this.height(2);
  }

  /** Low flight brings up the noise floor and opens the wind filter. */
  height(radii: number) {
    const near = 1 / (1 + 14 * Math.max(0, radii));
    if (Math.abs(near - this.lastHeight) < .01) return;
    this.lastHeight = near;
    const t = this.ctx.currentTime;
    this.filter.frequency.setTargetAtTime(this.cutoff * (.6 + near), t, .4);
    this.wind.gain.setTargetAtTime(.055 + .20 * near, t, .4);
  }

  cue(kind: Cue) {
    const ctx = this.ctx;
    const t = ctx.currentTime;
    if (t - this.lastCue < .07 && kind !== 'arrival') return;
    this.lastCue = t;
    const note = (delay: number, from: number, to: number, level: number, duration: number) => {
      const start = t + delay;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.setValueAtTime(this.root * from, start);
      osc.frequency.exponentialRampToValueAtTime(this.root * to, start + duration * .7);
      gain.gain.setValueAtTime(0, start);
      gain.gain.linearRampToValueAtTime(level, start + Math.min(.06, duration * .08));
      gain.gain.exponentialRampToValueAtTime(.0001, start + duration);
      osc.connect(gain).connect(kind === 'switch' ? this.fx : this.notes);
      osc.start(start);
      osc.stop(start + duration);
    };
    switch (kind) {
      case 'forge':
        note(0, 2.5, .6, .22, 1.8);
        note(.04, 1, 4, .08, 1.3);
        break;
      case 'arrival':
        note(0, 3, 3, .11, 2.4);
        note(.16, 4, 4, .075, 2.8);
        note(.38, 6, 6, .045, 3.1);
        break;
      case 'orbit': note(0, 1.5, 4, .12, 1); break;
      case 'tour': note(0, 4, 4, .10, .9); note(.1, 6, 6, .065, 1.2); break;
      case 'switch': note(0, 8, 6, .075, .14); break;
    }
  }
}

/** Nothing is allocated until a user gesture enables sound. */
export class ViewerAudio {
  readonly levels: Mix = { ambience: .48, effects: .55 };
  private ctx?: AudioContext;
  private master?: GainNode;
  private graph?: Soundscape;
  private enabled = false;
  private pauseTimer = 0;
  private world?: { archetype: Archetype; seed: number };

  constructor() {
    document.addEventListener('visibilitychange', () => this.syncPlayback());
  }

  async toggle() {
    if (!this.ctx) {
      const ctx = new AudioContext();
      const master = ctx.createGain();
      master.gain.value = 0;
      master.connect(ctx.destination);
      this.graph = new Soundscape(ctx, master);
      this.ctx = ctx;
      this.master = master;
      this.graph.mix(this.levels);
      this.graph.tune(this.world?.archetype ?? 'rust', this.world?.seed ?? 0, true);
    }
    this.enabled = !this.enabled;
    await this.syncPlayback();
    return this.enabled;
  }

  private async syncPlayback() {
    const ctx = this.ctx;
    if (!ctx) return;
    clearTimeout(this.pauseTimer);
    const volume = this.master!.gain;
    if (this.enabled && !document.hidden) {
      try {
        await ctx.resume();
        if (this.enabled && !document.hidden) volume.setTargetAtTime(1, ctx.currentTime, .12);
      } catch {
        this.enabled = false;
      }
    } else {
      volume.setTargetAtTime(0, ctx.currentTime, .018);
      this.pauseTimer = window.setTimeout(() => void ctx.suspend(), 160);
    }
  }

  mix() { this.graph?.mix(this.levels); }

  arrive(archetype: Archetype, seed: number, reframe: boolean) {
    if (this.world?.archetype !== archetype || this.world.seed !== seed) {
      this.world = { archetype, seed };
      this.graph?.tune(archetype, seed);
    }
    if (reframe) this.cue('arrival');
  }

  height(radii: number) {
    if (this.enabled) this.graph?.height(radii);
  }

  cue(kind: Cue) {
    if (this.enabled && !document.hidden) this.graph?.cue(kind);
  }
}
