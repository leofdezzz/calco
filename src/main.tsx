import { render } from 'preact';
import { effect } from '@preact/signals';
import '@fontsource-variable/anybody/standard.css';
import '@fontsource-variable/atkinson-hyperlegible-next';
import '@fontsource/covered-by-your-grace';
import './styles.css';
import { App } from './ui/App';
import { listening, opening, restore, shared, song, stage } from './store';

const homeTitle = document.title;
effect(() => {
  const title = song.value?.title ?? shared.value?.song;
  document.title = title ? `${title} – Calco` : homeTitle;
});

let touched = false;
for (const type of ['pointerdown', 'keydown', 'drop']) addEventListener(type, () => (touched = true), { once: true });

function markFirstVisit(): boolean {
  try {
    if (sessionStorage.getItem('calco-sw')) return false;
    sessionStorage.setItem('calco-sw', '1');
    return true;
  } catch {
    // Without a persistent guard, reloading could cause a loop.
    return false;
  }
}

// Isolation makes the separator several times faster on the CPU. One reload, first visit only.
if (!crossOriginIsolated && 'serviceWorker' in navigator && markFirstVisit()) {
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    // Never throw away something the visitor has started; the next visit gets the speed.
    const idle = stage.value === 'empty' && !opening.value && listening.value === null && !touched;
    if (idle && !location.search.includes('state=')) location.reload();
  }, { once: true });
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}

render(<App />, document.getElementById('app')!);
void restore();
