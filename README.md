# Clipwright

Front-end prototype of a desktop batch video clipper built with Vite, React, and TypeScript. Designed around direct disk workflows, 2,000+ file libraries, multi-video cut lists, grouped-by-source batch execution, and zero FFmpeg.wasm overhead.

All UI code talks strictly to two clean TypeScript interfaces — `CutEngine` and `FileIndex` — currently backed by `MockEngine` and `MockFileIndex`. A native desktop engine (Electron / Tauri / Rust / Go + native FFmpeg) can drop in later behind `src/engine/index.ts` with zero UI changes.

## Install & Run

1. **Install dependencies**:
   ```bash
   npm install
   ```

2. **Start the development server** (runs on port `3000`):
   ```bash
   npm run dev
   ```

3. **Run unit tests, type-check, and build**:
   ```bash
   npm test
   npm run lint
   npm run build
   npm run preview
   ```

## Real Engine Interface Contract

To replace the mock prototype with a real native desktop backend, implement both interfaces below and return them from `src/engine/index.ts` (`getCutEngine`, `createCutEngineInstance`, `getFileIndex`). No page or UI component imports `MockEngine` or `MockFileIndex` directly.

### 1. `CutEngine` (`src/engine/types.ts`)

| Method | Signature | Native Engine Responsibility |
| --- | --- | --- |
| `probe` | `probe(source: File \| string): Promise<VideoProbeResult>` | Run `ffprobe` on a disk path (or File handle) and return duration, dimensions, fps, codec, audio presence, and `readable` / `error` status (never crash on corrupt headers). |
| `openSource` | `openSource(sourceId: string, source: File \| string): Promise<void>` | Prepare/open a source stream or index once before executing a source-grouped batch of cuts from that file. |
| `closeSource` | `closeSource(sourceId: string): Promise<void>` | Release demuxer/reader handles once all queued clips for `sourceId` have finished or been cancelled. |
| `outputExists` | `outputExists(outputPathOrName: string): Promise<boolean>` | Stat the target output path on disk so the Queue runner can enforce `Skip` or prompt `Ask` before running FFmpeg. |
| `cut` | `cut(job: CutJobInput, onProgress: (info: CutProgress) => void): Promise<CutResult>` | Execute FFmpeg (`-c copy` when `mode === 'fast'`, filter graph + H.264/AAC encode when `mode === 'exact'`), concat multi-segment cuts, apply `chooseFit` framing (`scale`, `blur-pad`, `crop-fill`, `letterbox`), and emit `reading` / `cutting` / `encoding` / `saving` progress updates. |
| `cancel` | `cancel(jobId?: string): Promise<void> \| void` | Send `SIGTERM`/quit to the running child FFmpeg process for `jobId` (or active worker) and throw `CutEngineError(..., 'CANCELLED')`. |

### 2. `FileIndex` (`src/engine/fileIndex.ts`)

| Method | Signature | Native Engine Responsibility |
| --- | --- | --- |
| `scanFiles` | `scanFiles(files: File[]): Promise<IndexedSourceFile[]>` | Register explicitly picked or drag-dropped files immediately with name/size/path so UI renders before probing completes. |
| `scanFolder` | `scanFolder(options: ScanFolderOptions): Promise<IndexedSourceFile[]>` | Walk a directory on disk (recursively when `includeSubfolders === true`) and return fast initial file entries. |
| `loadSavedVideosFolder` | `loadSavedVideosFolder(folderPath: string, includeSubfolders?: boolean): Promise<IndexedSourceFile[]>` | Perform the single startup scan of the user's configured default Videos directory. |
| `probeSourcesProgressive` | `probeSourcesProgressive(sources, onItemUpdate, onProgress?, signal?): Promise<void>` | Probe queued sources in non-blocking worker chunks, calling `onItemUpdate(id, patch)` with `duration`, `width`, `height`, `fps`, `codec`, `thumbnailUrl`, and `status: 'ready' \| 'unreadable'`, honoring `AbortSignal`. |
| `getPlayableMediaUrl` | `getPlayableMediaUrl(source: IndexedSourceFile): Promise<string \| null>` | Return a local file/streaming URL (or proxy endpoint) playable by the preview player. |

### Pure Helpers Shared by UI & Native Engine

- `src/engine/fitMode.ts` — `chooseFit(srcWidth, srcHeight, targetWidth, targetHeight)` and `resolveFitMode()`:
  - Aspect ratio difference `< 3%`: `scale` (stretch cleanly without crop or bars).
  - Black bars `>= 12%` of target frame: `blur-pad` (centered video over blurred background copy).
  - Bars `< 12%`: `crop-fill` (scale-to-fill and center-crop edges cleanly).
  - Manual override supported for `blur-pad`, `crop-fill`, `letterbox`.
- `src/engine/types.ts` — `resolveCutMode(requested, layout, fps)`:
  - `auto`: resolves to `fast` (`stream copy`) when `layout === 'original'` and `fps === 'keep'`, otherwise `exact` (`re-encode`).

## Key Prototype Workflows

- **Create — Source Zone**: Multi-file drag-drop, **Add files**, **Add folder** (with **Include subfolders** toggle), automatic single startup scan of Saved Videos, **+ 2,400 files** stress benchmark, windowed virtualization for smooth 2,000+ row scrolling, non-blocking progressive probing, search, status tabs (`Ready`, `Unreadable`, `Used`), and automatic single-video large preview layout when 1 source is selected.
- **Create — Cuts Zone & Needs Attention**: One auto-detect paste box for multi-file JSON, plain `"start - end name"` lines, and SRT subtitle cues; strict 3-tier filename matching (exact -> normalized -> closest); explicit **Needs attention** panel for ambiguous or missing sources with 1-click assignment; per-row inline validation; multi-row bulk edits for ratio/fit/mode; and keyboard-first manual cutting (`Space`/`K`, `I`/`[`, `O`/`]`, `Enter`/`A`, `←`/`→`, `,`/`.`).
- **Create — Output Zone**: All `/config/ratios.json` cards + `Original`, Fit mode (`Auto`, `Blur-pad`, `Crop-fill`, `Letterbox`), Cut mode (`Auto`, `Fast`, `Exact`) with per-row Auto readout, live CSS aspect preview, dynamic batch summary line, and gated **Add to queue** button showing blocked reasons.
- **Queue — Grouped Execution & Persistence**: Groups queued clips by source file (`openSource` called once per file, `closeSource` after its group completes), displays overall batch progress (`Clip X of Y · File A of B`) and ETA, isolates single-clip failures with **Retry**, persists all queue states across reloads in IndexedDB, and enforces **Skip** / **Ask** policies when an output file already exists.
- **Library & Settings**: 4 Library views (`Grid`, `List`, `Compact`, `Large`), multi-filter bar + chips, Saved Videos startup config, existing-file behavior (`skip`, `ask`, `rename`, `overwrite`), filename pattern tokens, and JSON settings import/export.
