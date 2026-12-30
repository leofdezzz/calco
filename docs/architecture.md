# How Calco works

This guide follows one song from opening a file to playing and sharing the result. It is a map for finding the right file. The code has the details.

Everything runs in the browser. The page downloads files it needs, such as the separation model, amp captures and impulse responses, but the song itself is never uploaded.

```mermaid
flowchart TD
  A["Audio file, browser tab or demo"] --> B["song + region<br/>src/store.ts"]
  B -->|"trace(): the chosen region, 44.1 kHz stereo"| C["Separation worker<br/>src/workers/separate.ts"]
  C -->|"guitar stem"| D["finishTrace()<br/>src/store.ts"]
  D -->|"mono, 48 kHz"| E["Analysis worker<br/>src/workers/analyze.ts"]
  E -->|"tone print, matches, delay, levels"| F["Signals in src/store.ts"]
  F --> G["Interface<br/>src/ui/"]
  F --> H["Player<br/>src/audio/player.ts"]
  F --> I["Link, text or zip<br/>src/share.ts, src/dsp/zip.ts"]
```

## State

[`src/store.ts`](../src/store.ts) holds the state as [Preact signals](https://preactjs.com/guide/v10/signals/) and the functions that change it. Components in [`src/ui/`](../src/ui/) read the signals and call those functions.

`stage` says where the user is:

| Stage | Meaning |
| --- | --- |
| `empty` | No song |
| `song` | A song is open and a region is chosen |
| `working` | The guitar is being separated or matched |
| `traced` | A result is ready |
| `shared` | A sound opened from a link or the library, with no song behind it |

## 1. Open a song and choose a region

`openSong()` decodes the file at 44.1 kHz, the rate the separation model expects. A `.nam` file goes to `importNam()` instead. Audio can also come from `listen()`, which records a browser tab through [`src/audio/listen.ts`](../src/audio/listen.ts), or from `openDemo()`, which brings its own guitar stem and skips step 2.

`setSong()` rejects anything shorter than 3 seconds. It then selects the loudest stretch of up to 16 seconds as the first `region`, which the user can move.

## 2. Separate the guitar

`trace()` cuts the region and sends it to [`src/workers/separate.ts`](../src/workers/separate.ts), so the page stays responsive. The worker:

1. Downloads the model the first time and keeps it in the browser's cache.
2. Runs it with ONNX Runtime on WebGPU, or on WebAssembly if WebGPU is missing or fails. Adding `?cpu` to the address forces WebAssembly.
3. Works through overlapping windows of 7.8 seconds and blends them.
4. Sends progress messages, then the guitar in stereo.

The model needs a spectrogram next to the waveform. That part is in [`src/dsp/demucs.ts`](../src/dsp/demucs.ts).

## 3. Measure and match

`finishTrace()` stops with a message if the guitar is more than 30 dB below the mix. Otherwise it converts the stem to mono at 48 kHz and sends it to [`src/workers/analyze.ts`](../src/workers/analyze.ts), which uses:

| File | Job |
| --- | --- |
| [`features.ts`](../src/dsp/features.ts) | Measures the tone print: the spectrum in 21 bands, and how saturated the guitar is |
| [`match.ts`](../src/dsp/match.ts) | Compares the print with the reference prints in `prints.json`. It estimates the gain of each amp, tries the cabs, fits the EQ, and sorts the results from closest to farthest |
| [`echo.ts`](../src/dsp/echo.ts) | Looks for a delay |
| [`eq.ts`](../src/dsp/eq.ts) | The five EQ bands, shared by the matcher, the player and the export |

Back in the store, the closest match becomes the chosen amp, and its gain, cab and EQ become the starting position of the knobs.

An imported capture has no reference print. `addAmp()` sends it to the same worker, which plays a few riffs through it with [`nam-offline.ts`](../src/dsp/nam-offline.ts), measures them and adds the prints for this visit. A traced song is then matched again.

## 4. Play

[`src/audio/player.ts`](../src/audio/player.ts) owns the Web Audio graph. It starts with the first playback. The record and the rig play together, and `hear()` crossfades between them, so switching sides is immediate.

```mermaid
flowchart LR
  R["Riff or live guitar"] --> N["Amp (NAM)"] --> K["Cab"] --> Q["EQ"] --> V["Delay and reverb"] --> L["Volume"] --> M["Master"]
  S["Record: guitar or full song"] --> M
  B["Band without the guitar"] --> M
  M --> O["Limiter"] --> P["Speakers"]
```

The store brings both sides to about the same level before they reach the player, so the louder one does not win the comparison.

## 5. Share or export

- **Link:** [`src/share.ts`](../src/share.ts) writes the title, amp, cab and knob positions after the `#` of the address. There is no audio in it. `fromHash()` checks every value it reads, because links come from strangers. Imported captures exist only on the user's computer, so they cannot be shared by link.
- **Text:** [`src/settings-text.ts`](../src/settings-text.ts) writes the settings in words.
- **Zip:** `exportRig()` packs the capture, an impulse response with the cab and the EQ in one ([`cab-ir.ts`](../src/dsp/cab-ir.ts)), and instructions for the NAM plugin. A TONE3000 capture is linked instead of included.
- **Guitar:** `saveStem()` saves the separated guitar as a mono WAV file.

## Where to start

| To change | Look in |
| --- | --- |
| What the user sees | [`src/ui/`](../src/ui/), [`src/locales/`](../src/locales/) |
| What happens after a click | [`src/store.ts`](../src/store.ts) |
| How a sound is measured or matched | [`src/dsp/`](../src/dsp/), with tests in [`test/`](../test/) |
| How the rig sounds | [`src/audio/player.ts`](../src/audio/player.ts) |
