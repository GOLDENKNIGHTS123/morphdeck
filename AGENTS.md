# AGENTS.md — Browser WASM & Y2K Hardware UI Engineering Rules

## 1. Zero-Server & Non-Blocking Architecture
- **100% Client-Side:** Never create backend APIs, cloud uploads, or external storage. Every file conversion runs locally in the user's browser.
- **Strict Web Worker Isolation:** Never run file parsing, compression, canvas resizing, or WASM codecs on the main React UI thread. Route all conversion jobs through dedicated Web Workers (`src/workers/`).
- **Zero-Copy Transferables:** When sending `ArrayBuffer` or `Uint8Array` payloads between the main thread and Web Workers, always pass `[buffer]` in `postMessage(data, [buffer])` so large files are transferred without duplicating RAM.
- **Strict Memory Cleanup:** Always call `URL.revokeObjectURL()` whenever replacing, regenerating, or clearing converted download blobs so large files never leak browser memory.

## 2. Vite, WASM & Codec Standards
- **COOP / COEP Headers:** Always configure `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp` in `vite.config.ts` (for both `server` and `preview`) so `SharedArrayBuffer` enables multi-threaded `ffmpeg.wasm`.
- **Worker Bundling:** Configure `worker: { format: 'es' }` in `vite.config.ts` and exclude `@ffmpeg/ffmpeg` and `@ffmpeg/util` from `optimizeDeps` to prevent Vite pre-bundling crashes.
- **Lazy Engine Loading:** Never load multi-megabyte WASM binaries (`ffmpeg.wasm`, `ImageMagick`) on initial page load. Load each engine dynamically only when a dropped file requires it, streaming download % progress to the LCD status bar.
- **Magic-Byte File Detection:** Detect true file types using binary header signatures (magic bytes) alongside file extensions so renamed or extensionless files still convert accurately.

## 3. Y2K Retro Hardware Deck UI Standards
- **Visual System:** Pitch-black technical dot/grid background (`#09090B`), brushed dark gunmetal chassis (`#18181B`), `2px` solid acid-lime (`#CCFF00`) borders, hard offset shadows (`6px 6px 0px #000`), and a recessed phosphor-green (`#0D1F12`) LCD screen with glowing `#39FF14` monospace text (`VT323` and `JetBrains Mono`) and subtle CRT scanlines.
- **Anti-SaaS Rule:** Never use generic soft rounded cards, blur shadows, or SaaS boilerplate layouts. Every control must look like tactile Y2K hardware (chunky beveled buttons with `border-b-4 active:border-b-0 active:translate-y-1`).
- **Zero-Asset Synth Audio:** Synthesize all mechanical button clicks, hover ticks, error buzzes, and completion chimes using the native `Web Audio API` (`AudioContext`) with a mute toggle—never load external `.mp3`/`.wav` UI audio files.
- **UI Legibility:** Minimum readable font size is 12px (`text-xs`); never use sub-12px micro-text or low-contrast dim gray labels.

## 4. Quality Gate
- Before concluding any task, run `npx tsc --noEmit` and `npm run build` to guarantee zero TypeScript or Vite bundling errors.
