import type { Tour } from './tour.ts';
import type { ViewerAudio } from './sound.ts';
import type { PlanetBulk } from '../core/types.ts';
import { archetypeLabel } from './presets.ts';

const $ = (id: string) => document.getElementById(id)!;

export function showSummary(b: PlanetBulk) {
  $('details').hidden = false;
  const rows = [
    ['Radius', b.radiusKm.toFixed(0) + ' km'],
    ['Gravity', b.gravity.toFixed(2) + ' m/s²'],
    ['Surface', b.surfaceTempK.toFixed(0) + ' K'],
    ['Age', b.ageGyr.toFixed(2) + ' Gyr'],
  ];
  $('summary').innerHTML = rows.map(([k, v]) => `<div><span>${k}</span><b>${v}</b></div>`).join('');
}

interface ViewerActions {
  loadPreset(key: string): void;
  newSeed(): void;
  returnToOrbit(): void;
  toggleTour(): boolean;
  toggleCaptions(): boolean;
  toggleLabels(): boolean;
}

export function setupViewer(archetypes: string[], actions: ViewerActions, sound: ViewerAudio, playback: Tour) {
  const presets = $('presets');
  for (const key of archetypes) {
    const b = document.createElement('button');
    const image = new Image();
    image.alt = '';
    image.src = import.meta.env.BASE_URL + 'archetypes/' + key.replaceAll(' ', '-') + '.jpg';
    b.append(image, archetypeLabel(key));
    b.dataset.preset = key;
    b.onclick = () => actions.loadPreset(key);
    presets.appendChild(b);
  }
  function revealSelection() {
    presets.querySelector('[aria-pressed=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  new ResizeObserver(revealSelection).observe(presets);
  function select(name: string) {
    for (const b of presets.querySelectorAll('button')) {
      const active = b.dataset.preset === name;
      b.setAttribute('aria-pressed', String(active));
    }
    revealSelection();
  }

  const tour = $('tour') as HTMLButtonElement;
  const previous = $('previous-shot') as HTMLButtonElement;
  const next = $('next-shot') as HTMLButtonElement;
  const pause = $('pause-tour');
  const caption = $('cinema').querySelector<HTMLElement>('.shot-caption')!;
  const progress = $('tour-progress');
  let currentShot = 0;
  let lastInput = 0;
  const viewer = $('viewer');
  function wakeControls() {
    if (!playback.active) return;
    lastInput = performance.now();
    viewer.classList.remove('tour-idle');
  }
  window.addEventListener('pointermove', wakeControls, { passive: true });
  window.addEventListener('keydown', wakeControls);
  viewer.addEventListener('focusin', wakeControls);
  function updateTour() {
    viewer.classList.toggle('tour-idle', !playback.paused && performance.now() - lastInput > 3000);
    if (currentShot !== playback.number) {
      currentShot = playback.number;
      $('shot-title').textContent = playback.chapter.title;
      $('shot-detail').textContent = playback.chapter.detail;
      $('shot-count').textContent = `${currentShot} / ${playback.count}`;
      previous.disabled = currentShot === 1;
      next.disabled = currentShot === playback.count;
    }
    caption.style.opacity = String(playback.paused ? 1 : playback.titleOpacity);
    progress.style.transform = `scaleX(${playback.progress})`;
  }
  function setPaused(paused: boolean) {
    playback.paused = paused;
    pause.setAttribute('aria-pressed', String(paused));
    pause.setAttribute('aria-label', paused ? 'Resume tour' : 'Pause tour');
    pause.title = paused ? 'Resume (Space)' : 'Pause (Space)';
  }
  previous.onclick = () => playback.jump(playback.number - 2);
  next.onclick = () => playback.jump(playback.number);
  pause.onclick = () => setPaused(!playback.paused);

  function setTour(active: boolean) {
    viewer.classList.toggle('touring', active);
    viewer.classList.remove('tour-idle');
    currentShot = 0;
    if (active) {
      panel();
      setPaused(false);
      wakeControls();
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    }
    tour.setAttribute('aria-pressed', String(active));
    tour.querySelector('span')!.textContent = active ? 'Stop' : 'Tour';
    tour.title = active ? 'Stop tour (P)' : 'Tour this world (P)';
    tour.setAttribute('aria-label', active ? 'Stop tour' : 'Tour');
  }
  function setReady(ready: boolean) {
    tour.disabled = !ready;
    ($('orbit') as HTMLButtonElement).disabled = !ready;
  }

  const panels = ['settings', 'shortcuts', 'details'];
  function panel(open?: string) {
    for (const id of panels) {
      const button = $(id);
      const content = $(button.getAttribute('aria-controls')!);
      content.hidden = id !== open;
      button.setAttribute('aria-expanded', String(!content.hidden));
    }
  }
  for (const id of panels) {
    $(id).onclick = () => panel($(id).getAttribute('aria-expanded') === 'true' ? undefined : id);
  }
  window.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      panel();
      playback.stop();
    }
    if (playback.active && e.code === 'Space') {
      e.preventDefault();
      if (!e.repeat) setPaused(!playback.paused);
    }
  });
  const audioButton = $('sound') as HTMLButtonElement;
  audioButton.disabled = false;
  audioButton.onclick = async () => {
    audioButton.disabled = true;
    try {
      const on = await sound.toggle();
      audioButton.setAttribute('aria-pressed', String(on));
      audioButton.title = on ? 'Mute sound (M)' : 'Enable sound (M)';
      audioButton.disabled = false;
    } catch {
      audioButton.title = 'Audio unavailable in this browser';
    }
  };
  $('viewer').addEventListener('click', e => {
    const b = (e.target as Element).closest('button');
    if (b?.matches('#settings, #shortcuts, #details, #labels, #narration')) sound.cue('switch');
  });
  $('seed').onclick = actions.newSeed;
  $('orbit').onclick = actions.returnToOrbit;
  tour.onclick = () => setTour(actions.toggleTour());
  $('narration').onclick = () => $('narration').setAttribute('aria-pressed', String(actions.toggleCaptions()));
  $('labels').onclick = () => $('labels').setAttribute('aria-pressed', String(actions.toggleLabels()));
  for (const id of ['seed', 'settings', 'shortcuts', 'narration', 'labels']) $(id).removeAttribute('disabled');
  return { select, setReady, setTour, updateTour };
}
