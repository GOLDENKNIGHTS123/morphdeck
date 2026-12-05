/// <reference lib="webworker" />
import { strToU8, unzipSync, zipSync } from 'fflate'
import { detectFileKind, type FileKind } from '../lib/magicBytes'
import ffmpegCoreURL from '@ffmpeg/core-mt?url'
import ffmpegWasmURL from '@ffmpeg/core-mt/wasm?url'
import ffmpegWorkerURL from '@ffmpeg/core-mt/worker?url'
import pdfWorkerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'

type InputFile = { name: string; buffer: ArrayBuffer }
type Request =
  | { type: 'inspect'; files: InputFile[] }
  | { type: 'convert'; files: InputFile[]; target: string; quality: number; bitrate?: string; sampleRate?: string; resolution?: string; sizeTarget?: string; resizePreset?: string }
  | { type: 'phase2'; engine: 'ffmpeg.wasm' | 'pdf-lib' }
type OutputFile = { name: string; buffer: ArrayBuffer; mime: string }
type WorkerResponse =
  | { type: 'progress'; percent: number; stage: string }
  | { type: 'inspected'; files: Array<{ name: string; size: number; kind: FileKind; signature: string; extension: string }> }
  | { type: 'done'; outputs: OutputFile[]; inputBytes: number; outputBytes: number; elapsedMs: number }
  | { type: 'error'; message: string; stage?: string }

const scope = self as DedicatedWorkerGlobalScope
const send = (message: WorkerResponse, transfer: Transferable[] = []) => scope.postMessage(message, transfer)
function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  for (let offset = 0; offset < bytes.length; offset += 0x8000) binary += String.fromCharCode(...bytes.subarray(offset, Math.min(offset + 0x8000, bytes.length)))
  return btoa(binary)
}

let ffmpegInstance: import('@ffmpeg/ffmpeg').FFmpeg | null = null
async function transcodeMedia(files: InputFile[], target: string, request: Extract<Request, { type: 'convert' }>): Promise<OutputFile[]> {
  send({ type: 'progress', percent: 2, stage: 'LOADING LOCAL FFMPEG WASM...' })
  const [{ FFmpeg }, { fetchFile, toBlobURL }] = await Promise.all([import('@ffmpeg/ffmpeg'), import('@ffmpeg/util')])
  if (!ffmpegInstance) {
    ffmpegInstance = new FFmpeg()
    ffmpegInstance.on('progress', ({ progress }) => send({ type: 'progress', percent: Math.max(3, Math.min(98, Math.round(progress * 100))), stage: 'FFMPEG // TRANSCODING' }))
    await ffmpegInstance.load({ coreURL: await toBlobURL(new URL(ffmpegCoreURL, self.location.href).href, 'text/javascript'), wasmURL: await toBlobURL(new URL(ffmpegWasmURL, self.location.href).href, 'application/wasm'), workerURL: await toBlobURL(new URL(ffmpegWorkerURL, self.location.href).href, 'text/javascript') })
  }
  const outputs: OutputFile[] = []
  for (let index = 0; index < files.length; index++) {
    const file = files[index]
    send({ type: 'progress', percent: Math.round((index / files.length) * 90) + 4, stage: `MORPHING // ${index + 1} // ${files.length}` })
    const inputName = `input-${index}.${file.name.split('.').pop()?.toLowerCase() || 'bin'}`
    const outputName = `output-${index}.${target}`
    await ffmpegInstance.writeFile(inputName, await fetchFile(new Blob([file.buffer])))
    try {
    const args = ['-y', '-i', inputName]
    if (['mp3','wav','flac','ogg','aac','m4a','opus'].includes(target)) {
      args.push('-vn', '-ar', request.sampleRate ?? '48000')
      const audioCodec: Record<string, string> = { mp3: 'libmp3lame', wav: 'pcm_s16le', flac: 'flac', ogg: 'libvorbis', aac: 'aac', m4a: 'aac', opus: 'libopus' }
      args.push('-c:a', audioCodec[target])
      if (target === 'flac') args.push('-compression_level', '8')
      else if (target !== 'wav') args.push('-b:a', request.bitrate === 'lossless' ? '320k' : request.bitrate ?? '192k')
    } else {
      if (request.resolution && request.resolution !== 'original') args.push('-vf', `scale=-2:${request.resolution}:flags=lanczos`)
      if (request.sizeTarget === 'tiny') args.push('-b:v', '650k', '-maxrate', '800k', '-bufsize', '1300k', '-fs', '8000000')
      else if (request.sizeTarget === 'balanced') args.push('-crf', '25')
      else if (request.sizeTarget === 'high') args.push('-crf', '18')
      if (target === 'gif') {
        args.push('-filter_complex', '[0:v]fps=12,scale=640:-1:flags=lanczos,split[s0][s1];[s0]palettegen=stats_mode=diff[p];[s1][p]paletteuse=dither=bayer', '-loop', '0', '-an')
      } else {
        const videoCodecs: Record<string, string[]> = {
          mp4: ['-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac'],
          mkv: ['-c:v', 'libx264', '-c:a', 'aac'],
          mov: ['-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac'],
          webm: ['-c:v', 'libvpx-vp9', '-c:a', 'libopus'],
          avi: ['-c:v', 'mpeg4', '-c:a', 'libmp3lame'],
        }
        args.push(...(videoCodecs[target] ?? []))
      }
    }
    args.push(outputName)
    const exitCode = await ffmpegInstance.exec(args)
    if (exitCode !== 0) throw new Error(`FFmpeg exited with code ${exitCode} for ${file.name} → ${target.toUpperCase()}.`)
    const data = await ffmpegInstance.readFile(outputName)
    if (typeof data === 'string') throw new Error('FFmpeg returned an invalid output buffer.')
    const buffer = Uint8Array.from(data).buffer
    outputs.push({ name: `${file.name.replace(/\.[^.]+$/, '')}.${target}`, buffer, mime: target === 'gif' ? 'image/gif' : ['mp3','wav','flac','ogg','aac','m4a','opus'].includes(target) ? `audio/${target}` : `video/${target}` })
    const delta = file.buffer.byteLength ? Math.round((1 - buffer.byteLength / file.buffer.byteLength) * 100) : 0
    send({ type: 'progress', percent: Math.round(((index + 1) / files.length) * 94) + 4, stage: `DONE // ${index + 1} // ${files.length} // ${delta}` })
    } finally {
      await ffmpegInstance.deleteFile(inputName).catch(() => undefined)
      await ffmpegInstance.deleteFile(outputName).catch(() => undefined)
    }
  }
  return outputs
}

function csvEscape(value: unknown): string {
  const text = value == null ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value)
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

function jsonToCsv(text: string): string {
  const parsed: unknown = JSON.parse(text)
  const rows: Array<Record<string, unknown>> = Array.isArray(parsed)
    ? parsed.map(value => value !== null && typeof value === 'object' ? value as Record<string, unknown> : { value })
    : [parsed !== null && typeof parsed === 'object' ? parsed as Record<string, unknown> : { value: parsed }]
  if (!rows.length) return 'value\r\n'
  const headers = [...new Set(rows.flatMap(row => Object.keys(row)))]
  if (!headers.length) return 'value\r\n'
  return [headers.map(csvEscape).join(','), ...rows.map(row => headers.map(key => csvEscape(row[key])).join(','))].join('\r\n')
}

function csvToJson(text: string): string {
  const source = text.replace(/^\uFEFF/, '')
  const rows: string[][] = [[]]
  let cell = ''; let quoted = false
  for (let i = 0; i < source.length; i++) {
    const char = source[i]
    if (char === '"' && quoted && source[i + 1] === '"') { cell += '"'; i++ }
    else if (char === '"') quoted = !quoted
    else if (char === ',' && !quoted) { rows[rows.length - 1].push(cell); cell = '' }
    else if ((char === '\n' || char === '\r') && !quoted) {
      rows[rows.length - 1].push(cell); cell = ''
      if (char === '\r' && source[i + 1] === '\n') i++
      if (i < source.length - 1) rows.push([])
    } else cell += char
  }
  rows[rows.length - 1].push(cell)
  const meaningful = rows.filter(row => row.some(value => value.length > 0))
  if (meaningful.length === 0) return '[]'
  if (meaningful.length === 1) return '[]'
  const [headers, ...data] = meaningful
  return JSON.stringify(data.map(row => Object.fromEntries(headers.map((key, i) => [key, row[i] ?? '']))), null, 2)
}

function markupToPlainText(value: string): string {
  const entities: Record<string, string> = { '&nbsp;': ' ', '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" }
  return value
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<\/(p|div|h[1-6]|li|tr|section|article)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;|&amp;|&lt;|&gt;|&quot;|&#39;/gi, entity => entities[entity.toLowerCase()] ?? entity)
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([\da-f]+);/gi, (_, code: string) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function htmlToMarkdown(value: string): string {
  return markupToPlainText(value
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<pre\b[^>]*><code\b[^>]*>([\s\S]*?)<\/code><\/pre>/gi, (_, code: string) => `\n\n\`\`\`\n${code}\n\`\`\`\n\n`)
    .replace(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi, (_, level: string, content: string) => `\n\n${'#'.repeat(Number(level))} ${content}\n\n`)
    .replace(/<(strong|b)\b[^>]*>([\s\S]*?)<\/\1>/gi, '**$2**')
    .replace(/<(em|i)\b[^>]*>([\s\S]*?)<\/\1>/gi, '*$2*')
    .replace(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, '[$2]($1)')
    .replace(/<li\b[^>]*>([\s\S]*?)<\/li>/gi, '- $1\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|section|article|ul|ol|blockquote)>/gi, '\n\n')
    .replace(/<(p|div|section|article|ul|ol|blockquote)\b[^>]*>/gi, '\n\n'))
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function extractDocxXmlText(buffer: ArrayBuffer): string {
  const archive = unzipSync(new Uint8Array(buffer))
  const documentXml = archive['word/document.xml']
  if (!documentXml) throw new Error('DOCX archive is missing word/document.xml.')
  const xml = new TextDecoder().decode(documentXml)
  const decodeXml = (value: string) => value
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([\da-f]+);/gi, (_, code: string) => String.fromCodePoint(parseInt(code, 16)))
  const paragraphs = xml.match(/<w:p(?:\s[^>]*)?>[\s\S]*?<\/w:p>/g) ?? []
  const text = paragraphs.map(paragraph => decodeXml(paragraph
    .replace(/<w:tab\b[^>]*\/>/g, '\t')
    .replace(/<w:br\b[^>]*\/>/g, '\n')
    .replace(/<w:(?:t|instrText)\b[^>]*>/g, '')
    .replace(/<\/w:(?:t|instrText)>/g, '')
    .replace(/<[^>]+>/g, '')))
  const result = text.join('\n').replace(/[ \t]+\n/g, '\n').trim()
  if (!result) throw new Error('DOCX document.xml contains no readable text.')
  return result
}

async function renderTextPdf(text: string): Promise<ArrayBuffer> {
  const { PDFDocument, StandardFonts } = await import('pdf-lib')
  const normalized = text
    .replace(/\r\n?/g, '\n')
    .replace(/\u00a0/g, ' ')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[“”„‟]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[–—−]/g, '-')
    .replace(/…/g, '...')
    .replace(/[•·▪◦‣]/g, '*')
    .replace(/[ ]/g, ' ')
    .replace(/[^\x09\x0a\x20-\x7e]/g, '?')
  if (!normalized.trim()) throw new Error('The source document contains no readable text to place in the PDF.')

  const pdf = await PDFDocument.create()
  const font = await pdf.embedFont(StandardFonts.Helvetica)
  const pageWidth = 612
  const pageHeight = 792
  const margin = 48
  const fontSize = 10
  const lineHeight = 14
  const maxWidth = pageWidth - margin * 2
  let page = pdf.addPage([pageWidth, pageHeight])
  let y = pageHeight - margin
  const nextLine = () => {
    y -= lineHeight
    if (y < margin) {
      page = pdf.addPage([pageWidth, pageHeight])
      y = pageHeight - margin
    }
  }
  const drawLine = (line: string) => {
    page.drawText(line, { x: margin, y, size: fontSize, font })
    nextLine()
  }

  for (const paragraph of normalized.split('\n')) {
    if (!paragraph.trim()) { nextLine(); continue }
    let line = ''
    for (const word of paragraph.trim().split(/\s+/)) {
      const candidate = line ? `${line} ${word}` : word
      if (font.widthOfTextAtSize(candidate, fontSize) <= maxWidth) {
        line = candidate
        continue
      }
      if (line) drawLine(line)
      line = ''
      let remainder = word
      while (remainder && font.widthOfTextAtSize(remainder, fontSize) > maxWidth) {
        let splitAt = 1
        while (splitAt < remainder.length && font.widthOfTextAtSize(remainder.slice(0, splitAt + 1), fontSize) <= maxWidth) splitAt++
        drawLine(remainder.slice(0, splitAt))
        remainder = remainder.slice(splitAt)
      }
      line = remainder
    }
    if (line) drawLine(line)
    nextLine()
  }
  const bytes = await pdf.save()
  if (!bytes.byteLength) throw new Error('PDF renderer returned an empty document.')
  return Uint8Array.from(bytes).buffer as ArrayBuffer
}

async function convertImage(file: InputFile, target: string, quality: number, resizePreset = 'original'): Promise<OutputFile> {
  if (target === 'heic') throw new Error('HEIC encoding is not available in the local browser encoder; choose PNG, JPG, WEBP, AVIF, SVG, or ICO.')
  if (typeof OffscreenCanvas === 'undefined' || typeof createImageBitmap === 'undefined') throw new Error('This browser does not support OffscreenCanvas image conversion.')
  const bitmap = await createImageBitmap(new Blob([file.buffer]))
  try {
    if (target === 'ico') {
      const sizes = [16, 32, 48, 64, 128, 256]
      const frames: Uint8Array[] = []
      for (const size of sizes) {
        const canvas = new OffscreenCanvas(size, size)
        const context = canvas.getContext('2d')
        if (!context) throw new Error(`Could not create ${size}px ICO canvas.`)
        context.clearRect(0, 0, size, size)
        const scale = Math.min(size / bitmap.width, size / bitmap.height)
        const width = bitmap.width * scale
        const height = bitmap.height * scale
        context.drawImage(bitmap, (size - width) / 2, (size - height) / 2, width, height)
        const png = new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer())
        frames.push(png)
      }
      const headerSize = 6 + frames.length * 16
      const ico = new Uint8Array(headerSize + frames.reduce((sum, frame) => sum + frame.length, 0))
      const view = new DataView(ico.buffer)
      view.setUint16(2, 1, true)
      view.setUint16(4, frames.length, true)
      let offset = headerSize
      frames.forEach((frame, index) => {
        const size = sizes[index]
        const entry = 6 + index * 16
        ico[entry] = size === 256 ? 0 : size
        ico[entry + 1] = size === 256 ? 0 : size
        view.setUint16(entry + 4, 1, true)
        view.setUint16(entry + 6, 32, true)
        view.setUint32(entry + 8, frame.length, true)
        view.setUint32(entry + 12, offset, true)
        ico.set(frame, offset)
        offset += frame.length
      })
      return { name: `${file.name.replace(/\.[^.]+$/, '')}.ico`, buffer: ico.buffer, mime: 'image/x-icon' }
    }
    const limit = resizePreset === 'original' ? Math.max(bitmap.width, bitmap.height) : Number(resizePreset)
    const scale = Number.isFinite(limit) && limit > 0 ? Math.min(1, limit / Math.max(bitmap.width, bitmap.height)) : 1
    const width = Math.max(1, Math.round(bitmap.width * scale)); const height = Math.max(1, Math.round(bitmap.height * scale))
    const canvas = new OffscreenCanvas(width, height)
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Could not create an OffscreenCanvas 2D context.')
    context.drawImage(bitmap, 0, 0, width, height)
    const mime = target === 'jpg' || target === 'jpeg' ? 'image/jpeg' : `image/${target}`
    const blob = await canvas.convertToBlob({ type: mime, quality: quality / 100 })
    if (target !== 'ico' && blob.type !== mime) throw new Error(`This browser cannot encode ${target.toUpperCase()} images. Choose a format supported by its local image encoder.`)
    let buffer = await blob.arrayBuffer()
    const base = file.name.replace(/\.[^.]+$/, '')
    return { name: `${base}.${target === 'jpeg' ? 'jpg' : target}`, buffer, mime: target === 'ico' ? 'image/x-icon' : mime }
  } finally { bitmap.close() }
}

async function convertDocument(file: InputFile, target: string): Promise<OutputFile> {
  send({ type: 'progress', percent: 12, stage: `LAZY-LOADING ${target.toUpperCase()} ENGINE` })
  const detected = detectFileKind(file.buffer, file.name)
  const ext = detected.kind === 'pdf' ? 'pdf' : file.name.split('.').pop()?.toLowerCase() ?? ''
  const base = file.name.replace(/\.[^.]+$/, '')
  const source = new TextDecoder().decode(file.buffer)
  if (ext === 'csv' && target === 'json') {
    const XLSX = await import('xlsx')
    const workbook = XLSX.read(source, { type: 'string' })
    const rows = XLSX.utils.sheet_to_json(workbook.Sheets[workbook.SheetNames[0]], { defval: '' })
    return { name: `${base}.json`, buffer: strToU8(JSON.stringify(rows, null, 2)).buffer as ArrayBuffer, mime: 'application/json' }
  }
  if (ext === 'json' && target === 'csv') {
    const csv = jsonToCsv(source)
    return { name: `${base}.csv`, buffer: strToU8(csv).buffer as ArrayBuffer, mime: 'text/csv' }
  }
  const asText = async (): Promise<string> => {
    if (ext === 'pdf') {
      const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
      pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl
      const document = await pdfjs.getDocument({ data: new Uint8Array(file.buffer), useWorkerFetch: false, disableFontFace: true }).promise
      const pages: string[] = []
      for (let pageNo = 1; pageNo <= document.numPages; pageNo++) {
        const page = await document.getPage(pageNo)
        const content = await page.getTextContent()
        const pageText = content.items.map(item => {
          if (!('str' in item)) return ''
          const value = item.str.trim()
          return value ? `${value}${'hasEOL' in item && item.hasEOL ? '\n' : ' '}` : ''
        }).join('').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
        pages.push(pageText)
        page.cleanup()
      }
      await document.cleanup()
      return pages.map((text, index) => `--- PAGE ${index + 1} ---\n${text}`).join('\n\n')
    }
    if (ext === 'xlsx' || ext === 'xls') {
      const XLSX = await import('xlsx')
      const workbook = XLSX.read(file.buffer, { type: 'array' })
      return workbook.SheetNames.map(name => `${name}\n${XLSX.utils.sheet_to_csv(workbook.Sheets[name])}`).join('\n\n')
    }
    if (ext === 'docx') return extractDocxXmlText(file.buffer)
    if (ext === 'md') {
      const { marked } = await import('marked')
      return markupToPlainText(String(await marked.parse(source)))
    }
    if (ext === 'html') return markupToPlainText(source)
    return source
  }
  if (ext === 'xlsx' || ext === 'xls') {
    const XLSX = await import('xlsx')
    const workbook = XLSX.read(file.buffer, { type: 'array' })
    const sheet = workbook.Sheets[workbook.SheetNames[0]]
    if (target === 'csv') return { name: `${base}.csv`, buffer: strToU8(XLSX.utils.sheet_to_csv(sheet)).buffer as ArrayBuffer, mime: 'text/csv' }
    if (target === 'json') return { name: `${base}.json`, buffer: strToU8(JSON.stringify(XLSX.utils.sheet_to_json(sheet, { defval: '' }), null, 2)).buffer as ArrayBuffer, mime: 'application/json' }
  }
  if (ext === 'xml' && target === 'json') {
    const { XMLParser } = await import('fast-xml-parser')
    const parsed = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_' }).parse(source)
    return { name: `${base}.json`, buffer: strToU8(JSON.stringify(parsed, null, 2)).buffer as ArrayBuffer, mime: 'application/json' }
  }
  if (ext === 'json' && target === 'xml') {
    const { XMLBuilder } = await import('fast-xml-parser')
    const parsed: unknown = JSON.parse(source)
    const xml = new XMLBuilder({ format: true, ignoreAttributes: false, suppressEmptyNode: true }).build({ root: parsed })
    return { name: `${base}.xml`, buffer: strToU8(xml).buffer as ArrayBuffer, mime: 'application/xml' }
  }
  if (target === 'json') {
    const text = await asText()
    if (ext === 'pdf') {
      const pages = Array.from(text.matchAll(/^--- PAGE (\d+) ---\n([\s\S]*?)(?=\n\n--- PAGE \d+ ---|$)/gm), match => ({ page: Number(match[1]), text: match[2].trim() }))
      return { name: `${base}.json`, buffer: strToU8(JSON.stringify({ pages }, null, 2)).buffer as ArrayBuffer, mime: 'application/json' }
    }
    return { name: `${base}.json`, buffer: strToU8(JSON.stringify({ content: text }, null, 2)).buffer as ArrayBuffer, mime: 'application/json' }
  }
  if (target === 'xml') {
    const { XMLBuilder } = await import('fast-xml-parser')
    const xml = new XMLBuilder({ format: true }).build({ document: { content: await asText() } })
    return { name: `${base}.xml`, buffer: strToU8(xml).buffer as ArrayBuffer, mime: 'application/xml' }
  }
  if (target === 'csv') {
    const text = (await asText()).replace(/"/g, '""')
    return { name: `${base}.csv`, buffer: strToU8(`content\r\n"${text}"`).buffer as ArrayBuffer, mime: 'text/csv' }
  }
  if ((ext === 'csv' || ext === 'json') && target === 'xlsx') {
    const XLSX = await import('xlsx')
    const workbookInput = ext === 'csv' ? XLSX.read(source, { type: 'string' }) : null
    const rows = ext === 'csv'
      ? XLSX.utils.sheet_to_json(workbookInput!.Sheets[workbookInput!.SheetNames[0]], { defval: '' })
      : (() => { const parsed: unknown = JSON.parse(source); return Array.isArray(parsed) ? parsed : [parsed !== null && typeof parsed === 'object' ? parsed : { value: parsed }] })()
    const workbook = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(rows), 'Sheet1')
    const data = XLSX.write(workbook, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer
    return { name: `${base}.xlsx`, buffer: data, mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }
  }
  if (target === 'xlsx') {
    const XLSX = await import('xlsx')
    const text = await asText()
    const workbook = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([['CONTENT'], [text]]), 'Content')
    return { name: `${base}.xlsx`, buffer: XLSX.write(workbook, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer, mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }
  }
  if (target === 'pdf') {
    const extracted = await asText()
    const text = ext === 'html' || ext === 'md' ? markupToPlainText(extracted) : extracted
    return { name: `${base}.pdf`, buffer: await renderTextPdf(text), mime: 'application/pdf' }
  }
  if (target === 'docx') {
    const { Document, Packer, Paragraph } = await import('docx')
      const text = await asText()
    const doc = new Document({ sections: [{ children: text.split(/\r?\n/).map(line => new Paragraph({ text: line })) }] })
    const blob = await Packer.toBlob(doc)
    return { name: `${base}.docx`, buffer: await blob.arrayBuffer(), mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }
  }
  if (target === 'html' && ext === 'md') {
    const { marked } = await import('marked'); const html = String(await marked.parse(source))
    return { name: `${base}.html`, buffer: strToU8(html).buffer as ArrayBuffer, mime: 'text/html' }
  }
  if (target === 'html' && ext === 'docx') {
    const html = `<article>${(await asText()).split(/\r?\n/).map(line => `<p>${line.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</p>`).join('\n')}</article>`
    return { name: `${base}.html`, buffer: strToU8(html).buffer as ArrayBuffer, mime: 'text/html' }
  }
  if (target === 'html' && ext === 'html') return { name: `${base}.html`, buffer: file.buffer, mime: 'text/html' }
  if (target === 'md' && ext === 'html') {
    const md = htmlToMarkdown(source)
    return { name: `${base}.md`, buffer: strToU8(md).buffer as ArrayBuffer, mime: 'text/markdown' }
  }
  if (['txt','md','html'].includes(target)) {
    const text = await asText()
    const escaped = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    const output = target === 'txt' ? text.replace(/<[^>]*>/g, ' ').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
      : target === 'md' && ext === 'pdf' ? text.replace(/^--- PAGE (\d+) ---$/gm, '## Page $1')
      : target === 'html' && ext === 'pdf' ? `<article>${text.split(/\n\n(?=--- PAGE \d+ ---)/).map(section => { const match = section.match(/^--- PAGE (\d+) ---\n([\s\S]*)$/); return match ? `<section><h2>Page ${match[1]}</h2><pre>${match[2].replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</pre></section>` : '' }).join('\n')}</article>`
      : target === 'html' && ext !== 'md' ? `<pre>${escaped}</pre>` : text
    return { name: `${base}.${target}`, buffer: strToU8(output).buffer as ArrayBuffer, mime: target === 'html' ? 'text/html' : target === 'md' ? 'text/markdown' : 'text/plain' }
  }
  throw new Error(`This ${ext.toUpperCase()} → ${target.toUpperCase()} route is not available in this local engine yet.`)
}

async function handle(request: Request) {
  if (request.type === 'phase2') {
    send({ type: 'progress', percent: 0, stage: `${request.engine.toUpperCase()} // PHASE 2 RESERVED` })
    send({ type: 'error', message: `${request.engine} integration is reserved for Phase 2. No engine was downloaded.` })
    return
  }
  if (request.type === 'inspect') {
    const files = request.files.map(file => {
      const detected = detectFileKind(file.buffer, file.name)
      return { name: file.name, size: file.buffer.byteLength, ...detected }
    })
    send({ type: 'inspected', files }); return
  }
  const started = performance.now()
  const inputBytes = request.files.reduce((sum, file) => sum + file.buffer.byteLength, 0)
  const outputs: OutputFile[] = []
  send({ type: 'progress', percent: 4, stage: 'ANALYZING INPUT' })
  if (['mp3','wav','flac','ogg','aac','m4a','opus','mp4','mkv','mov','webm','avi','gif'].includes(request.target)) {
    outputs.push(...await transcodeMedia(request.files, request.target, request))
  } else if (request.target === 'pdf' && request.files.length > 0 && request.files.every(file => ['png', 'jpeg', 'webp'].includes(detectFileKind(file.buffer, file.name).kind))) {
    const { PDFDocument } = await import('pdf-lib')
    const pdf = await PDFDocument.create()
    for (const file of request.files) {
      const index = request.files.indexOf(file)
      send({ type: 'progress', percent: Math.round((index / request.files.length) * 90) + 4, stage: `MORPHING // ${index + 1} // ${request.files.length}` })
      const kind = detectFileKind(file.buffer, file.name).kind
      const normalized = kind === 'webp' ? await convertImage(file, 'png', 100) : null
      const image = kind === 'png' || kind === 'webp' ? await pdf.embedPng(normalized?.buffer ?? file.buffer) : await pdf.embedJpg(file.buffer)
      const page = pdf.addPage([image.width, image.height]); page.drawImage(image, { x: 0, y: 0, width: image.width, height: image.height })
      send({ type: 'progress', percent: Math.round(((index + 1) / request.files.length) * 94) + 4, stage: `DONE // ${index + 1} // ${request.files.length} // 0` })
    }
    const data = await pdf.save()
    outputs.push({ name: 'morphdeck-images.pdf', buffer: Uint8Array.from(data).buffer, mime: 'application/pdf' })
  } else if (request.target === 'zip') {
    const entries: Record<string, Uint8Array> = {}
    for (const file of request.files) entries[file.name] = new Uint8Array(file.buffer)
    const zipped = zipSync(entries, { level: 6 })
    outputs.push({ name: request.files.length === 1 ? `${request.files[0].name.replace(/\.[^.]+$/, '')}.zip` : 'morphdeck_all.zip', buffer: zipped.buffer.slice(zipped.byteOffset, zipped.byteOffset + zipped.byteLength), mime: 'application/zip' })
  } else if (request.target === 'extract') {
    for (const file of request.files) {
      const index = request.files.indexOf(file)
      send({ type: 'progress', percent: Math.round((index / request.files.length) * 90) + 4, stage: `MORPHING // ${index + 1} // ${request.files.length}` })
      const entries = unzipSync(new Uint8Array(file.buffer))
      for (const [name, data] of Object.entries(entries)) {
        if (name.endsWith('/')) continue
        outputs.push({ name, buffer: data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength), mime: 'application/octet-stream' })
      }
      send({ type: 'progress', percent: Math.round(((index + 1) / request.files.length) * 94) + 4, stage: `DONE // ${index + 1} // ${request.files.length} // 0` })
    }
  } else {
    for (let index = 0; index < request.files.length; index++) {
      const file = request.files[index]
      send({ type: 'progress', percent: Math.round((index / request.files.length) * 90) + 4, stage: `MORPHING // ${index + 1} // ${request.files.length}` })
      const detected = detectFileKind(file.buffer, file.name)
      let output: OutputFile
      try {
      const sourceExtension = file.name.split('.').pop()?.toLowerCase() ?? ''
      const documentMime: Record<string, string> = {
        docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        xls: 'application/vnd.ms-excel', pdf: 'application/pdf', txt: 'text/plain', md: 'text/markdown',
        html: 'text/html', csv: 'text/csv', json: 'application/json', xml: 'application/xml',
      }
      const sameDocumentFormat = sourceExtension === request.target && !!documentMime[sourceExtension] && (
        sourceExtension === 'pdf' ? detected.kind === 'pdf'
          : sourceExtension === 'docx' ? detected.kind === 'docx'
            : ['xlsx', 'xls'].includes(sourceExtension) ? ['xlsx', 'office'].includes(detected.kind)
            : sourceExtension === 'json' ? detected.kind === 'json'
              : sourceExtension === 'csv' ? detected.kind === 'csv'
                : detected.kind === 'text'
      )
      if (sameDocumentFormat) {
        output = { name: file.name, buffer: file.buffer, mime: documentMime[sourceExtension] }
      }
      else if (['png', 'jpeg', 'webp', 'heic', 'avif', 'ico'].includes(detected.kind) || ['svg', 'ico'].includes(sourceExtension)) {
        if (sourceExtension === 'svg' && request.target === 'svg') output = { name: file.name, buffer: file.buffer, mime: 'image/svg+xml' }
        else if (request.target === 'svg') {
          const png = await convertImage(file, 'png', request.quality, request.resizePreset)
          const encoded = bytesToBase64(new Uint8Array(png.buffer))
          const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="100%" viewBox="0 0 100 100"><image href="data:image/png;base64,${encoded}" width="100" height="100" preserveAspectRatio="xMidYMid meet"/></svg>`
          output = { name: `${file.name.replace(/\.[^.]+$/, '')}.svg`, buffer: strToU8(svg).buffer as ArrayBuffer, mime: 'image/svg+xml' }
        }
        else if (['png','jpg','jpeg','webp','avif','ico'].includes(request.target)) output = await convertImage(file, request.target, request.quality, request.resizePreset)
        else throw new Error(`Image route SVG/RASTER → ${request.target.toUpperCase()} is not supported.`)
      }
      else if (['docx','xlsx','xls','html','md','txt','pdf','xml'].includes(sourceExtension) || ['pdf','office','docx','xlsx','text','json','csv'].includes(detected.kind) || ['xlsx','docx','html','md','txt','pdf','xml'].includes(request.target)) output = await convertDocument(file, request.target)
      else if (detected.kind === 'json' && request.target === 'csv') output = { name: `${file.name.replace(/\.[^.]+$/, '')}.csv`, buffer: strToU8(jsonToCsv(new TextDecoder().decode(file.buffer))).buffer as ArrayBuffer, mime: 'text/csv' }
      else if (detected.kind === 'csv' && request.target === 'json') output = { name: `${file.name.replace(/\.[^.]+$/, '')}.json`, buffer: strToU8(csvToJson(new TextDecoder().decode(file.buffer))).buffer, mime: 'application/json' }
      else throw new Error(`No Phase 1 converter for ${file.name} → ${request.target.toUpperCase()}.`)
      if (!output.buffer.byteLength) throw new Error(`${file.name} → ${request.target.toUpperCase()} produced an empty output.`)
      outputs.push(output)
      const delta = file.buffer.byteLength ? Math.round((1 - output.buffer.byteLength / file.buffer.byteLength) * 100) : 0
      send({ type: 'progress', percent: Math.round(((index + 1) / request.files.length) * 94) + 4, stage: `DONE // ${index + 1} // ${request.files.length} // ${delta}` })
      } catch (error) {
        send({ type: 'progress', percent: Math.round(((index + 1) / request.files.length) * 94) + 4, stage: `FAILED // ${index + 1} // ${request.files.length}` })
        const detail = error instanceof Error ? error.message : String(error)
        throw new Error(`${file.name} → ${request.target.toUpperCase()} failed: ${detail}`)
      }
    }
  }
  if (request.files.length > 1 && request.target !== 'zip' && request.target !== 'pdf' && outputs.length > 0) {
    const entries: Record<string, Uint8Array> = {}
    outputs.forEach(file => {
      const dot = file.name.lastIndexOf('.')
      const stem = dot > 0 ? file.name.slice(0, dot) : file.name
      const extension = dot > 0 ? file.name.slice(dot) : ''
      let name = file.name
      let suffix = 2
      while (entries[name]) name = `${stem} (${suffix++})${extension}`
      entries[name] = new Uint8Array(file.buffer)
    })
    const zipped = zipSync(entries, { level: 6 })
    outputs.push({ name: 'morphdeck_all.zip', buffer: zipped.buffer.slice(zipped.byteOffset, zipped.byteOffset + zipped.byteLength), mime: 'application/zip' })
  }
  const outputBytes = outputs.reduce((sum, file) => sum + file.buffer.byteLength, 0)
  send({ type: 'progress', percent: 100, stage: 'COMPLETE' })
  send({ type: 'done', outputs, inputBytes, outputBytes, elapsedMs: performance.now() - started }, outputs.map(file => file.buffer))
}

scope.onmessage = (event: MessageEvent<Request>) => {
  void handle(event.data).catch(error => send({ type: 'error', stage: 'CONVERSION WORKER', message: error instanceof Error ? error.message : String(error) }))
}

export type { Request as ConvertWorkerRequest, WorkerResponse as ConvertWorkerResponse }
