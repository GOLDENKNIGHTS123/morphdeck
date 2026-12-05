export type FileKind = 'png' | 'jpeg' | 'webp' | 'json' | 'csv' | 'zip' | 'pdf' | 'mp4' | 'mp3' | 'audio' | 'video' | 'gif' | 'svg' | 'heic' | 'avif' | 'office' | 'docx' | 'xlsx' | 'pptx' | 'epub' | 'text' | 'unknown'

const signatures: Array<{ kind: FileKind; test: (b: Uint8Array) => boolean }> = [
  { kind: 'png', test: b => b.length >= 8 && [137, 80, 78, 71, 13, 10, 26, 10].every((v, i) => b[i] === v) },
  { kind: 'jpeg', test: b => b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { kind: 'webp', test: b => b.length >= 12 && String.fromCharCode(...b.slice(0, 4)) === 'RIFF' && String.fromCharCode(...b.slice(8, 12)) === 'WEBP' },
  { kind: 'zip', test: b => b.length >= 4 && b[0] === 0x50 && b[1] === 0x4b && [3, 5, 7].includes(b[2]) && [4, 6, 8].includes(b[3]) },
  { kind: 'pdf', test: b => String.fromCharCode(...b.slice(0, 5)) === '%PDF-' },
  { kind: 'mp3', test: b => b.length >= 3 && (String.fromCharCode(...b.slice(0, 3)) === 'ID3' || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0)) },
  { kind: 'heic', test: b => b.length >= 12 && String.fromCharCode(...b.slice(4, 8)) === 'ftyp' && /^(heic|heix|hevc|hevx|mif1|msf1)$/.test(String.fromCharCode(...b.slice(8, 12))) },
  { kind: 'avif', test: b => b.length >= 12 && String.fromCharCode(...b.slice(4, 8)) === 'ftyp' && /^(avif|avis)$/.test(String.fromCharCode(...b.slice(8, 12))) },
  { kind: 'mp4', test: b => b.length >= 12 && String.fromCharCode(...b.slice(4, 8)) === 'ftyp' },
  { kind: 'gif', test: b => b.length >= 6 && ['GIF87a','GIF89a'].includes(String.fromCharCode(...b.slice(0, 6))) },
  { kind: 'audio', test: b => b.length >= 12 && String.fromCharCode(...b.slice(0, 4)) === 'RIFF' && String.fromCharCode(...b.slice(8, 12)) === 'WAVE' },
  { kind: 'audio', test: b => b.length >= 4 && String.fromCharCode(...b.slice(0, 4)) === 'fLaC' },
  { kind: 'audio', test: b => b.length >= 4 && String.fromCharCode(...b.slice(0, 4)) === 'OggS' },
  { kind: 'video', test: b => b.length >= 4 && b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3 },
]

export function detectFileKind(buffer: ArrayBuffer, fileName: string): { kind: FileKind; signature: string; extension: string } {
  const bytes = new Uint8Array(buffer, 0, Math.min(buffer.byteLength, 32))
  const found = signatures.find(item => item.test(bytes))
  const extension = fileName.includes('.') ? fileName.split('.').pop()!.toLowerCase() : ''
  if (found) {
    if (found.kind === 'zip') {
      const openXmlKind: Partial<Record<string, FileKind>> = { docx: 'docx', xlsx: 'xlsx', xlsm: 'xlsx', pptx: 'pptx', epub: 'epub' }
      return { kind: openXmlKind[extension] ?? 'zip', signature: `MAGIC:ZIP/${(openXmlKind[extension] ?? 'zip').toUpperCase()}`, extension }
    }
    return { kind: found.kind, signature: `MAGIC:${found.kind.toUpperCase()}`, extension }
  }
  if (extension === 'json') return { kind: 'json', signature: 'TEXT/JSON (extension)', extension }
  if (['csv', 'tsv'].includes(extension)) return { kind: 'csv', signature: 'TEXT/CSV (extension)', extension }
  if (['mp3','wav','flac','ogg','aac','m4a','opus'].includes(extension)) return { kind: 'audio', signature: `FORMAT:${extension.toUpperCase()}`, extension }
  if (['mp4','mkv','mov','webm','avi'].includes(extension)) return { kind: 'video', signature: `FORMAT:${extension.toUpperCase()}`, extension }
  if (extension === 'gif') return { kind: 'gif', signature: 'FORMAT:GIF', extension }
  if (['png','jpg','jpeg','webp','avif','heic','heif','svg','ico'].includes(extension)) return { kind: extension === 'jpg' ? 'jpeg' : extension as FileKind, signature: `FORMAT:${extension.toUpperCase()}`, extension }
  if (['docx','xlsx','xls','pptx','epub','pdf','txt','md','html','xml'].includes(extension)) return { kind: extension === 'pdf' ? 'pdf' : extension === 'docx' || extension === 'xlsx' || extension === 'pptx' || extension === 'epub' ? extension as FileKind : extension === 'xls' ? 'office' : 'text', signature: `FORMAT:${extension.toUpperCase()}`, extension }
  return { kind: 'unknown', signature: extension ? `UNKNOWN (.${extension})` : 'UNKNOWN / NO EXTENSION', extension }
}
