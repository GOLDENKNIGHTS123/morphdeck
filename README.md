# MORPHDECK

**A local-first file conversion workstation.** MORPHDECK brings five focused conversion decks into one hardware-inspired interface, with processing performed on the user's device.

## Built for local processing

MORPHDECK is designed around a **client-side, zero-server file-processing architecture**. Files are read in the browser and passed to Web Workers for conversion. There is no application upload endpoint and no cloud conversion service in the processing flow.

- **Local WebAssembly:** FFmpeg is bundled with the app and runs in the browser for media processing.
- **Worker-based processing:** Conversion work is moved off the main UI thread where supported.
- **Cross-origin isolation:** COOP and COEP headers enable `SharedArrayBuffer` for the multithreaded FFmpeg build.
- **Local output:** Converted files are returned to the browser for download.

> Hosting serves the application assets, but conversion inputs are processed client-side rather than uploaded to a MORPHDECK backend. Browser memory, available codecs, and device performance still affect which conversions can run.

## Five conversion decks

| Deck | Focus | Formats and tasks |
| --- | --- | --- |
| **01 — Files & Docs** | Documents and structured data | PDF, DOCX, XLSX, CSV, TXT, Markdown, HTML, JSON, XML |
| **02 — Sounds & Audio** | Audio transcoding and extraction | MP3, WAV, FLAC, OGG, AAC, M4A, OPUS |
| **03 — Videos & Motion** | Video transcoding and motion images | MP4, MKV, MOV, WEBM, AVI, GIF |
| **04 — Images & RAW** | Image conversion and resizing | PNG, JPG, WEBP, AVIF, SVG, ICO; HEIC input is not currently enabled |
| **05 — Archives** | Local archive workflows | ZIP creation and extraction |

Available routes depend on the detected input format and browser capabilities. Document conversions that rebuild content may not preserve every detail of complex original formatting.

## Tech stack

- React + TypeScript
- Vite
- Web Workers
- FFmpeg WebAssembly (`@ffmpeg/core-mt`)
- PDF.js, pdf-lib, SheetJS, DOCX tooling, and fflate

## Run locally

**Requirements:** Node.js (current LTS recommended) and npm.

```bash
# 1. Clone the repository
git clone <your-repository-url>
cd Browsers

# 2. Install dependencies
npm install

# 3. Start the development server
npm run dev
```

Open the local URL printed by Vite (normally `http://localhost:5173`).

## Verify and build

```bash
# Run the conversion unit tests
npx vitest run

# Check TypeScript
npx tsc --noEmit

# Create the production bundle
npm run build

# Serve the production bundle locally
npm run preview
```

The production output is written to `dist/`.

## Deploy to Vercel

1. Push this repository to GitHub.
2. In Vercel, choose **Add New → Project** and import the GitHub repository.
3. Keep the detected Vite settings: build command `npm run build` and output directory `dist`.
4. Deploy. No application environment variables are required for the current client-side workflow.

`vercel.json` applies these headers to every deployed route:

- `Cross-Origin-Opener-Policy: same-origin`
- `Cross-Origin-Embedder-Policy: require-corp`

The Vite development and preview servers are configured with the same isolation headers. After deployment, verify `window.crossOriginIsolated` is `true` in the browser console before testing multithreaded FFmpeg functionality.

## Repository notes

- Keep `public/` and its local runtime assets in version control; they are part of the deployable application.
- Do not commit `node_modules/`, `dist/`, local `.env*` files, or logs.
- The application does not require a conversion backend. Third-party hosting still serves the static app and its bundled assets.

