import { requestPhase2Engine } from './workerClient'

/** Typed worker entry point for a future lazy-loaded ffmpeg.wasm pipeline. */
export function requestMediaEngine(worker: Worker): void {
  requestPhase2Engine(worker, 'ffmpeg.wasm')
}

/** Typed worker entry point for a future lazy-loaded pdf-lib pipeline. */
export function requestDocumentEngine(worker: Worker): void {
  requestPhase2Engine(worker, 'pdf-lib')
}
