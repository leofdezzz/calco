import { batch, signal, useSignal } from '@preact/signals';
import { useCallback, useEffect, useMemo, useRef } from 'preact/hooks';
import { CABS, RIFFS } from '../catalog';
import { BANDS, center } from '../dsp/features';
import { EQ, EQ_LIMIT, responseDb } from '../dsp/eq';
import { ampBlurb, lang, languages, num, setLang, t } from '../i18n';
import * as s from '../store';
import { DELAY_MAX, DELAY_MIN } from '../share';
import { canListen } from '../audio/listen';
import { searchSongs, typedSong, youtubeUrl, type Found } from '../search';
import { readStart, showTime, type StartError } from '../parse-time';
import { t3kEnabled } from '../tone3000';
import { AmpDrawing } from './AmpDrawing';
import { Curve } from './Curve';
import { Knob } from './Knob';
import { Wave } from './Wave';
import { Shortcuts } from './Shortcuts';

const REPO = 'https://github.com/leofdezzz/calco';
const INK = '#20286f';
const clock = (x: number) => `${Math.floor(x / 60)}:${String(Math.floor(x % 60)).padStart(2, '0')}`;
const signed = (v: number) => `${v > 0 ? '+' : ''}${num(v)}`;

export function App() {
  const over = useSignal(false);
  useEffect(() => {
    const drop = (e: DragEvent) => {
      e.preventDefault();
      over.value = false;
      const f = e.dataTransfer?.files[0];
      if (!f) return;
      if (/\.nam$/i.test(f.name)) void s.importNam(f);
      else {
        s.cancel();
        void s.openSong(f);
      }
    };
    const drag = (e: DragEvent) => {
      e.preventDefault();
      over.value = e.type === 'dragover';
    };
    const key = (e: KeyboardEvent) => {
      const shared = s.stage.value === 'shared';
      if ((!shared && s.stage.value !== 'traced') || e.ctrlKey || e.metaKey || e.altKey) return;
      // `summary` too: Space toggles the shortcuts panel and must not also start playback.
      if ((e.target as HTMLElement).closest('button, select, input, a, dialog, summary')) return;
      if (e.key === ' ') {
        e.preventDefault();
        s.togglePlay();
      } else if (e.key.toLowerCase() === 'x' && !shared) s.hear(s.side.value === 'rig' ? 'record' : 'rig');
    };
    addEventListener('drop', drop);
    addEventListener('dragover', drag);
    addEventListener('dragleave', drag);
    addEventListener('keydown', key);
    addEventListener('hashchange', s.openAddress);
    return () => {
      removeEventListener('drop', drop);
      removeEventListener('dragover', drag);
      removeEventListener('dragleave', drag);
      removeEventListener('keydown', key);
      removeEventListener('hashchange', s.openAddress);
    };
  }, []);
  const stage = s.stage.value;
  const playable = stage === 'traced' || stage === 'shared';
  return (
    <div class={`desk is-${stage}${over.value ? ' is-over' : ''}`}>
      {playable && (
        // The dock is fixed to the bottom of the window, so it comes after every sheet in tab order.
        // This jumps to it without changing the hash, which the app uses to open sounds.
        <a
          class="skip"
          href="#player"
          onClick={(e) => {
            e.preventDefault();
            document.getElementById('player')?.focus();
          }}
        >
          {t('skipToPlayer')}
        </a>
      )}
      <header>
        <a class="wordmark" href="./">Calco</a>
        <nav>
          <select class="lang" aria-label={t('language')} value={lang.value} onChange={(e) => setLang(e.currentTarget.value)}>
            {languages.map((l) => (
              <option key={l.code} value={l.code}>{l.name}</option>
            ))}
          </select>
          <a href={REPO}>{t('source_code')}</a>
        </nav>
      </header>
      <main>
        {stage === 'empty' ? <Empty /> : stage === 'shared' ? <SharedSheet /> : <SongSheet />}
        {stage === 'traced' && <GuitarSheet />}
        {playable && <RigSheet />}
        {stage === 'empty' && <Library />}
      </main>
      <footer>
        <p>
          {t('t3kCredit')} <a href="https://www.tone3000.com">tone3000.com</a> <a href="https://github.com/guitarlum/VoLum">VoLum</a>
        </p>
      </footer>
      {playable && <Dock />}
      <div class="toasts" aria-live="polite">
        {s.error.value && (
          <p class="toast toast-error" role="alert">
            {s.error.value}
            <button onClick={() => (s.error.value = null)}>{t('dismiss')}</button>
          </p>
        )}
        {s.opening.value && <p class="toast">{t('opening')}</p>}
        {s.notice.value && <p class="toast">{s.notice.value}</p>}
      </div>
      {s.t3kSplash.value && <Splash />}
    </div>
  );
}

function FileButton({ accept, onFile, children, class: cls }: { accept: string; onFile: (f: File) => void; children: string; class?: string }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <button class={cls} onClick={() => input.current!.click()}>{children}</button>
      <input
        ref={input}
        type="file"
        accept={accept}
        hidden
        onChange={(e) => {
          const f = e.currentTarget.files?.[0];
          e.currentTarget.value = '';
          if (f) onFile(f);
        }}
      />
    </>
  );
}

function Empty() {
  return (
    <div class="pad">
      <div class="copy copy-pink" aria-hidden="true" />
      <div class="copy copy-yellow" aria-hidden="true" />
      <section class="sheet sheet-white hero">
        <div class="hero-main">
          <h1>{t('headline')}</h1>
          <HeroDrawing />
        </div>
        <div class="hero-side">
          <p class="intro">{t('intro')}</p>
          <Finder />
          <div class="own">
            <p>{t('orFile')}</p>
            <div class="row">
              <FileButton accept="audio/*,.mp3,.wav,.flac,.m4a,.aac,.ogg,.opus" onFile={s.openSong}>{t('choose')}</FileButton>
              <button onClick={s.openDemo}>{t('demo')}</button>
            </div>
            <small>{t('private')}</small>
          </div>
        </div>
      </section>
    </div>
  );
}

function Library() {
  if (!s.library.value.length) return null;
  return (
    <section class="library">
      <h2>{t('libraryTitle')}</h2>
      <p>{t('libraryNote')}</p>
      <ul>
        {s.library.value.map((x) => (
          <li key={x.id}>
            <a href={`#sound=${x.id}`}>{x.song}</a>
            <span>{s.ampName(s.amps.value.find((a) => a.id === x.amp)!)}</span>
            <span>{t('by', x.by)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function SharedSheet() {
  return (
    <section class="sheet sheet-white shared">
      <div class="sheet-head">
        <h2>{s.shared.value!.song}</h2>
        <button class="plain" onClick={s.closeSong}>{t('traceOwn')}</button>
      </div>
      <p>{t('sharedNote')}</p>
    </section>
  );
}

const submitUrl = () => {
  const link = s.shareLink();
  const title = s.song.value?.title ?? s.shared.value?.song ?? '';
  return link && `${REPO}/issues/new?${new URLSearchParams({ template: 'sound.yml', title: `Sound: ${title}`, link })}`;
};

const FIRST_RESULTS = 6;
const MORE_RESULTS = 12;
// The last search outlives the finder, so leaving a song brings its results back.
const text = signal('');
const searched = signal('');
const found = signal<Found[] | null>(null);
const shown = signal(FIRST_RESULTS);
const state = signal<'idle' | 'busy' | 'failed'>('idle');
let request: AbortController | null = null;

function Finder() {
  const chosen = useSignal<Found | null>(null);
  const search = async (e: Event) => {
    e.preventDefault();
    if (!text.value.trim()) return;
    request?.abort();
    const mine = (request = new AbortController());
    chosen.value = null;
    searched.value = text.value.trim();
    state.value = 'busy';
    try {
      const songs = await searchSongs(searched.value, mine.signal);
      batch(() => {
        found.value = songs;
        shown.value = FIRST_RESULTS;
        state.value = 'idle';
      });
    } catch {
      if (mine.signal.aborted) return;
      found.value = null;
      state.value = 'failed';
    }
  };
  const left = s.listening.value;
  const pick = chosen.value;
  const details = useRef<HTMLParagraphElement>(null);
  const returnTo = useRef<Found | null>(null);
  const result = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const firstNew = useRef<number | null>(null);
  const more = () => {
    firstNew.current = shown.value;
    shown.value += MORE_RESULTS;
  };
  useEffect(() => {
    if (firstNew.current === null) return;
    list.current?.querySelectorAll('button')[firstNew.current]?.focus();
    firstNew.current = null;
  }, [shown.value]);
  const back = returnTo.current;
  useEffect(() => {
    if (pick) details.current?.focus();
    else if (returnTo.current) {
      (result.current ?? document.getElementById('song-search'))?.focus();
      returnTo.current = null;
    }
  }, [pick]);
  return (
    <div class="finder">
      <form onSubmit={search} role="search">
        <label for="song-search">{t('search')}</label>
        <div class="search-row">
          <input id="song-search" type="search" autocomplete="off" placeholder={t('searchHint')} value={text.value} onInput={(e) => { text.value = e.currentTarget.value; if (state.value === 'failed') state.value = 'idle'; }} />
          <button class="main">{t('searchGo')}</button>
        </div>
      </form>
      <div aria-live="polite">
        {state.value === 'busy' && <p>{t('searching')}</p>}
        {state.value === 'failed' && <p>{t('errSearch')}</p>}
        {state.value === 'idle' && found.value?.length === 0 && <p>{t('nothing')}</p>}
      </div>
      {state.value === 'idle' && !pick && !!found.value?.length && (
        <ul class="results" ref={list}>
          {found.value.slice(0, shown.value).map((f) => (
            <li key={`${f.title}|${f.artist}|${f.year}`}>
              <button ref={back === f ? result : undefined} onClick={() => (chosen.value = f)}>
                <strong>{f.title}</strong>
                <span>{f.artist}</span>
                <span class="year">{f.year}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {!pick && (state.value === 'failed' || (state.value === 'idle' && found.value)) && (
        <div class="results-foot">
          {state.value === 'idle' && found.value!.length > shown.value && <button onClick={more}>{t('moreSongs')}</button>}
          <button class="plain" ref={back && !found.value?.includes(back) ? result : undefined} onClick={() => (chosen.value = typedSong(searched.value))}>{t('notListed', searched.value)}</button>
        </div>
      )}
      {pick && (
        <div class="listen">
          <p class="picked" ref={details} tabIndex={-1}><strong>{pick.title}</strong> {pick.artist} {pick.store && <a href={pick.store} target="_blank" rel="noopener">Apple Music</a>}</p>
          {left !== null ? (
            <div class="work" role="status">
              <p>{t('listenLeft', Math.ceil(left))}</p>
              <progress value={s.LISTEN_SECONDS - left} max={s.LISTEN_SECONDS} />
              <button onClick={s.finishListening}>{t('listenStop')}</button>
            </div>
          ) : (
            <>
              <ol>
                <li><p>{t('step1')}</p><a class="button" href={youtubeUrl(pick)} target="_blank" rel="noopener">{t('openYoutube')}</a></li>
                <li><p>{t(canListen() ? 'step2' : 'noListen')}</p>{canListen() && <button class="main" onClick={() => s.listen(pick)}>{t('listen')}</button>}</li>
              </ol>
              <button class="plain" onClick={() => { returnTo.current = pick; chosen.value = null; }}>{t('back')}</button>
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** A row of recall-sheet knobs, already marked: the output, shown before the input. */
function HeroDrawing() {
  const marks = [38, -52, 14, 71];
  const p = (cx: number, deg: number, r: number) => {
    const a = ((deg - 90) * Math.PI) / 180;
    return [cx + r * Math.cos(a), 80 + r * Math.sin(a)];
  };
  return (
    <svg class="hero-drawing" viewBox="0 0 640 160" aria-hidden="true">
      {marks.map((d, k) => {
        const cx = 80 + k * 160;
        const [x1, y1] = p(cx, d, 20);
        const [x2, y2] = p(cx, d, 71);
        return (
          <g key={k}>
            {Array.from({ length: 11 }, (_, i) => {
              const a = (i / 10 - 0.5) * 270;
              const [ax, ay] = p(cx, a, 64);
              const [bx, by] = p(cx, a, i % 5 ? 70 : 75);
              return <line key={i} x1={ax} y1={ay} x2={bx} y2={by} class="ink" stroke-width={i % 5 ? 1.5 : 2.5} />;
            })}
            <circle cx={cx} cy="80" r="55" class="ink none" stroke-width="2.5" />
            <circle cx={cx} cy="80" r="38" class="ink none" stroke-width="1.2" />
            <path d={`M${x1} ${y1}L${x2} ${y2}`} class="pen stroke-in" style={{ animationDelay: `${0.25 + k * 0.13}s` }} stroke-width="8" stroke-linecap="round" pathLength={1} />
          </g>
        );
      })}
    </svg>
  );
}

/** A field to type the start of the part, for songs where dragging is not exact enough. */
function StartField({ start, last, onMove }: { start: number; last: number; onMove: (start: number) => void }) {
  const input = useRef<HTMLInputElement>(null);
  // What is typed belongs to one position: once the frame moves, the field shows the new start again.
  const typed = useSignal<{ text: string; start: number; last: number; error?: StartError } | null>(null);
  const now = typed.value?.start === start && typed.value.last === last ? typed.value : null;
  return (
    <form
      class="start"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (!now) return;
        const to = readStart(now.text, last);
        if (typeof to === 'number') {
          typed.value = null;
          onMove(to);
          return;
        }
        typed.value = { ...now, error: to };
        input.current!.focus();
      }}
    >
      <label class="field">
        {t('startAt')}
        <input
          ref={input}
          type="text"
          autocomplete="off"
          value={now?.text ?? showTime(start)}
          aria-invalid={!!now?.error}
          aria-describedby={now?.error && 'start-error'}
          onFocus={(e) => e.currentTarget.select()}
          onInput={(e) => (typed.value = { text: e.currentTarget.value, start, last })}
        />
      </label>
      <button>{t('startGo')}</button>
      {now?.error && (
        <p id="start-error" class="start-error" role="alert">
          {now.error === 'range' ? t('errStartRange', showTime(last)) : t('errStartFormat')}
        </p>
      )}
    </form>
  );
}

function SongSheet() {
  const song = s.song.value!;
  const duration = song.left.length / 44100;
  const r = s.region.value;
  const working = s.stage.value === 'working';
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<number | null>(null);
  const position = useCallback(() => {
    const p = s.activePlayer();
    return s.previewing.value && p?.playing ? (s.region.value.start + p.position * s.region.value.length) / duration : null;
  }, [duration]);
  const move = (start: number) => (s.region.value = { ...s.region.value, start: Math.max(0, Math.min(duration - s.region.value.length, start)) });
  const timeAt = (e: PointerEvent) => {
    const b = box.current!.getBoundingClientRect();
    return ((e.clientX - b.left) / b.width) * duration;
  };
  const moved = s.stage.value === 'traced' && (r.start !== s.tracedRegion.value.start || r.length !== s.tracedRegion.value.length);
  return (
    <section class="sheet sheet-white song">
      <div class="sheet-head">
        <h2>{song.title}</h2>
        <button class="plain" onClick={s.closeSong}>{t('other')}</button>
      </div>
      <div
        class="picker"
        ref={box}
        onPointerDown={(e) => {
          if (working) return;
          if (s.previewing.value) s.stopAll();
          const at = timeAt(e);
          const inside = at >= r.start && at <= r.start + r.length;
          drag.current = inside ? at - r.start : r.length / 2;
          if (!inside) move(at - r.length / 2);
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => drag.current !== null && move(timeAt(e) - drag.current)}
        onPointerUp={() => (drag.current = null)}
        onPointerCancel={() => (drag.current = null)}
      >
        <Wave audio={song.left} color={INK} position={position} label={song.title} />
        <div
          class="frame"
          role="slider"
          tabIndex={working ? -1 : 0}
          aria-label={t('pick')}
          aria-valuemin={0}
          aria-valuemax={Math.round(duration - r.length)}
          aria-valuenow={Math.round(r.start)}
          aria-valuetext={`${clock(r.start)} – ${clock(r.start + r.length)}`}
          aria-disabled={working}
          style={{ left: `${(r.start / duration) * 100}%`, width: `${(r.length / duration) * 100}%` }}
          onKeyDown={(e) => {
            const start = {
              ArrowLeft: r.start - 1, ArrowRight: r.start + 1,
              PageUp: r.start + 10, PageDown: r.start - 10,
              Home: 0, End: duration - r.length,
            }[e.key];
            if (working || start === undefined) return;
            e.preventDefault();
            move(start);
          }}
        >
          <span>{clock(r.start)}</span>
          <span>{clock(r.start + r.length)}</span>
        </div>
      </div>
      {working ? (
        <div class="work" role="status">
          <p>{s.progress.value.text}</p>
          <progress value={s.progress.value.value ?? undefined} max={1} />
          <button onClick={s.cancel}>{t('cancel')}</button>
        </div>
      ) : (
        <div class="row">
          {(s.stage.value === 'song' || moved) && (
            <button class="main" onClick={s.trace}>{t(moved ? 'retrace' : 'extract')}</button>
          )}
          <button onClick={s.preview}>{t(s.previewing.value ? 'stopPreview' : 'preview')}</button>
          <label class="field">
            {t('length')}
            <select
              value={r.length}
              onChange={(e) => {
                const length = Math.min(duration, Number(e.currentTarget.value));
                s.region.value = { length, start: Math.min(r.start, duration - length) };
              }}
            >
              {[...new Set([8, 16, 30, 45].map((x) => Math.min(x, duration)).concat(r.length))].sort((a, b) => a - b).map((x) => (
                <option key={x} value={x}>{Math.round(x)} s</option>
              ))}
            </select>
          </label>
          {duration > r.length && (
            <StartField
              start={r.start}
              last={duration - r.length}
              onMove={(start) => {
                if (s.previewing.value) s.stopAll();
                move(start);
              }}
            />
          )}
          {s.stage.value === 'song' && <p class="hint">{t('pick')}</p>}
        </div>
      )}
    </section>
  );
}

const loopPosition = () => {
  const p = s.activePlayer();
  return s.playing.value && s.side.value === 'record' && p ? p.position : null;
};

function GuitarSheet() {
  const stem = s.stem.value!;
  return (
    <section class="sheet sheet-yellow guitar">
      <div class="sheet-head">
        <h2>{t('guitar')}</h2>
        <button class="plain" onClick={s.saveStem}>{t('saveStem')}</button>
      </div>
      <Wave audio={stem.left} color={INK} position={loopPosition} label={t('guitar')} />
      {s.song.value!.demo && <p class="hint">{t('demoNote')}</p>}
    </section>
  );
}

function RigSheet() {
  const amp = s.amp.value;
  const set = s.settings.value;
  const hint = s.suggestion.value;
  const update = (patch: Partial<typeof set>) => (s.settings.value = { ...set, ...patch });
  const eqMark = hint?.eq.map((x) => Math.round(x * 2) / 2);
  const delay = s.delayMark.value;
  const changed = hint && (set.delay !== (delay?.delay ?? 0) || (delay && set.time !== delay.time) || set.gain !== hint.gain || s.cabId.value !== hint.cab || eqMark!.some((x, i) => x !== set.eq[i]));
  // The prediction follows the EQ knobs; drive and cab changes need the ears.
  const rig = useMemo(() => {
    if (!hint?.spectrum) return null;
    return center(hint.spectrum.map((v, i) => v + EQ.reduce((sum, b, k) => sum + responseDb(b, set.eq[k], BANDS[i]) - responseDb(b, hint.eq[k], BANDS[i]), 0)));
  }, [hint, set.eq]);
  const top = s.matches.value.slice(0, 3);
  const shown = [...top, ...s.matches.value.filter((m) => !top.includes(m) && (m.amp === amp.id || s.extraAmps.value.some((a) => a.id === m.amp)))];
  return (
    <section class="sheet sheet-pink rig">
      <h2 class="rig-title">{t('rig')}</h2>
      <div class="rig-amp">
        <AmpDrawing amp={amp} cab={s.cabId.value} />
        <div class="rig-name">
          <h3>{amp.name}</h3>
          <p>{ampBlurb(amp.id)}{amp.setting && `, ${t(amp.setting === 'low' ? 'gainLow' : 'gainHigh')}`}</p>
          {amp.tone && (
            <div class="t3k-tone">
              {amp.tone.images?.[0] && <img src={amp.tone.images[0]} alt="" crossorigin="anonymous" />}
              <img class="t3k-mark" src="./brand/tone3000-logo.svg" alt="TONE3000" />
              <a href={amp.tone.url}>{amp.tone.user.display_name ?? amp.tone.user.username}</a>
              <span>{amp.tone.gear === 'amp-cab' ? 'Amp + Cab' : 'Amp'}, NAM</span>
              <label class="field">
                {t('model')}
                <select value={amp.modelId} onChange={(e) => s.chooseModel(Number(e.currentTarget.value))}>
                  {amp.models!.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                </select>
              </label>
            </div>
          )}
          <label class="field">
            {t('cab')}
            <select value={s.cabId.value} onChange={(e) => s.chooseCab(e.currentTarget.value)}>
              {CABS.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              <option value="none">{t('noCab')}</option>
            </select>
          </label>
        </div>
      </div>
      <div class="panel">
        <Knob label={t('drive')} value={set.gain} min={-24} max={24} step={0.5} mark={hint?.gain ?? null} format={signed} onChange={(gain) => update({ gain })} />
        {EQ.map((b, i) => (
          <Knob key={b.id} label={t(b.id)} value={set.eq[i]} min={-EQ_LIMIT} max={EQ_LIMIT} step={0.5} mark={eqMark?.[i] ?? null} format={signed} onChange={(v) => update({ eq: set.eq.map((x, k) => (k === i ? v : x)) })} />
        ))}
        <Knob label={t('reverb')} value={set.reverb * 100} min={0} max={100} step={1} mark={s.shared.value?.reverb ? s.shared.value.reverb * 100 : null} format={(v) => `${Math.round(v)}%`} onChange={(v) => update({ reverb: v / 100 })} />
        <Knob label={t('delay')} value={set.delay * 100} min={0} max={80} step={1} mark={delay ? delay.delay * 100 : null} format={(v) => `${Math.round(v)}%`} onChange={(v) => update({ delay: v / 100 })} />
        <Knob label={t('delayTime')} value={set.time * 1000} min={DELAY_MIN * 1000} max={DELAY_MAX * 1000} step={1} mark={delay ? delay.time * 1000 : null} format={(v) => `${Math.round(v)} ms`} onChange={(v) => update({ time: v / 1000 })} />
        <Knob label={t('volume')} value={set.volume} min={-24} max={12} step={0.5} mark={null} format={signed} onChange={(volume) => update({ volume })} />
      </div>
      <div class="row panel-foot">
        <button class="main" onClick={s.exportRig}>{t('exportRig')}</button>
        <button onClick={s.copySettings}>{t('copy')}</button>
        <button onClick={s.copyLink}>{t('share')}</button>
        {s.stage.value === 'traced' && !s.song.value!.demo && submitUrl() && <a class="button" href={submitUrl()!} target="_blank" rel="noopener">{t('submit')}</a>}
        {changed && <button onClick={s.resetToSuggestion}>{t('reset')}</button>}
        <p class="hint">{t('penNote')} {t('driveNote')}</p>
        {s.echo.value && <p class="hint">{t('delayFound', Math.round(s.echo.value.time * 1000), Math.round(s.echo.value.mix * 100))}</p>}
      </div>
      {s.stage.value === 'traced' && <div class="rig-lower">
        <fieldset class="candidates">
          <legend title={t('withinHint')}>{t('candidates')}</legend>
          {shown.map((m) => {
            const a = s.amps.value.find((x) => x.id === m.amp)!;
            return (
              <label key={m.amp}>
                <input type="radio" name="amp" checked={m.amp === amp.id} onChange={() => s.chooseAmp(m.amp)} />
                <span class="cand-name">{s.ampName(a)}</span>
                <span class="cand-gap">{t('within', num(m.spectrumError))}</span>
              </label>
            );
          })}
          {top.every((m) => m.spectrumError > 3.5) && <p class="far">{t('far')}</p>}
          <p class="hint">{t('withinHint')}</p>
        </fieldset>
        {s.print.value && <Curve record={s.print.value} rig={rig} />}
        <div class="more">
          <h3>{t('moreTones')}</h3>
          <p>{t('importHint')}</p>
          <div class="row">
            <FileButton accept=".nam" onFile={s.importNam}>{t('importNam')}</FileButton>
            {t3kEnabled ? (
              <button class="t3k-button" onClick={() => (s.t3kSplash.value = true)}>{t('browse')}</button>
            ) : (
              <a class="button" href="https://www.tone3000.com/search?architecture=2" target="_blank" rel="noopener">{t('visit')}</a>
            )}
          </div>
        </div>
      </div>}
    </section>
  );
}

function Dock() {
  const side = s.side.value;
  const live = s.liveInfo.value;
  const meter = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!live) return;
    const buf = new Float32Array(1024);
    let raf = 0;
    const tick = () => {
      const input = s.activePlayer()?.liveInput;
      const m = input?.meters[input.channel];
      if (m && meter.current) {
        m.getFloatTimeDomainData(buf);
        const peak = buf.reduce((a, x) => Math.max(a, Math.abs(x)), 1e-5);
        meter.current.style.transform = `scaleX(${Math.max(0, Math.min(1, 1 + (20 * Math.log10(peak)) / 60))})`;
      }
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, [live]);
  return (
    <aside class={`dock dock-${side}`} aria-label={t('playing')}>
      <button id="player" class="play" onClick={s.togglePlay} aria-label={t(s.playing.value ? 'stop' : 'play')} aria-keyshortcuts="Space">
        <svg viewBox="0 0 24 24" aria-hidden="true">{s.playing.value ? <rect x="5" y="5" width="14" height="14" /> : <path d="M6 3.5L20.5 12L6 20.5Z" />}</svg>
      </button>
      {s.stage.value === 'traced' && <div class="switch" role="group" aria-label={`${t('record')} / ${t('yourRig')}`}>
        <button class="to-record" aria-pressed={side === 'record'} aria-keyshortcuts="X" onClick={() => s.hear('record')}>{t('record')}</button>
        <button class="to-rig" aria-pressed={side === 'rig'} aria-keyshortcuts="X" onClick={() => s.hear('rig')}>{t('yourRig')}</button>
      </div>}
      {side === 'record' ? (
        <div class="dock-options">
          <label class="check"><input type="radio" name="rec" checked={s.recordMode.value === 'guitar'} onChange={() => s.setRecordMode('guitar')} />{t('guitarOnly')}</label>
          <label class="check"><input type="radio" name="rec" checked={s.recordMode.value === 'song'} onChange={() => s.setRecordMode('song')} />{t('songMix')}</label>
        </div>
      ) : (
        <div class="dock-options">
          <label class="field">
            {t('source')}
            <select value={s.source.value} onChange={(e) => {
              const v = e.currentTarget.value;
              // Until the input opens, keep showing what is really playing.
              e.currentTarget.value = s.source.value;
              void s.setSource(v);
            }}>
              <option value="live">{t('myGuitar')}</option>
              {RIFFS.map((r) => <option key={r.id} value={r.id}>{t('riff', r.name)}</option>)}
            </select>
          </label>
          {live && (
            <>
              <label class="field">
                {t('input')}
                <select value={live.deviceId} onChange={(e) => s.setSource('live', e.currentTarget.value)}>
                  {s.devices.value.map((d) => <option key={d.deviceId} value={d.deviceId}>{d.label || t('input')}</option>)}
                </select>
              </label>
              {live.channels > 1 && (
                <label class="field">
                  {t('channel')}
                  <select value={live.channel} onChange={(e) => s.setChannel(Number(e.currentTarget.value))}>
                    {Array.from({ length: live.channels }, (_, i) => <option key={i} value={i}>{i + 1}</option>)}
                  </select>
                </label>
              )}
              <span class="meter" aria-hidden="true"><i ref={meter} /></span>
              <button onClick={s.setLevel} disabled={s.levelling.value}>{t(s.levelling.value ? 'levelling' : 'level')}</button>
              {s.stem.value && <label class="check"><input type="checkbox" checked={s.withBand.value} onChange={(e) => (s.withBand.value = e.currentTarget.checked)} />{t('band')}</label>}
              <small>{t('feedback')}</small>
            </>
          )}
        </div>
      )}
      <Shortcuts />
    </aside>
  );
}

function Splash() {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => ref.current!.showModal(), []);
  return (
    <dialog ref={ref} onClose={() => (s.t3kSplash.value = false)} aria-label="TONE3000">
      <div class="splash-logos"><span class="wordmark">Calco</span><img src="./brand/tone3000-logo.svg" alt="TONE3000" /></div>
      <p>{t('t3kSplash')}</p>
      <div class="row">
        <button class="main" onClick={s.browseTone3000}>{t('continue')}</button>
        <button onClick={() => ref.current!.close()}>{t('close')}</button>
      </div>
    </dialog>
  );
}
