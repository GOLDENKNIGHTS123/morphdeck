import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Activity, Check, Cpu, Download, FilePlus2, Gauge, HardDrive, Monitor, Pause, Play, RefreshCw, ShieldCheck, Volume2, VolumeX, X } from 'lucide-react'
import { HardwareButton } from './components/HardwareButton'
import { createConvertWorker, postWorkerRequest, transferFiles, type ConvertWorkerResponse } from './lib/workerClient'
import type { FileKind } from './lib/magicBytes'

type InspectedFile = { name: string; size: number; kind: FileKind; signature: string; extension: string }
type DownloadFile = { name: string; url: string; size: number; mime: string; delta?: number }
type QueueStatus = { status: string; delta?: number }

const modes = [
  { id: 'docs', label: '01 // FILES & DOCS', title: 'FILES & DOCS', formats: ['PDF', 'DOCX', 'XLSX', 'CSV', 'TXT', 'MD', 'HTML', 'JSON', 'XML'] },
  { id: 'audio', label: '02 // SOUNDS & AUDIO', title: 'SOUNDS & AUDIO', formats: ['MP3', 'WAV', 'FLAC', 'OGG', 'AAC', 'M4A', 'OPUS'] },
  { id: 'video', label: '03 // VIDEOS & MOTION', title: 'VIDEOS & MOTION', formats: ['MP4', 'MKV', 'MOV', 'WEBM', 'AVI', 'GIF'] },
  { id: 'image', label: '04 // IMAGES & RAW', title: 'IMAGES & RAW', formats: ['PNG', 'JPG', 'WEBP', 'AVIF', 'HEIC', 'SVG', 'ICO'] },
  { id: 'archive', label: '05 // ARCHIVES', title: 'ARCHIVES', formats: ['ZIP', 'EXTRACT'] },
] as const
type DeckMode = typeof modes[number]['id']
const modeForFile = (file: File): DeckMode => {
  const ext = file.name.split('.').pop()?.toLowerCase() ?? ''
  if (['mp3','wav','flac','ogg','aac','m4a','opus'].includes(ext) || file.type.startsWith('audio/')) return 'audio'
  if (['mp4','mkv','mov','webm','avi','gif'].includes(ext) || file.type.startsWith('video/')) return 'video'
  if (['png','jpg','jpeg','webp','avif','heic','heif','svg','ico'].includes(ext) || file.type.startsWith('image/')) return 'image'
  if (ext === 'zip') return 'archive'
  return 'docs'
}
const modeForDetection = (kind: FileKind, extension: string): DeckMode => {
  if (kind === 'audio' || kind === 'mp3') return 'audio'
  if (kind === 'video' || kind === 'mp4') return 'video'
  if (kind === 'gif') return 'video'
  if (['png','jpeg','webp','heic','avif','svg'].includes(kind)) return 'image'
  if (kind === 'zip') return 'archive'
  if (['mp3','wav','flac','ogg','aac','m4a','opus'].includes(extension)) return 'audio'
  if (['mp4','mkv','mov','webm','avi'].includes(extension)) return 'video'
  if (['png','jpg','jpeg','webp','avif','heic','heif','svg','ico','gif'].includes(extension)) return 'image'
  if (extension === 'zip') return 'archive'
  return 'docs'
}

const formatBytes = (bytes: number) => bytes < 1024 ? `${bytes} B` : bytes < 1024 ** 2 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / 1024 ** 2).toFixed(2)} MB`

const documentExtensions = new Set(['docx', 'pdf', 'txt', 'md', 'html', 'xlsx', 'xls', 'csv', 'json', 'xml'])
const audioTargets = new Set(['mp3', 'wav', 'flac', 'ogg', 'aac', 'm4a', 'opus'])
const videoTargets = new Set(['mp4', 'mkv', 'mov', 'webm', 'avi', 'gif'])
const imageTargets = new Set(['png', 'jpg', 'jpeg', 'webp', 'avif', 'svg', 'ico'])
const documentTargets = new Set(['pdf', 'docx', 'xlsx', 'csv', 'txt', 'md', 'html', 'json', 'xml'])
const canEncodeAvif = (() => {
  try { return typeof document !== 'undefined' && document.createElement('canvas').toDataURL('image/avif').startsWith('data:image/avif') }
  catch { return false }
})()

function supportsTarget(file: InspectedFile, target: string): boolean {
  const ext = file.extension.toLowerCase()
  const kind = String(file.kind)
  const imageKind = ['png', 'jpeg', 'webp', 'avif', 'heic', 'heif', 'svg', 'ico'].includes(kind)
  const audioKind = kind === 'audio' || kind === 'mp3'
  const videoKind = kind === 'video' || kind === 'mp4' || kind === 'gif'
  const archiveKind = kind === 'zip'
  const documentKind = ['pdf', 'office', 'docx', 'xlsx', 'text', 'json', 'csv'].includes(kind)
    && (documentExtensions.has(ext) || file.kind === 'pdf')
  if (target === 'zip') return true
  if (target === 'extract') return archiveKind
  if (target === 'heic') return false
  if (audioTargets.has(target)) return audioKind || (videoKind && kind !== 'gif')
  if (videoTargets.has(target)) return videoKind
  if (imageTargets.has(target)) return imageKind && kind !== 'heic' && kind !== 'heif'
    && (target !== 'avif' || canEncodeAvif)
  if (target === 'pdf') return documentKind || ['png', 'jpeg', 'webp'].includes(kind)
  if (documentTargets.has(target)) return documentKind
  return false
}

function useSynth(enabled: boolean) {
  const audioRef = useRef<AudioContext | null>(null)
  const tone = useCallback((frequency: number, duration: number, delay = 0, type: OscillatorType = 'square') => {
    if (!enabled) return
    const AudioContextClass = window.AudioContext
    if (!AudioContextClass) return
    const context = audioRef.current ?? (audioRef.current = new AudioContextClass())
    void context.resume()
    const oscillator = context.createOscillator()
    const gain = context.createGain()
    oscillator.type = type
    oscillator.frequency.setValueAtTime(frequency, context.currentTime + delay)
    gain.gain.setValueAtTime(0.0001, context.currentTime + delay)
    gain.gain.exponentialRampToValueAtTime(0.075, context.currentTime + delay + 0.008)
    gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + delay + duration)
    oscillator.connect(gain); gain.connect(context.destination)
    oscillator.start(context.currentTime + delay); oscillator.stop(context.currentTime + delay + duration + 0.01)
  }, [enabled])
  const click = useCallback(() => { tone(920, 0.035); tone(520, 0.045, 0.025) }, [tone])
  const hover = useCallback(() => tone(1450, 0.018), [tone])
  const complete = useCallback(() => { tone(660, 0.12, 0, 'sine'); tone(990, 0.18, 0.13, 'sine') }, [tone])
  const error = useCallback(() => { tone(170, 0.16, 0, 'sawtooth'); tone(110, 0.18, 0.12, 'sawtooth') }, [tone])
  useEffect(() => () => { void audioRef.current?.close(); audioRef.current = null }, [])
  return useMemo(() => ({ click, hover, complete, error }), [click, hover, complete, error])
}

export default function App() {
  const [sound, setSound] = useState(true)
  const sfx = useSynth(sound)
  const [files, setFiles] = useState<InspectedFile[]>([])
  const [sourceFiles, setSourceFiles] = useState<File[]>([])
  const [target, setTarget] = useState('')
  const [mode, setMode] = useState<DeckMode>('docs')
  const [autoSwitched, setAutoSwitched] = useState(false)
  const [bitrate, setBitrate] = useState('192k')
  const [sampleRate, setSampleRate] = useState('48000')
  const [resolution, setResolution] = useState('original')
  const [sizeTarget, setSizeTarget] = useState('balanced')
  const [resizePreset, setResizePreset] = useState('original')
  const [quality, setQuality] = useState(86)
  const [progress, setProgress] = useState(0)
  const [stage, setStage] = useState('AWAITING INPUT // DROP FILES')
  const [busy, setBusy] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [outputs, setOutputs] = useState<DownloadFile[]>([])
  const [queueStatuses, setQueueStatuses] = useState<Record<number, QueueStatus>>({})
  const [metrics, setMetrics] = useState<{ input: number; output: number; elapsed: number } | null>(null)
  const [error, setError] = useState('')
  const workerRef = useRef<Worker | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const folderRef = useRef<HTMLInputElement>(null)
  const outputUrls = useRef<string[]>([])
  const preserveModeRef = useRef(false)
  const sourceFilesRef = useRef<File[]>([])

  const releaseOutputs = useCallback(() => {
    outputUrls.current.forEach(url => URL.revokeObjectURL(url))
    outputUrls.current = []
    setOutputs([])
  }, [])

  useEffect(() => {
    const worker = createConvertWorker()
    workerRef.current = worker
    worker.onmessage = (event: MessageEvent<ConvertWorkerResponse>) => {
      const message = event.data
      if (message.type === 'progress') {
        setProgress(message.percent); setStage(message.stage)
        const match = message.stage.match(/^(MORPHING|DONE|FAILED) \/\/ (\d+) \/ (\d+)(?: \/\/ (-?\d+)%?)?$/)
        if (match) {
          const index = Number(match[2]) - 1
          setQueueStatuses(current => ({ ...current, [index]: { status: match[1] === 'MORPHING' ? 'MORPHING...' : match[1], ...(match[4] ? { delta: Number(match[4]) } : {}) } }))
        }
      }
      if (message.type === 'inspected') {
        setFiles(current => [...current, ...message.files])
        if (message.files.length && sourceFilesRef.current.length === message.files.length && !preserveModeRef.current) {
          const first = message.files[0]
          const nextMode = modeForDetection(first.kind, first.extension)
          setMode(nextMode); setAutoSwitched(true)
          setStage(`AUTO-SWITCHED TO // 0${modes.findIndex(item => item.id === nextMode) + 1} ${modes.find(item => item.id === nextMode)?.title}`)
        }
        preserveModeRef.current = false
        setBusy(false)
        setStage(`INPUT VERIFIED // ${sourceFilesRef.current.length} FILE(S)`)
      }
      if (message.type === 'done') {
        if (message.outputs.length === 0 || message.outputs.some(file => file.buffer.byteLength === 0)) {
          releaseOutputs()
          setMetrics(null)
          setProgress(100)
          setStage('SYSTEM FAULT // EMPTY OUTPUT')
          setError('CONVERSION PRODUCED 0 BYTES — ROUTE NOT IMPLEMENTED OR PARSE FAILED')
          setBusy(false)
          sfx.error()
          return
        }
        releaseOutputs()
        const next = message.outputs.map((file, index) => {
          const url = URL.createObjectURL(new Blob([file.buffer], { type: file.mime }))
          outputUrls.current.push(url)
          const inputSize = sourceFilesRef.current[index]?.size
          const delta = inputSize ? Math.round((1 - file.buffer.byteLength / inputSize) * 100) : undefined
          return { name: file.name, url, size: file.buffer.byteLength, mime: file.mime, delta }
        })
        setOutputs(next)
        setQueueStatuses(current => Object.fromEntries(Object.keys(current).map(key => [key, { status: current[Number(key)]?.status === 'FAILED' ? 'FAILED' : 'DONE', ...(current[Number(key)]?.delta !== undefined ? { delta: current[Number(key)].delta } : {}) }])) )
        setMetrics({ input: message.inputBytes, output: message.outputBytes, elapsed: message.elapsedMs })
        setProgress(100); setStage('TRANSFER COMPLETE // LOCAL ONLY')
        setBusy(false); setError(''); sfx.complete()
      }
      if (message.type === 'error') { setError(message.message); setStage(`${message.stage ?? 'WORKER'} // OPERATION HALTED`); setBusy(false); sfx.error() }
    }
    worker.onerror = () => { setError('Worker engine fault. Check browser worker support.'); setBusy(false); setStage('WORKER ERROR'); sfx.error() }
    return () => { worker.terminate(); workerRef.current = null; outputUrls.current.forEach(url => URL.revokeObjectURL(url)); outputUrls.current = [] }
  }, [releaseOutputs, sfx])

  const inspectFiles = useCallback(async (incoming: File[]) => {
    if (!incoming.length || !workerRef.current) return
    releaseOutputs(); setMetrics(null); setError(''); setProgress(0); setBusy(true); setStage('READING SIGNATURES...')
    const hadFiles = sourceFilesRef.current.length > 0
    const combined = [...sourceFilesRef.current, ...incoming]
    sourceFilesRef.current = combined
    setSourceFiles(combined)
    setQueueStatuses(current => ({ ...current, ...Object.fromEntries(incoming.map((_, index) => [combined.length - incoming.length + index, { status: 'QUEUED' }])) }))
    if (!hadFiles && !preserveModeRef.current) {
      const nextMode = modeForFile(incoming[0])
      setMode(nextMode); setAutoSwitched(true)
      setStage(`AUTO-SWITCHED TO // 0${modes.findIndex(item => item.id === nextMode) + 1} ${modes.find(item => item.id === nextMode)?.title}`)
    }
    try {
      const payload = await transferFiles(incoming)
      if (workerRef.current) postWorkerRequest(workerRef.current, { type: 'inspect', files: payload })
    } catch { setBusy(false); setError('Unable to read one or more local files.'); sfx.error() }
  }, [releaseOutputs, sfx])

  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      const pasted = Array.from(event.clipboardData?.files ?? [])
      if (pasted.length) { event.preventDefault(); void inspectFiles(pasted) }
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [inspectFiles])

  const totalBytes = useMemo(() => files.reduce((sum, file) => sum + file.size, 0), [files])
  const detectedKinds = useMemo(() => new Set(files.map(file => file.kind)), [files])
  const allInputsInspected = files.length > 0 && files.length === sourceFiles.length
  const canConvertTarget = (format: string) => {
    if (!allInputsInspected || !files.every(file => supportsTarget(file, format))) return false
    if (format === 'pdf') {
      const inputGroups = new Set(files.map(file => ['png', 'jpeg', 'webp'].includes(file.kind) ? 'image' : 'document'))
      if (inputGroups.size > 1) return false
    }
    return true
  }
  const speed = metrics && metrics.elapsed > 0 ? (metrics.input / 1024 ** 2) / (metrics.elapsed / 1000) : 0
  const delta = metrics && metrics.input > 0 ? Math.round((1 - metrics.output / metrics.input) * 100) : 0

  const convert = async () => {
    if (!target || !sourceFiles.length || !canConvertTarget(target) || busy || !workerRef.current) return
    sfx.click(); releaseOutputs(); setMetrics(null); setBusy(true); setError(''); setProgress(0); setQueueStatuses(Object.fromEntries(sourceFiles.map((_, index) => [index, { status: 'QUEUED' }]))); setStage('INITIALIZING LOCAL PIPELINE...')
    try {
      const payload = await transferFiles(sourceFiles)
      if (workerRef.current) postWorkerRequest(workerRef.current, { type: 'convert', files: payload, target, quality, bitrate, sampleRate, resolution, sizeTarget, resizePreset })
    } catch { setBusy(false); setError('Could not prepare the local conversion payload.'); sfx.error() }
  }

  const removeFile = (index: number) => {
    if (busy) return
    sfx.click(); releaseOutputs()
    const nextFiles = sourceFiles.filter((_, fileIndex) => fileIndex !== index)
    sourceFilesRef.current = nextFiles; setSourceFiles(nextFiles)
    setFiles(current => current.filter((_, fileIndex) => fileIndex !== index))
    setQueueStatuses(current => Object.fromEntries(Object.entries(current).filter(([key]) => Number(key) !== index).map(([key, value]) => [Number(key) > index ? Number(key) - 1 : Number(key), value])))
    setMetrics(null); setError(''); setProgress(0)
    if (!nextFiles.length) { setTarget(''); setAutoSwitched(false); setStage('AWAITING INPUT // DROP FILES') }
  }
  const clear = () => { sfx.click(); releaseOutputs(); sourceFilesRef.current = []; setFiles([]); setSourceFiles([]); setQueueStatuses({}); setTarget(''); setMetrics(null); setError(''); setProgress(0); setBusy(false); setAutoSwitched(false); setStage('AWAITING INPUT // DROP FILES') }
  const pickFiles = (list: FileList | null) => { if (list) void inspectFiles(Array.from(list)) }

  return <main className="deck-shell" onDragOver={event => { event.preventDefault(); setDragging(true) }} onDragLeave={event => { if (event.currentTarget === event.target) setDragging(false) }} onDrop={event => { event.preventDefault(); setDragging(false); void inspectFiles(Array.from(event.dataTransfer.files)) }}>
    <div className="corner-stamp stamp-left">MORPHDECK <span>// SYS.2000</span><br/><small>REV 01.00 // LOCAL PROCESSOR</small></div>
    <div className="corner-stamp stamp-right">ZERO-UPLOAD <span>// LOCAL WASM</span><br/><small>NO SERVER // NO TRACKING // NO CLOUD</small></div>
    <div className="deck-layout">
      <header className="brand-row">
        <div className="brand-mark"><div className="brand-glyph"><Activity size={25}/></div><div><div className="brand-kicker">PERSONAL FILE TRANSMUTATION SYSTEM</div><h1>MORPH<span>DECK</span><sup>®</sup></h1></div></div>
        <div className="model-tag"><span className="led"/> MDK-2000 <span className="tag-divider"/> SYS.READY // v2.0</div>
      </header>

      <section className="console" aria-label="MORPHDECK conversion console">
        <div className="console-topline"><span>MDK // HARDWARE INTERFACE</span><span>INPUT / PROCESS / OUTPUT</span><span>UNIT 001 — ONLINE</span></div>
        <div className="telemetry-bar">
          <div className="telemetry-item"><span className="telemetry-icon"><Cpu size={16}/></span><div><small>WORKER ENGINE</small><strong><i className="led"/> READY</strong></div></div>
          <div className="telemetry-item"><span className="telemetry-icon"><Gauge size={16}/></span><div><small>LOGICAL CPU THREADS</small><strong>{navigator.hardwareConcurrency || '—'} <em>THREADS</em></strong></div></div>
          <div className="telemetry-item"><span className="telemetry-icon"><HardDrive size={16}/></span><div><small>PROCESSING MODE</small><strong>CLIENT-SIDE <em>100%</em></strong></div></div>
          <button className="sound-toggle" onClick={() => { sfx.click(); setSound(value => !value) }} onMouseEnter={sfx.hover} aria-label={sound ? 'Mute sound effects' : 'Enable sound effects'}>{sound ? <Volume2 size={17}/> : <VolumeX size={17}/>} <span>SFX {sound ? 'ON' : 'MUTED'}</span></button>
        </div>

        <div className="console-body">
          <nav className="mode-selector" aria-label="Hardware conversion modes">{modes.map((item, index) => <button key={item.id} className={`mode-tab ${mode === item.id ? 'mode-tab-active' : ''}`} onClick={() => { sfx.click(); setMode(item.id); setTarget(''); setAutoSwitched(false) }} disabled={busy}><span className="mode-number">0{index + 1}</span><strong>{item.label.split('// ')[1]}</strong></button>)}</nav>
          {mode === 'archive' && <div className="folder-picker-row"><button className="folder-picker" onClick={() => { folderRef.current?.setAttribute('webkitdirectory', ''); folderRef.current?.click() }} disabled={busy}>+ SELECT FOLDER TREE</button><input ref={folderRef} type="file" multiple hidden onChange={event => { preserveModeRef.current = true; pickFiles(event.target.files); event.target.value = ''; folderRef.current?.removeAttribute('webkitdirectory') }}/></div>}
          {autoSwitched && <div className="auto-route-readout">AUTO-SWITCHED TO // 0{modes.findIndex(item => item.id === mode) + 1} {modes.find(item => item.id === mode)?.title}</div>}
          <div className={`lcd-panel ${dragging ? 'lcd-dragging' : ''}`} onDragEnter={() => setDragging(true)}>
            <div className="lcd-header"><span><span className="lcd-dot"/> PHOSPHOR DISPLAY // INPUT BAY</span><span>SECURE LOCAL BUFFER</span></div>
            <div className="lcd-content">
              <div className="lcd-emblem"><div className="emblem-ring"><Activity size={34}/></div><span>MDK</span></div>
              <div className="lcd-copy"><div className="lcd-overline">{files.length ? 'INPUT DETECTED / READY' : 'AWAITING INPUT SIGNAL'}</div><div className="lcd-title">{files.length ? `${files.length} FILE${files.length > 1 ? 'S' : ''} LOADED` : 'DROP TO MORPH'}</div><div className="lcd-subtitle">{files.length ? files.map(file => file.name).join('  //  ') : 'DRAG FILES HERE  •  OR CTRL + V TO PASTE'}</div></div>
              <button className="browse-button" onClick={() => { sfx.click(); inputRef.current?.click() }} onMouseEnter={sfx.hover}><FilePlus2 size={17}/> + ADD MORE FILES</button>
              <input ref={inputRef} type="file" multiple hidden onChange={event => { pickFiles(event.target.files); event.target.value = '' }}/>
            </div>
            {sourceFiles.length > 0 && <div className="queue-manifest" aria-label="Loaded file queue">
              <div className="manifest-heading"><strong>QUEUE MANIFEST // {String(sourceFiles.length).padStart(2, '0')} INPUTS</strong><button onClick={clear} disabled={busy}>CLEAR ALL</button></div>
              <div className="manifest-list">{sourceFiles.map((file, index) => {
                const detected = files[index]
                const format = (detected?.extension || file.name.split('.').pop() || 'BIN').replace(/^jpeg$/i, 'JPG').toUpperCase()
                const status = queueStatuses[index]?.status ?? 'QUEUED'
                return <div className="manifest-row" key={`${file.name}-${file.lastModified}-${index}`}>
                  <span className="manifest-index">{String(index + 1).padStart(2, '0')}</span>
                  <strong className="manifest-name" title={file.name}>{file.name}</strong>
                  <span className="manifest-format">{format}</span>
                  <span className="manifest-size">{formatBytes(file.size)}</span>
                  <span className={`manifest-status ${status === 'DONE' ? 'status-done' : status === 'MORPHING...' ? 'status-active' : status === 'FAILED' ? 'status-failed' : ''}`}>{status}{queueStatuses[index]?.delta !== undefined ? ` ${queueStatuses[index].delta! > 0 ? '-' : '+'}${Math.abs(queueStatuses[index].delta!)}%` : ''}</span>
                  <button className="manifest-remove" aria-label={`Remove ${file.name}`} onClick={() => removeFile(index)} disabled={busy}>[X]</button>
                </div>
              })}</div>
            </div>}
            <div className="lcd-footer"><span>INPUT: {files.length ? 'SIGNAL LOCKED' : 'NO SIGNAL'}</span><span>BUFFER: {files.length ? formatBytes(totalBytes) : '0 B'}</span><span>UPLOAD: <b>DISABLED</b></span></div>
          </div>

          <div className="readout-grid">
            <div className="readout"><label>FILE SIGNATURE / MAGIC BYTE</label><strong>{files.length ? files.map(file => file.signature).join(' · ') : '--- / ---'}</strong></div>
            <div className="readout"><label>DETECTED FORMAT</label><strong>{files.length ? [...detectedKinds].join(' / ').toUpperCase() : 'NO DATA'}</strong></div>
            <div className="readout"><label>INPUT SIZE</label><strong>{formatBytes(totalBytes)}</strong></div>
            <div className="readout"><label>CONVERSION SPEED</label><strong>{metrics ? `${speed.toFixed(2)} MB/s` : '-- MB/s'}</strong></div>
          </div>

          <div className="progress-module">
            <div className="progress-head"><span><Activity size={14}/> LIVE DIAGNOSTICS</span><span>{String(progress).padStart(3, '0')}%</span></div>
            <div className="progress-track" role="progressbar" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100}><div className="progress-fill" style={{ width: `${progress}%` }}/></div>
            <div className="progress-foot"><span>{stage}</span><span className="progress-ascii">[{ '█'.repeat(Math.round(progress / 100 * 12)) }{ '░'.repeat(12 - Math.round(progress / 100 * 12)) }]</span><span>{busy ? <><span className="pulse-dot"/> ACTIVE</> : 'STANDBY'}</span></div>
          </div>

          <div className="matrix-heading"><div><span className="section-index">0{modes.findIndex(item => item.id === mode) + 1}</span><div><h2>{modes.find(item => item.id === mode)?.title} DECK</h2><p>DEDICATED CONVERSION BAY // LOCAL PROCESSING</p></div></div><span className="matrix-state">{target ? `TARGET: ${target.toUpperCase()}` : 'SELECT OUTPUT FORMAT'}</span></div>
          <div className="mode-description">{mode === 'docs' ? 'DOCUMENTS · SPREADSHEETS · STRUCTURED DATA' : mode === 'audio' ? sourceFiles.some(file => file.type.startsWith('video/') || /\.(mp4|mkv|mov|webm|avi)$/i.test(file.name)) ? 'VIDEO INPUT DETECTED // AUDIO TRACK EXTRACTION ENABLED' : 'AUDIO TRANSCODING · VIDEO AUDIO EXTRACTION' : mode === 'video' ? 'VIDEO TRANSCODING · MOTION GIF' : mode === 'image' ? 'RASTER · VECTOR · RAW IMAGE FORMATS' : 'LOCAL ZIP PACKING · ARCHIVE INSPECTION'}</div>
          <div className="mode-format-grid">{modes.find(item => item.id === mode)?.formats.map(label => { const id = label.toLowerCase(); return <HardwareButton key={id} disabled={!allInputsInspected || busy || !canConvertTarget(id)} active={target === id} onClick={() => { sfx.click(); setTarget(id); setError('') }} onMouseEnter={sfx.hover}><span>{label}</span>{target === id && <Check size={17}/>}</HardwareButton> })}</div>
          {mode === 'audio' && <div className="hardware-options"><label>BITRATE <select value={bitrate} onChange={e => setBitrate(e.target.value)}><option value="128k">128 KBPS</option><option value="192k">192 KBPS</option><option value="320k">320 KBPS</option><option value="lossless">LOSSLESS</option></select></label><label>SAMPLE RATE <select value={sampleRate} onChange={e => setSampleRate(e.target.value)}><option value="44100">44.1 KHZ</option><option value="48000">48 KHZ</option></select></label></div>}
          {mode === 'video' && <div className="hardware-options"><label>RESOLUTION <select value={resolution} onChange={e => setResolution(e.target.value)}><option value="original">ORIGINAL</option><option value="1080">1080P</option><option value="720">720P</option><option value="480">480P</option></select></label><label>SIZE TARGET <select value={sizeTarget} onChange={e => setSizeTarget(e.target.value)}><option value="high">HIGH QUALITY</option><option value="balanced">BALANCED</option><option value="tiny">TINY / 8MB LIMIT</option></select></label></div>}
          {mode === 'image' && <><div className="quality-control"><div><label>ENCODE QUALITY</label><span>{quality}%</span></div><input type="range" min="10" max="100" value={quality} onChange={event => setQuality(Number(event.target.value))}/><div className="range-ends"><span>10%</span><span>100%</span></div></div><div className="hardware-options"><label>RESIZE PRESET <select value={resizePreset} onChange={e => setResizePreset(e.target.value)}><option value="original">ORIGINAL</option><option value="1920">1920PX</option><option value="1080">1080PX</option><option value="256">ICON 256PX</option></select></label></div></>}

          <div className={`conversion-route ${target ? '' : 'route-unselected'}`}>
            <div className="route-label">CONVERSION ROUTE</div>
            <strong>{sourceFiles.length > 1 ? `BATCH CONVERTING: ${sourceFiles.length} FILES [${[...new Set(files.map(file => (file.extension || file.kind).toUpperCase()))].join(', ') || 'DETECTING'}]` : sourceFiles.length === 1 ? `CONVERTING: ${sourceFiles[0].name} [${(files[0]?.extension || sourceFiles[0].name.split('.').pop() || 'FILE').toUpperCase()}]` : 'CONVERTING: [NO INPUT FILES]'} <span>---&gt;</span> TARGET: <b>{target ? `[${target.toUpperCase()}]` : '[SELECT FORMAT ABOVE]'}</b></strong>
          </div>
          <div className="action-strip"><div className="action-status"><span className="led"/>{error ? 'SYSTEM FAULT' : target && canConvertTarget(target) ? 'ROUTE CONFIGURED' : target ? 'ROUTE UNAVAILABLE' : 'AWAITING ROUTE'}<small>{error || (target && canConvertTarget(target) ? `${sourceFiles.length} INPUT(S) → ${target.toUpperCase()}` : target ? 'THIS TARGET IS NOT SUPPORTED FOR EVERY QUEUED INPUT' : 'SELECT A FORMAT TO BEGIN')}</small></div><div className="action-buttons"><HardwareButton className="clear-button" onClick={clear} onMouseEnter={sfx.hover} disabled={busy}><RefreshCw size={15}/> RESET</HardwareButton><HardwareButton className="execute-button" onMouseEnter={sfx.hover} disabled={!target || !canConvertTarget(target) || busy} onClick={() => void convert()}>{busy ? <><Pause size={15}/> PROCESSING</> : <><Play size={15} fill="currentColor"/> EXECUTE</>}</HardwareButton></div></div>

          {error && <div className="error-panel"><X size={16}/>{error}</div>}
          {metrics && <section className="result-panel" aria-label="Conversion outputs">
            <div className="result-title">
              <div className="result-title-copy"><Check size={22}/><span>CONVERSION COMPLETE</span><small>LOCAL OUTPUT // {outputs.filter(output => output.name !== 'morphdeck_all.zip').length} FILE(S) READY</small></div>
              {sourceFiles.length > 1 && outputs.find(output => output.name === 'morphdeck_all.zip') && <a className="download-all-zip" href={outputs.find(output => output.name === 'morphdeck_all.zip')!.url} download="morphdeck_all.zip"><Download size={21}/> DOWNLOAD ALL (.ZIP)</a>}
            </div>
            <div className="result-metrics"><div><small>INPUT</small><strong>{formatBytes(metrics.input)}</strong></div><div><small>OUTPUT</small><strong>{formatBytes(metrics.output)}</strong></div><div><small>SIZE DELTA</small><strong className={delta >= 0 ? 'positive' : 'negative'}>{delta > 0 ? '-' : '+'}{Math.abs(delta)}%</strong></div></div>
            <div className="output-card-list">{outputs.filter(output => output.name !== 'morphdeck_all.zip').map(output => {
              const extension = output.name.split('.').pop()?.toUpperCase() ?? ''
              const imageOutput = ['PNG','JPG','JPEG','WEBP','GIF','SVG'].includes(extension) || output.mime.startsWith('image/')
              return <article className="output-card" key={output.url}>
                <div className="output-card-info">
                  {imageOutput ? <img className="output-thumbnail" src={output.url} alt={`Preview of ${output.name}`} /> : <div className="output-file-icon"><Download size={25}/><span>{extension.slice(0, 5) || 'FILE'}</span></div>}
                  <div className="output-file-details"><strong className="output-filename" title={output.name}>{output.name}</strong><span className="output-size">{formatBytes(output.size)}</span>{output.delta !== undefined && <span className={`output-delta ${output.delta >= 0 ? 'delta-smaller' : 'delta-larger'}`}>{output.delta > 0 ? `-${output.delta}% SMALLER` : output.delta < 0 ? `+${Math.abs(output.delta)}% LARGER` : 'SAME SIZE'}</span>}</div>
                </div>
                <a className="download-file-button" href={output.url} download={output.name}><Download size={20}/> DOWNLOAD FILE</a>
              </article>
            })}</div>
            {outputs.length > 1 && !outputs.some(output => output.name === 'morphdeck_all.zip') && <p className="output-zip-note">ZIP BUNDLE UNAVAILABLE FOR THIS COMBINED OUTPUT.</p>}
          </section>}
        </div>
        <div className="console-bottom"><span><ShieldCheck size={13}/> 100% LOCAL // ZERO-UPLOAD ARCHITECTURE</span><span>MDK-OS BUILD 01.00.26</span><span><Monitor size={13}/> WORKER THREAD: {busy ? 'BUSY' : 'IDLE'}</span></div>
      </section>
      <footer className="page-footer"><span>© MORPHDECK INDUSTRIES // 2000—2026</span><span>BUILT FOR THE LOCAL MACHINE <i>◆</i> NO CLOUD REQUIRED</span><span>SYS STATUS: <b>OPERATIONAL</b></span></footer>
    </div>
  </main>
}
