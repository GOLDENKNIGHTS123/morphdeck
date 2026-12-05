import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { Document, Packer, Paragraph } from 'docx'
import { PDFDocument } from 'pdf-lib'
import * as XLSX from 'xlsx'
import { strToU8, zipSync } from 'fflate'
import { detectFileKind } from '../lib/magicBytes'

type WorkerMessage = { type: string; outputs?: Array<{ name: string; buffer: ArrayBuffer; mime: string }>; message?: string; stage?: string }
type WorkerScopeMock = { onmessage?: (event: MessageEvent) => void; postMessage: (message: WorkerMessage, transfer?: Transferable[]) => void; location: { href: string } }
const originalSelf = (globalThis as typeof globalThis & { self?: unknown }).self
let workerScope: WorkerScopeMock

// The worker's PDF.js extraction path is exercised here with a deterministic
// parser stub. The production PDF.js worker asset itself is verified by Vite's
// production build; browser-worker execution needs a real browser runtime.
vi.mock('pdfjs-dist/legacy/build/pdf.mjs', () => ({
  GlobalWorkerOptions: { workerSrc: '' },
  getDocument: () => ({ promise: Promise.resolve({
    numPages: 1,
    getPage: async () => ({ getTextContent: async () => ({ items: [{ str: 'MORPHDECK PDF FIXTURE', hasEOL: true }] }), cleanup: () => undefined }),
    cleanup: async () => undefined,
  }) }),
}))

async function runWorker(files: Array<{ name: string; buffer: ArrayBuffer }>, target: string): Promise<WorkerMessage> {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error(`Worker timed out: ${files[0]?.name} → ${target}`)), 15000)
    workerScope.postMessage = message => {
      if (message.type === 'done' || message.type === 'error') { clearTimeout(timeout); resolve(message) }
    }
    workerScope.onmessage?.({ data: { type: 'convert', files, target, quality: 90 } } as MessageEvent)
  })
}

const bufferOf = (value: string) => strToU8(value).buffer as ArrayBuffer
const outputBytes = (message: WorkerMessage) => message.outputs?.[0]?.buffer

describe('MORPHDECK conversion engine integration', () => {
  let docxBuffer: ArrayBuffer
  let xlsxBuffer: ArrayBuffer
  let pdfBuffer: ArrayBuffer

  beforeAll(async () => {
    workerScope = { postMessage: () => undefined, location: { href: 'http://localhost/' } }
    Object.defineProperty(globalThis, 'self', { configurable: true, value: workerScope })
    await import('../workers/convert.worker')
    const doc = new Document({ sections: [{ children: [new Paragraph('MORPHDECK AUTOMATED FIXTURE'), new Paragraph('Readable document text for route verification.')] }] })
    docxBuffer = Uint8Array.from(await Packer.toBuffer(doc)).buffer
    const workbook = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([['Name', 'Score'], ['Aryan', 100], ['Test', 95]]), 'Results')
    xlsxBuffer = XLSX.write(workbook, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer
    const pdf = await PDFDocument.create()
    const page = pdf.addPage()
    page.drawText('MORPHDECK PDF FIXTURE')
    pdfBuffer = Uint8Array.from(await pdf.save()).buffer
  })

  afterAll(() => {
    if (originalSelf === undefined) Reflect.deleteProperty(globalThis, 'self')
    else Object.defineProperty(globalThis, 'self', { configurable: true, value: originalSelf })
  })

  it('distinguishes OpenXML ZIP containers by extension', () => {
    const zip = zipSync({ 'word/document.xml': strToU8('<w:document/>') })
    const buffer = zip.buffer.slice(zip.byteOffset, zip.byteOffset + zip.byteLength)
    expect(detectFileKind(buffer, 'sample.docx').kind).toBe('docx')
    expect(detectFileKind(buffer, 'sample.xlsx').kind).toBe('xlsx')
    expect(detectFileKind(buffer, 'sample.pptx').kind).toBe('pptx')
    expect(detectFileKind(buffer, 'sample.epub').kind).toBe('epub')
    expect(detectFileKind(buffer, 'sample.zip').kind).toBe('zip')
  })

  it.each(['pdf', 'txt', 'md', 'html', 'json', 'xml', 'csv', 'xlsx'])('converts DOCX → %s to a non-empty valid output', async target => {
    const result = await runWorker([{ name: 'fixture.docx', buffer: docxBuffer }], target)
    expect(result.type, result.message).toBe('done')
    const bytes = outputBytes(result)
    expect(bytes?.byteLength).toBeGreaterThan(0)
    if (target === 'pdf') expect(new TextDecoder().decode(bytes!.slice(0, 5))).toBe('%PDF-')
    if (target === 'xlsx') expect(new TextDecoder().decode(bytes!.slice(0, 2))).toBe('PK')
    if (target === 'html') expect(new TextDecoder().decode(bytes!)).toContain('<article>')
    if (target === 'txt' || target === 'md' || target === 'csv') expect(new TextDecoder().decode(bytes!)).toContain('MORPHDECK AUTOMATED FIXTURE')
  })

  it.each(['csv', 'json', 'pdf', 'docx', 'html', 'md', 'txt', 'xml'])('converts XLSX → %s to a non-empty output', async target => {
    const result = await runWorker([{ name: 'fixture.xlsx', buffer: xlsxBuffer }], target)
    expect(result.type, result.message).toBe('done')
    expect(outputBytes(result)?.byteLength).toBeGreaterThan(0)
    if (target === 'pdf') expect(new TextDecoder().decode(outputBytes(result)!.slice(0, 5))).toBe('%PDF-')
  })

  it.each(['txt', 'md', 'html', 'docx', 'json', 'xml', 'csv', 'xlsx'])('extracts PDF → %s through the bundled PDF.js worker', async target => {
    const result = await runWorker([{ name: 'fixture.pdf', buffer: pdfBuffer }], target)
    expect(result.type, result.message).toBe('done')
    expect(outputBytes(result)?.byteLength).toBeGreaterThan(0)
    if (target === 'docx' || target === 'xlsx') expect(new TextDecoder().decode(outputBytes(result)!.slice(0, 2))).toBe('PK')
    if (target === 'txt' || target === 'md' || target === 'csv') expect(new TextDecoder().decode(outputBytes(result)!)).toContain('MORPHDECK PDF FIXTURE')
  })

  it('converts CSV ↔ JSON as tabular data', async () => {
    const csv = await runWorker([{ name: 'rows.csv', buffer: bufferOf('name,score\nAda,99\nLinus,98') }], 'json')
    expect(csv.type, csv.message).toBe('done')
    expect(new TextDecoder().decode(outputBytes(csv)!)).toContain('Ada')
    const json = await runWorker([{ name: 'rows.json', buffer: bufferOf('[{"name":"Ada","score":99}]') }], 'csv')
    expect(json.type, json.message).toBe('done')
    expect(new TextDecoder().decode(outputBytes(json)!)).toContain('name,score')
  })

  it('creates and extracts a ZIP archive', async () => {
    const packed = await runWorker([{ name: 'note.txt', buffer: bufferOf('archive payload') }], 'zip')
    expect(packed.type, packed.message).toBe('done')
    const archive = outputBytes(packed)!
    expect(archive.byteLength).toBeGreaterThan(0)
    expect(new TextDecoder().decode(archive.slice(0, 2))).toBe('PK')
    const extracted = await runWorker([{ name: 'note.zip', buffer: archive }], 'extract')
    expect(extracted.type, extracted.message).toBe('done')
    expect(new TextDecoder().decode(outputBytes(extracted)!)).toBe('archive payload')
  })

  it('packs a valid multi-resolution ICO directory', async () => {
    const pngSignature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])
    class FakeCanvas {
      width: number
      height: number
      constructor(width: number, height: number) { this.width = width; this.height = height }
      getContext() { return { clearRect: () => undefined, drawImage: () => undefined } }
      async convertToBlob(options: { type: string }) {
        const signature = options.type === 'image/png' ? pngSignature : new Uint8Array([0xff, 0xd8, 0xff, 0x00])
        return new Blob([signature], { type: options.type })
      }
    }
    Object.defineProperty(globalThis, 'OffscreenCanvas', { configurable: true, value: FakeCanvas })
    Object.defineProperty(globalThis, 'createImageBitmap', { configurable: true, value: async () => ({ width: 64, height: 64, close: () => undefined }) })
    const result = await runWorker([{ name: 'icon-source.png', buffer: pngSignature.buffer }], 'ico')
    expect(result.type, result.message).toBe('done')
    const ico = new Uint8Array(outputBytes(result)!)
    const view = new DataView(ico.buffer)
    expect(view.getUint16(2, true)).toBe(1)
    expect(view.getUint16(4, true)).toBe(6)
    expect([16, 32, 48, 64, 128, 0]).toEqual(Array.from({ length: 6 }, (_, index) => ico[6 + index * 16]))
    expect(ico.byteLength).toBeGreaterThan(6 + 6 * 16)
  })

  it('preserves PDF fixture validity for identity conversion', async () => {
    const result = await runWorker([{ name: 'fixture.pdf', buffer: pdfBuffer }], 'pdf')
    expect(result.type, result.message).toBe('done')
    expect(new TextDecoder().decode(outputBytes(result)!.slice(0, 5))).toBe('%PDF-')
  })
})
