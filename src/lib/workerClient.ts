import type { ConvertWorkerRequest, ConvertWorkerResponse } from '../workers/convert.worker'

export function createConvertWorker(): Worker {
  return new Worker(new URL('../workers/convert.worker.ts', import.meta.url), { type: 'module' })
}

export function transferFiles(files: File[]): Promise<Array<{ name: string; buffer: ArrayBuffer }>> {
  return Promise.all(files.map(async file => ({ name: file.webkitRelativePath || file.name, buffer: await file.arrayBuffer() })))
}

export function postWorkerRequest(worker: Worker, request: ConvertWorkerRequest) {
  const transfer = 'files' in request ? request.files.map(file => file.buffer) : []
  worker.postMessage(request, transfer)
}

export function requestPhase2Engine(worker: Worker, engine: 'ffmpeg.wasm' | 'pdf-lib') {
  worker.postMessage({ type: 'phase2', engine } satisfies ConvertWorkerRequest)
}

export type { ConvertWorkerResponse }
