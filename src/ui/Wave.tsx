import { useEffect, useRef } from 'preact/hooks';

interface Props {
  audio: Float32Array;
  color: string;
  /** 0 to 1, polled while playing. */
  position?: () => number | null;
  label: string;
}

/** A waveform in ink. */
export function Wave({ audio, color, position, label }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const head = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = canvas.current!;
    const draw = () => {
      const dpr = devicePixelRatio;
      const w = (el.width = Math.round(el.clientWidth * dpr));
      const h = (el.height = Math.round(el.clientHeight * dpr));
      const g = el.getContext('2d')!;
      const step = audio.length / w;
      const peaks = new Float32Array(w);
      let max = 1e-6;
      for (let x = 0; x < w; x++) {
        const end = Math.min(audio.length, Math.ceil((x + 1) * step));
        const jump = Math.max(1, Math.floor(step / 200));
        for (let i = Math.floor(x * step); i < end; i += jump) peaks[x] = Math.max(peaks[x], Math.abs(audio[i]));
        max = Math.max(max, peaks[x]);
      }
      g.fillStyle = color;
      for (let x = 0; x < w; x++) {
        const y = Math.max(dpr, (peaks[x] / max) * h);
        g.fillRect(x, (h - y) / 2, 1, y);
      }
    };
    draw();
    const o = new ResizeObserver(draw);
    o.observe(el);

    // Zoom or a screen change can leave the canvas's CSS size unchanged.
    let resolution: MediaQueryList;
    const watchResolution = () => {
      resolution = matchMedia(`(resolution: ${devicePixelRatio}dppx)`);
      resolution.addEventListener('change', onChange, { once: true });
    };
    const onChange = () => {
      watchResolution();
      draw();
    };
    watchResolution();

    return () => {
      o.disconnect();
      resolution.removeEventListener('change', onChange);
    };
  }, [audio, color]);

  useEffect(() => {
    if (!position) return;
    let raf = 0;
    const tick = () => {
      const p = position();
      if (head.current) {
        head.current.hidden = p === null;
        if (p !== null) head.current.style.left = `${p * 100}%`;
      }
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, [position]);

  return (
    <div class="wave">
      <canvas ref={canvas} role="img" aria-label={label} />
      {position && <div class="playhead" ref={head} hidden />}
    </div>
  );
}
