<p align="center">
  <img src="./public/banner.jpg" alt="MORPHDECK" width="520" />
</p>

<p align="center">
  <img src="https://img.shields.io/badge/React-20232A?logo=react&logoColor=61DAFB" alt="React" />
  <img src="https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white" alt="TypeScript" />
  <img src="https://img.shields.io/badge/Vite-646CFF?logo=vite&logoColor=white" alt="Vite" />
  <img src="https://img.shields.io/badge/WebAssembly-654FF0?logo=webassembly&logoColor=white" alt="WebAssembly" />
  <img src="https://img.shields.io/badge/FFmpeg.wasm-007808?logo=ffmpeg&logoColor=white" alt="FFmpeg.wasm" />
  <img src="https://img.shields.io/badge/100%25-Client--Side-39FF14" alt="100% Client-Side" />
</p>

<h3 align="center">A local-first file conversion workstation.</h3>

<p align="center">
  Five focused conversion decks. One tactile hardware-inspired console. Your files stay on your device.
</p>

<p align="center">
  <a href="https://morphdeck-nu.vercel.app/"><strong>⚡ OPEN THE LIVE DEMO →</strong></a>
</p>

<p align="center">
  <img src="./public/preview.jpg" alt="MORPHDECK conversion console preview" width="100%" />
</p>

## Why MORPHDECK?

**Your files. Your machine. No upload detours.** MORPHDECK turns everyday file conversion into a focused, hardware-inspired workflow—without sending your conversion inputs to a cloud processing service.

- **Local by design:** Files are handled in your browser. There is no MORPHDECK upload endpoint or conversion backend.
- **Heavy work off the UI:** Web Workers keep conversion tasks away from the main interface thread where supported.
- **Serious media tools:** FFmpeg WebAssembly powers audio and video processing directly in the browser.
- **One console, five workflows:** Switch between dedicated decks instead of wrestling with a cluttered toolbox.
- **Your output stays local:** Converted files are returned for download from the browser.

> Hosting delivers the app and its assets; conversion inputs are processed client-side. Browser memory, codec support, and device performance can affect which conversions are available.

## The 5-Deck System

| Deck | What it handles | Formats and tasks |
| --- | --- | --- |
| **01 — Files & Docs** | Documents and structured data | PDF, DOCX, XLSX, CSV, TXT, Markdown, HTML, JSON, XML |
| **02 — Sounds & Audio** | Audio transcoding and extraction | MP3, WAV, FLAC, OGG, AAC, M4A, OPUS |
| **03 — Videos & Motion** | Video transcoding and motion images | MP4, MKV, MOV, WEBM, AVI, GIF |
| **04 — Images & RAW** | Image conversion and resizing | PNG, JPG, WEBP, AVIF, SVG, ICO |
| **05 — Archives** | Local archive workflows | ZIP creation and extraction |

Available routes depend on the detected input format and browser capabilities. HEIC input is not currently enabled. Rebuilt documents may not retain every detail of complex source formatting.

## Run it locally

**Requirements:** Node.js (current LTS recommended) and npm.

```bash
git clone <your-repository-url>
cd Browsers
npm install && npm run dev
```

Open the local URL printed by Vite (normally `http://localhost:5173`).

## Verify and build

```bash
npx vitest run       # Conversion tests
npx tsc --noEmit     # TypeScript check
npm run build        # Production build
npm run preview      # Preview the production build
```

The production bundle is written to `dist/`.

## Deployment

MORPHDECK can be deployed as a static Vite application. For Vercel, import the repository and use:

- **Build command:** `npm run build`
- **Output directory:** `dist`
- **Environment variables:** None required for the current client-side workflow

`vercel.json` configures the cross-origin isolation headers required by the multithreaded FFmpeg build:

- `Cross-Origin-Opener-Policy: same-origin`
- `Cross-Origin-Embedder-Policy: require-corp`

The Vite development and preview servers use the same headers. After deployment, check that `window.crossOriginIsolated` is `true` in the browser console before testing multithreaded FFmpeg functionality.

## Project notes

- Keep `public/` and its assets in version control; the banner and console preview are loaded from this directory.
- Do not commit `node_modules/`, `dist/`, local `.env*` files, or logs.
- MORPHDECK does not require a conversion backend. Hosting still serves the static application and bundled runtime assets.
