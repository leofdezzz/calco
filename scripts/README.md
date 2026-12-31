# Scripts reference

These scripts build Calco's reference data, generate the demo song, measure the matcher, and add contributed sounds. The main [README](../README.md) lists the evaluation commands; this page describes every file in this folder and what each one reads and writes.

Paths below are relative to the repository root unless they start with `$NAM_LIBRARY` or `$EVAL_DIR`. TypeScript scripts are run directly with Node, as in the main README (for example `node scripts/build-prints.ts`); `package.json` requires Node `>=24`. There is no `tsx` step.

| Script | What it does | Arguments and environment | Reads | Writes |
| --- | --- | --- | --- | --- |
| [`add-sound.ts`](./add-sound.ts) | Adds a contributed sound to the library index. | No arguments. `ISSUE_BODY` (required in practice: it must contain a Calco `#song=` link, otherwise the script throws) and `ISSUE_USER` (default: empty string, stored as `by`). | `public/sounds.json`, plus the song hash and name decoded from `ISSUE_BODY` with `src/share.ts`. | `public/sounds.json`, with the new entry sorted by song name. Its `id` is a slug of the song name, with `-2`, `-3`, and so on added if that id is taken. |
| [`build-prints.ts`](./build-prints.ts) | Renders a separate reference fingerprint (print) for every amp, every drive setting in `GAINS`, and every `TRAIN` riff — each print records its `amp`, `gain`, `di`, `level`, `spectrum`, and `drive` — plus a print for every cab. | No arguments. `NAM_LIBRARY` is required through `lib.ts`. | Amp models in `public/models/`, cab impulse responses in `$NAM_LIBRARY/irs/<cab>.wav`, DI riffs `$NAM_LIBRARY/inputs/<name> - Guitar.wav`, and the NAM engine in `public/engine/`. | `public/prints.json` containing `prints` and `cabs`. |
| [`demo-band.py`](./demo-band.py) | Synthesizes drums and bass around the rendered demo guitar and mixes the full demo song. | Three arguments: rendered guitar `.f32`, DI `.wav`, output `.wav`. No environment variables. | The raw float32 guitar file and the DI wav named by its arguments. It detects the tempo from the DI (searching 160 to 167 BPM) and follows the DI pitch for the bass line. | The output wav named by its third argument, as 48 kHz 16-bit PCM. |
| [`demo-guitar.ts`](./demo-guitar.ts) | Renders the demo guitar part through the fixed demo rig (`jcm800` amp, `celestion` cab, drive 4, EQ `[2, -2, 1, 2, 0]`). | One argument: the output path. `NAM_LIBRARY` is required through `lib.ts`. | `$NAM_LIBRARY/inputs/Pop Punk - Guitar.wav` (the whole file), `public/models/jcm800.nam`, `$NAM_LIBRARY/irs/celestion.wav`, and the NAM engine in `public/engine/`. | Raw float32 samples to the path given as its argument. |
| [`eval-mix.py`](./eval-mix.py) | Mixes rendered evaluation guitars over a backing track, separates them again with a Demucs ONNX model, and saves the separated guitar. | Two arguments: backing track `.wav` and Demucs `.onnx` model. `EVAL_DIR` is required. | `$EVAL_DIR/cases.json`, the `<case>.f32` files listed there, the backing wav (stereo, 44.1 kHz, at least about 22 seconds), and the ONNX model. | `$EVAL_DIR/<case>.sep` raw float32 files for a subset of cases only: the first seven amps (`deluxe`, `ac10`, `jc120`, `dumble`, `jcm800`, `v2`, `evh5153`) on all three riffs (Raid, John, and Hotrod), and each remaining amp on only one of those riffs. It fails if a selected case is missing its `.f32` file, rather than skipping it. |
| [`eval-render.ts`](./eval-render.ts) | Renders the held-out evaluation cases: every amp, every `HELD_OUT` riff, two deterministic random rigs each (random drive, cab, and EQ). | No arguments. `EVAL_DIR` and `NAM_LIBRARY` are required. | DI riffs from `$NAM_LIBRARY/inputs/`, cab IRs from `$NAM_LIBRARY/irs/`, amp models in `public/models/`, and the NAM engine in `public/engine/`. | `$EVAL_DIR/cases.json` describing every case, plus `$EVAL_DIR/<case>.f32` audio for the first render (`n0`) of the Raid, John, and Hotrod riffs only. |
| [`evaluate.ts`](./evaluate.ts) | Scores the matcher against the rendered cases and prints top-1 and top-3 amp accuracy for isolated, drive-off, and separated-from-mix clips. | No arguments. `EVAL_DIR` and `NAM_LIBRARY` are required. | `public/prints.json`, `$EVAL_DIR/cases.json`, the `<case>.f32` and `<case>.sep` files that exist in `EVAL_DIR`, DI riffs from `$NAM_LIBRARY/inputs/` (for separated cases), cab IRs, and the NAM engine. | Nothing; results are printed to the console. |
| [`lib.ts`](./lib.ts) | Shared helpers and constants for the TypeScript scripts; it is imported, not run on its own. | `NAM_LIBRARY` is required: importing this file throws if it is not set. | Defines `AMPS` and `CABS`, the `GAINS` drive settings, and the `TRAIN` and `HELD_OUT` riff lists. Its helpers decode audio with `ffmpeg` (`decode`, `di`), load the NAM engine from `public/engine/nam-engine.wasm` and `public/engine/nam-worklet.js` (`engine`), and read amp models from `public/models/<id>.nam` (`ampJson`). | Nothing. |

## Requirements by group

- **TypeScript scripts** ([`add-sound.ts`](./add-sound.ts), [`build-prints.ts`](./build-prints.ts), [`demo-guitar.ts`](./demo-guitar.ts), [`eval-render.ts`](./eval-render.ts), [`evaluate.ts`](./evaluate.ts), and [`lib.ts`](./lib.ts)): Node `>=24` (from `package.json`), run directly as `node scripts/<name>.ts`. Everything except `add-sound.ts` goes through `lib.ts`, so those scripts also need `NAM_LIBRARY` pointing at a folder with `inputs/` (DI riffs) and `irs/` (cab impulse responses), plus `ffmpeg` on the `PATH`, which `lib.ts` uses to decode audio to 48 kHz mono float32. `add-sound.ts` needs neither `NAM_LIBRARY` nor `ffmpeg`.
- **Python scripts**: [`demo-band.py`](./demo-band.py) imports `numpy`, `soundfile`, and `scipy` (`scipy.signal`). [`eval-mix.py`](./eval-mix.py) imports `numpy`, `onnxruntime`, `soundfile`, and `scipy` (`scipy.signal`). Neither Python script calls `ffmpeg` directly.
- **Environment variables**: `NAM_LIBRARY` (required by `lib.ts` and everything importing it), `EVAL_DIR` (required by `eval-render.ts`, `eval-mix.py`, and `evaluate.ts`; it is the folder holding `cases.json` and the rendered case audio), and `ISSUE_BODY` / `ISSUE_USER` (used only by `add-sound.ts`; `ISSUE_USER` defaults to an empty string).

## Evaluation order

See the main [README](../README.md#how-it-works) for the exact commands. In order:

1. [`build-prints.ts`](./build-prints.ts) writes `public/prints.json` from the `TRAIN` riffs.
2. [`eval-render.ts`](./eval-render.ts) writes `$EVAL_DIR/cases.json` and the selected `.f32` case audio from the `HELD_OUT` riffs.
3. [`eval-mix.py`](./eval-mix.py) turns those `.f32` files into `.sep` files by mixing over a backing track and separating with Demucs. This step is only needed for the separated-from-mix score.
4. [`evaluate.ts`](./evaluate.ts) reads `public/prints.json` and the case files in `EVAL_DIR` and prints the accuracy summary.

## Demo order

1. [`demo-guitar.ts`](./demo-guitar.ts) renders the Pop Punk DI through the demo rig to a raw float32 file at the path you pass it.
2. [`demo-band.py`](./demo-band.py) takes that float32 file, the original DI wav (`$NAM_LIBRARY/inputs/Pop Punk - Guitar.wav`), and an output wav path, then writes the full mix with synthesized drums and bass.

## Adding a sound

[`add-sound.ts`](./add-sound.ts) is standalone: it does not use `lib.ts`, `NAM_LIBRARY`, or `ffmpeg`. Given `ISSUE_BODY` containing a Calco `#song=` link and, optionally, `ISSUE_USER`, it appends the decoded song to `public/sounds.json` and logs the id it added.
