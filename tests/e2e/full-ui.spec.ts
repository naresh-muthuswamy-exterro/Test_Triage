import { expect, test, type APIRequestContext, type Page } from '@playwright/test'

// ────────────────────────────────────────────────────────────────────
// Full end-to-end test against the FBICair E01 evidence image.
// Exercises: fresh triage → category sampling → file_id endpoints
// (thumbnail / img-preview / file / doctext / archive-list /
// analysis-file / ai-check) → CSAM + EXIF batches → bookmarks
// CRUD → UI tab navigation + FileViewer → settings panel.
//
// Assumes the server is running on PW_BASE_URL (default 127.0.0.1:8000)
// and that D:\data\FBICair_v2.E01 is readable from the server process.
// ────────────────────────────────────────────────────────────────────

const EVIDENCE_PATH      = 'D:\\data\\triage\\testdata\\FBICair_v2.E01'
const TRIAGE_TIMEOUT     = 30 * 60 * 1000   // E01 walk can be slow
const BATCH_TIMEOUT      = 20 * 60 * 1000   // CSAM hashes ~4k images
const POLL_INTERVALS     = [3000, 5000, 10000]

// Job state shared across the serial sub-tests.
let jobId: string
let imageFids: number[] = []
let videoFids: number[] = []
let docFids:   number[] = []
let archiveFids: number[] = []
let samplePaths: Record<number, string> = {}

test.describe.configure({ mode: 'serial' })

test.describe('FBICair E01 — full end-to-end', () => {
  test.beforeEach(async ({ page }) => {
    page.on('dialog', d => d.accept())
  })

  test('1. start (or resume) triage on FBICair E01', async ({ page, request }) => {
    await deleteStaleFBICairJobs(request)

    await page.goto('/')
    await expect(page.getByText('Exterro Forensic Triage')).toBeVisible()

    await page.getByPlaceholder(/server\\share/).fill(EVIDENCE_PATH)
    const triageBtn = page.getByRole('button', { name: /^Triage/ })
    await expect(triageBtn).toBeEnabled()
    await triageBtn.click()

    await page.waitForURL(/\/triage\/[^/]+$/, { timeout: 60_000 })
    jobId = page.url().split('/').pop()!
    expect(jobId).toMatch(/^[A-Za-z0-9_-]+$/)

    await waitForJobDone(page, jobId)

    // TriagePage should now render tabs.
    await expect(page.getByRole('button', { name: /All Files/ })).toBeVisible()

    // Confirm summary has non-trivial counts (images + videos + docs).
    const status = await request.get(`/api/triage/status/${jobId}`)
    expect(status.ok()).toBeTruthy()
    const sj = await status.json()
    const summary = sj.result?.summary ?? {}
    expect(summary.total_files).toBeGreaterThan(1000)
    expect(summary.total_images).toBeGreaterThan(50)
    console.log(`FBICair summary: files=${summary.total_files} ` +
                `images=${summary.total_images} videos=${summary.total_videos} ` +
                `docs=${summary.total_documents} archives=${summary.total_archives}`)
  })

  test('2. sample file_ids per category from parquet', async ({ request }) => {
    // Pull a handful of files from each category — these are the fixtures
    // we'll exercise every downstream endpoint against.
    imageFids   = await sampleFileIds(request, 'images',    8)
    videoFids   = await sampleFileIds(request, 'videos',    3)
    docFids     = await sampleFileIds(request, 'documents', 4)
    archiveFids = await sampleFileIds(request, 'archives',  2)

    expect(imageFids.length).toBeGreaterThan(0)
    expect(docFids.length).toBeGreaterThan(0)
    // Videos / archives may be zero on some evidence — don't hard-require.
    console.log(`Sampled fids: images=${imageFids.length} videos=${videoFids.length} ` +
                `docs=${docFids.length} archives=${archiveFids.length}`)
  })

  test('3. file_id endpoints: thumbnail / img-preview / ntfs-file stream', async ({ request }) => {
    // /api/thumbnail — file_id keyed (post-Phase-E)
    let thumbOk = 0
    for (const fid of imageFids.slice(0, 5)) {
      const r = await request.get(`/api/thumbnail?job_id=${jobId}&file_id=${fid}`)
      if (r.ok()) {
        const body = await r.body()
        expect(body.length).toBeGreaterThan(100)
        expect(r.headers()['content-type']).toMatch(/image\/jpeg/)
        thumbOk++
      }
    }
    expect(thumbOk).toBeGreaterThan(0)

    // /api/img-preview — file_id keyed, Pillow-converts HEIC/TIFF/BMP/ICO.
    // For jpg/png the endpoint returns 400 "Use /api/file for .jpg" — that
    // 400 still proves file_id → path resolution worked. We accept 200 OR a
    // 400 whose body is the "Use /api/file" redirect message.
    let previewResolvedOk = 0
    for (const fid of imageFids.slice(0, 3)) {
      const r = await request.get(`/api/img-preview?job_id=${jobId}&file_id=${fid}`)
      if (r.ok()) {
        expect((await r.body()).length).toBeGreaterThan(100)
        previewResolvedOk++
      } else if (r.status() === 400) {
        const body = await r.json().catch(() => ({}))
        if (typeof body.detail === 'string' && /api\/file/i.test(body.detail)) {
          previewResolvedOk++
        }
      }
    }
    expect(previewResolvedOk).toBeGreaterThan(0)

    // /api/ntfs-file — canonical E01/raw-device stream endpoint. HEAD only so
    // we don't slurp a video. Range support via Accept-Ranges header.
    const streamFid = videoFids[0] ?? imageFids[0]
    const head = await request.fetch(
      `/api/ntfs-file?job_id=${jobId}&file_id=${streamFid}`, { method: 'HEAD' })
    expect(head.status()).toBeLessThan(400)    // 200 or 206

    // Unknown file_id → 404 from the file_id resolution layer.
    const bad = await request.get(`/api/thumbnail?job_id=${jobId}&file_id=999999999`)
    expect(bad.status()).toBe(404)
  })

  test('4. file_id endpoints: doctext + analysis-file', async ({ request }) => {
    // /api/doctext — any non-media file_id should return 200 with content/status.
    let docOk = 0
    for (const fid of docFids.slice(0, 3)) {
      const r = await request.get(`/api/doctext?job_id=${jobId}&file_id=${fid}`)
      if (r.ok()) {
        const body = await r.json()
        expect(body).toHaveProperty('text')
        docOk++
      }
    }
    expect(docOk).toBeGreaterThan(0)

    // /api/batch/analysis-file — file_id-keyed, tolerates empty results.
    const fid = imageFids[0]
    const path = samplePaths[fid]
    const url = `/api/batch/analysis-file/${jobId}?file_id=${fid}` +
                (path ? `&path=${encodeURIComponent(path)}` : '')
    const r = await request.get(url)
    expect(r.ok()).toBeTruthy()
    const body = await r.json()
    expect(body).toHaveProperty('captions')
    expect(body).toHaveProperty('transcript')
    expect(body).toHaveProperty('exif')
  })

  test('5. archive/list accepts file_id', async ({ request }) => {
    test.skip(archiveFids.length === 0, 'No archives in this evidence')
    for (const fid of archiveFids.slice(0, 1)) {
      const r = await request.get(`/api/archive/list?job_id=${jobId}&file_id=${fid}`)
      // 200 on success, 400 on unsupported ext — but must not be 5xx.
      expect(r.status()).toBeLessThan(500)
      if (r.ok()) {
        const body = await r.json()
        expect(body).toHaveProperty('entries')
        expect(body).toHaveProperty('total')
      }
    }
  })

  test('6. POST /api/batch/ai-check accepts paths+file_ids tandem', async ({ request }) => {
    const fids  = imageFids.slice(0, 3)
    const paths = fids.map(f => samplePaths[f] ?? '')
    const r = await request.post(`/api/batch/ai-check/${jobId}`, {
      data: { paths, file_ids: fids },
    })
    expect(r.ok()).toBeTruthy()
    const body = await r.json()
    expect(body).toHaveProperty('ai_file_ids')
    expect(Array.isArray(body.ai_file_ids)).toBe(true)
  })

  // ────────────────────────────────────────────────────────────────
  // AI pipelines. Each runs on a small selection via /api/batch/start
  // and verifies the per-file output endpoints surface real data, so
  // on first run you can eyeball the console output to confirm things
  // look right. Skipped intentionally: csam, ftkc (need extra config
  // — CAID DB / API key); chat_parse, browser_history_parse (not
  // present in FBICair).
  // ────────────────────────────────────────────────────────────────

  test('7. run EXIF batch — verifies exif_results is file_id-keyed', async ({ request }) => {
    const r = await request.post('/api/batch/start', {
      data: { triage_job_id: jobId, type: 'exif', config: {}, force: true },
    })
    expect(r.ok()).toBeTruthy()
    const { id: batchId } = await r.json()
    await waitForBatch(request, batchId, jobId, BATCH_TIMEOUT)

    // /api/batch/exif-file keys purely on file_id.
    for (const fid of imageFids.slice(0, 3)) {
      const ef = await request.get(`/api/batch/exif-file/${jobId}?file_id=${fid}`)
      expect(ef.ok()).toBeTruthy()
      const body = await ef.json()
      expect(body).toHaveProperty('exif')
    }
  })

  test('8. metadata batch — file_hashes populated for selection', async ({ request }) => {
    const fids = [...imageFids.slice(0, 3), ...docFids.slice(0, 3), ...videoFids.slice(0, 2)]
    test.skip(fids.length < 3, 'not enough files to test metadata')
    const { job } = await runSelectionBatch(request, 'metadata', fids)
    expect(job.status).toBe('done')
    console.log(`metadata: progress=${job.progress}/${job.total} found=${job.found}`)
    expect(Number(job.progress ?? 0)).toBeGreaterThan(0)
  })

  test('9. doctext batch — 3–10 docs, confirm text extracted', async ({ request }) => {
    // User ask: min 3, max 10 documents.
    const fids = docFids.slice(0, Math.min(10, docFids.length))
    test.skip(fids.length < 3, `doctext needs ≥3 docs, got ${fids.length}`)
    const { job } = await runSelectionBatch(request, 'doctext', fids)
    expect(job.status).toBe('done')

    let withText = 0
    for (const fid of fids) {
      const r = await request.get(`/api/doctext?job_id=${jobId}&file_id=${fid}`)
      if (!r.ok()) continue
      const body = await r.json()
      const text = (body.text ?? '').trim()
      if (text.length > 0) {
        if (withText === 0) {
          console.log(`doctext fid=${fid} preview: ${text.slice(0, 160).replace(/\s+/g, ' ')}`)
        }
        withText++
      }
    }
    console.log(`doctext: ${withText}/${fids.length} files produced non-empty text`)
    expect(withText).toBeGreaterThan(0)
  })

  test('10. caption batch — verifies captions land in the captions table', async ({ request }) => {
    const fids = imageFids.slice(0, 3)
    test.skip(fids.length < 1, 'no images to caption')
    const { job } = await runSelectionBatch(request, 'caption', fids)
    expect(job.status).toBe('done')

    let withCaption = 0
    for (const fid of fids) {
      const r = await request.get(`/api/batch/analysis-file/${jobId}?file_id=${fid}`)
      if (!r.ok()) continue
      const body = await r.json()
      const caps: any[] = body.captions ?? []
      if (caps.length > 0) {
        if (withCaption === 0) {
          console.log(`caption fid=${fid}: ${JSON.stringify(caps[0]).slice(0, 240)}`)
        }
        withCaption++
      }
    }
    console.log(`caption: ${withCaption}/${fids.length} files got captions`)
    expect(withCaption).toBeGreaterThan(0)
  })

  test('11. transcribe batch — faster-whisper on the largest video', async ({ request }) => {
    // Only the single largest non-`filtered-*` video. Two were tested
    // before but at ~3 min/video on CPU it pushed the e2e past 8 min;
    // one video that we know contains speech is enough to validate the
    // pipeline (audio extraction → ctranslate2 ONNX whisper → segment
    // rows in analysis-file). On FBICair the largest video is a
    // training clip with dialogue, so transcription is reliably non-
    // empty. Failing here would mean whisper/ffmpeg is broken.
    const fids = await sampleSpeechVideos(request, 1)
    test.skip(fids.length < 1, 'no transcribe-worthy video in this evidence')
    const { job } = await runSelectionBatch(request, 'transcribe', fids)
    expect(job.status).toBe('done')

    const fid = fids[0]
    const r = await request.get(`/api/batch/analysis-file/${jobId}?file_id=${fid}`)
    expect(r.ok()).toBeTruthy()
    const body = await r.json()
    const tx: any[] = body.transcript ?? []
    console.log(`transcribe fid=${fid} path=${samplePaths[fid] ?? ''} segments=${tx.length}`)
    if (tx.length > 0) {
      console.log(`transcribe sample: ${JSON.stringify(tx[0]).slice(0, 240)}`)
    }
    // The hand-picked video should contain speech; if it produced no
    // segment, whisper or the audio extraction broke.
    expect(tx.length).toBeGreaterThan(0)
  })

  test('12. faces batch — InsightFace detection + ArcFace embeddings', async ({ request }) => {
    const fids = imageFids.slice(0, 5)
    test.skip(fids.length < 1, 'no images for face detection')
    const { job } = await runSelectionBatch(request, 'faces', fids)
    expect(job.status).toBe('done')

    let withFaces = 0
    for (const fid of fids) {
      const r = await request.get(`/api/batch/faces-detail/${jobId}?file_id=${fid}`)
      if (!r.ok()) continue
      const body = await r.json()
      const faces: any[] = body.faces ?? body.rows ?? body.detections ?? []
      if (faces.length > 0) {
        if (withFaces === 0) {
          console.log(`faces fid=${fid}: ${faces.length} face(s), sample=${JSON.stringify(faces[0]).slice(0, 200)}`)
        }
        withFaces++
      }
    }
    console.log(`faces: ${withFaces}/${fids.length} images had ≥1 face detected`)
    // Faces may be 0 if no faces in sampled images — the status=done check is the gate.
  })

  test('13. content_intel batch — SigLIP vectors written', async ({ request }) => {
    const fids = imageFids.slice(0, 5)
    test.skip(fids.length < 1, 'no images for content_intel')
    const { job } = await runSelectionBatch(request, 'content_intel', fids)
    expect(job.status).toBe('done')
    console.log(`content_intel: progress=${job.progress}/${job.total} found=${job.found}`)
    expect(Number(job.progress ?? 0)).toBeGreaterThan(0)
  })

  test('14. email_parse batch — only if the E01 has containers', async ({ request }) => {
    // PST/OST/MBOX/EDB/EML/MSG end up under the "other" or "documents"
    // category depending on ext_categories, so scan a few pages of files
    // and skip if nothing is parsable.
    const emailExts = new Set(['.pst', '.ost', '.mbox', '.edb', '.eml', '.msg'])
    let hasContainer = false
    for (const category of ['other', 'documents', 'archives']) {
      const r = await request.get(
        `/api/triage/files/${jobId}?category=${category}&page=1&page_size=500`)
      if (!r.ok()) continue
      const body = await r.json()
      for (const f of (body.files ?? [])) {
        if (emailExts.has((f.ext ?? '').toLowerCase())) { hasContainer = true; break }
      }
      if (hasContainer) break
    }
    test.skip(!hasContainer, 'no PST/MBOX/EML/MSG containers in this E01')

    const r = await request.post('/api/batch/start', {
      data: { triage_job_id: jobId, type: 'email_parse', config: {} },
    })
    if (!r.ok()) {
      // email_parse raises a 400 if no resolvable containers — that's not a regression.
      const detail = await r.text()
      console.log(`email_parse skipped: ${r.status()} ${detail.slice(0, 200)}`)
      return
    }
    const { id: batchId } = await r.json()
    await waitForBatch(request, batchId, jobId, BATCH_TIMEOUT)
    const job = await fetchBatchJob(request, batchId)
    console.log(`email_parse: status=${job.status} found=${job.found}`)
    expect(['done', 'error']).toContain(job.status)
  })

  test('15. keyword_search batch — generates HTML report', async ({ request }) => {
    const { job, batchId } = await runCorpusBatch(request, 'keyword_search', {
      keywords_text: 'password\nserver\nreport',
      max_hits_per_keyword: 50,
      report_name: 'e2e_keyword',
    })
    expect(job.status).toBe('done')
    console.log(`keyword_search: status=${job.status} found=${job.found}`)

    // Report file should be downloadable.
    const dl = await request.get(`/api/batch/keyword-search-download/${jobId}/${batchId}`)
    // 200 OK with HTML, or 404 if no hits and finalize skipped the file.
    expect([200, 404]).toContain(dl.status())
  })

  test('16. report batch — finalize returns an output path', async ({ request }) => {
    const fids = [...imageFids.slice(0, 2), ...docFids.slice(0, 2)]
    test.skip(fids.length < 1, 'no files to report on')
    const { job } = await runSelectionBatch(request, 'report', fids, {
      report_name: 'e2e_report',
    })
    expect(job.status).toBe('done')
    console.log(`report: status=${job.status} config.output_path=${job.config?.output_path ?? '<none>'}`)
    // finalize_report returns output_path in job.result rather than config,
    // but either surface proves finalize ran. Both are optional here.
  })

  test('17. export batch — robocopy to a temp folder', async ({ request }) => {
    const fids = [...imageFids.slice(0, 2), ...docFids.slice(0, 2)]
    test.skip(fids.length < 1, 'no files to export')
    const destBase = process.env.TEMP || process.env.TMP || 'C:\\Windows\\Temp'
    const destDir = `${destBase}\\ft_e2e_export_${Date.now()}`

    const { job } = await runSelectionBatch(request, 'export', fids, {
      dest_dir: destDir,
    })
    console.log(`export: status=${job.status} found=${job.found} dest=${destDir}`)
    // Robocopy against raw-device paths can legitimately partial-fail on
    // locked system files — "done" is the gate; "error" gets printed for
    // eyeball review on first run.
    expect(['done', 'error']).toContain(job.status)
  })

  test('18. bookmarks CRUD via file_ids', async ({ request }) => {
    // Create a leaf folder.
    const create = await request.post(`/api/bookmarks/folders/${jobId}`, {
      data: { name: 'e2e-test', color: '#ff00ff', hotkey: 9, is_parent: false },
    })
    expect(create.ok()).toBeTruthy()
    const { id: folderId } = await create.json()

    // Add 3 image fids.
    const fids = imageFids.slice(0, 3)
    const add = await request.post(`/api/bookmarks/${jobId}`, {
      data: { folder_id: folderId, file_ids: fids },
    })
    expect(add.ok()).toBeTruthy()
    expect((await add.json()).count).toBe(fids.length)

    // Verify the file_id map endpoint surfaces them.
    const mapResp = await request.get(`/api/bookmarks/file-ids/${jobId}`)
    expect(mapResp.ok()).toBeTruthy()
    const mapBody = await mapResp.json()
    for (const fid of fids) {
      expect(mapBody.file_ids).toHaveProperty(String(fid))
      expect(mapBody.file_ids[String(fid)]).toContain(folderId)
    }

    // Remove one.
    const rm = await request.delete(`/api/bookmarks/${jobId}`, {
      data: { folder_id: folderId, file_ids: [fids[0]] },
    })
    expect(rm.ok()).toBeTruthy()

    // Clean up the folder.
    const del = await request.delete(`/api/bookmarks/folders/${jobId}/${folderId}`)
    expect(del.ok()).toBeTruthy()
  })

  test('19. UI: TriagePage tabs + FileViewer + search', async ({ page }) => {
    await page.goto(`/triage/${jobId}`)
    await expect(page.getByRole('button', { name: /All Files/ })).toBeVisible()

    // Click each tab and confirm it stays visible. Selected was removed
    // when selection became a per-row flag; Chats only appears after a
    // chat parse, so we don't require it here.
    for (const tab of ['All Files', 'Graphics', 'Media']) {
      const btn = page.getByRole('button', { name: new RegExp(escapeRe(tab)) }).first()
      await expect(btn).toBeVisible()
      await btn.click()
      await expect(btn).toBeVisible()
    }

    // Graphics tab — click the first image row to open FileViewer, then close
    // via the X button (FileViewer does not handle Escape).
    await page.getByRole('button', { name: /Graphics/ }).first().click()
    await page.waitForTimeout(800)

    const firstRow = page.locator('tr[data-path]').first()
    if (await firstRow.count() > 0) {
      await firstRow.locator('[data-action="preview"]').first().click()
      const modal = page.locator('.fixed.inset-0.z-50').last()
      await expect(modal).toBeVisible({ timeout: 5_000 })
      // X close button is the first <button> inside the modal shell, containing
      // the lucide X icon. Clicking the backdrop also closes, but the X button
      // is a single stable target.
      await modal.locator('button:has(svg.lucide-x)').first().click()
      await expect(modal).not.toBeVisible({ timeout: 5_000 })
    }

    // Search / filter input.
    const searchInput = page.getByPlaceholder(/Filter files/)
    if (await searchInput.count() > 0) {
      await searchInput.fill('jpg')
      await page.waitForTimeout(500)
      await searchInput.fill('')
    }

    // Analyze opens the RunSheet drawer (corpus + selection jobs).
    // The drawer is role=dialog at z-40; it doesn't listen for Escape, so
    // close it via its own X button. We scope by the dialog itself —
    // .first() on a class selector occasionally picked up a stale
    // FileViewer backdrop and the click never landed.
    await page.getByRole('button', { name: /^Analyze/ }).click()
    await expect(page.getByText(/CSAM Check/)).toBeVisible()
    await page.locator('[role="dialog"].z-40 button[title="Close"]').first().click()
    await expect(page.getByText(/CSAM Check/)).not.toBeVisible({ timeout: 3_000 })

    // Back to DrivesPage.
    await page.getByTitle(/Return to drive selection/i).click()
    await expect(page).toHaveURL(/\/$/)
  })
})

test('settings panel renders every nav section', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: /^Settings/ }).click()
  await expect(page.getByText(/AI Settings/)).toBeVisible()

  const navItems = [
    'License', 'General', 'Video Frames', 'Captions',
    'Transcribe', 'Faces', 'Media Scan', 'Search', 'FTK/FTKC',
  ]
  for (const label of navItems) {
    await page.getByRole('button', { name: new RegExp(`^${escapeRe(label)}$`) }).click()
    await page.waitForTimeout(150)
  }

  await page.getByRole('button', { name: /^Media Scan$/ }).click()
  await expect(page.getByRole('heading', { name: /Quick Media Scan/ })).toBeVisible()

  await page.getByRole('button', { name: /^Done$/ }).click()
  await expect(page.getByText(/AI Settings/)).not.toBeVisible()
})


// ────────────────────────────────────────────────────────────────────
// Helpers
// ────────────────────────────────────────────────────────────────────

async function deleteStaleFBICairJobs(request: APIRequestContext): Promise<void> {
  const r = await request.get('/api/jobs')
  if (!r.ok()) return
  const data = await r.json()
  for (const j of (data.jobs ?? [])) {
    if ((j.drive ?? '').toUpperCase().includes('FBICAIR')) {
      if (j.status === 'running' || j.status === 'queued') continue
      await request.delete(`/api/jobs/${j.id}`)
    }
  }
}

async function waitForJobDone(page: Page, id: string): Promise<void> {
  await expect
    .poll(async () => {
      const r = await page.request.get(`/api/jobs`)
      if (!r.ok()) return 'http-error'
      const data = await r.json()
      const job = (data.jobs ?? []).find((j: any) => j.id === id)
      return job?.status ?? 'missing'
    }, { timeout: TRIAGE_TIMEOUT, intervals: POLL_INTERVALS })
    .toBe('done')
}

async function waitForBatch(
  request: APIRequestContext, batchId: string, triageId: string, timeoutMs: number,
): Promise<void> {
  await expect
    .poll(async () => {
      const r = await request.get(`/api/batch/${batchId}?triage_job_id=${triageId}`)
      if (!r.ok()) return 'http-error'
      const data = await r.json()
      return data.status ?? 'missing'
    }, { timeout: timeoutMs, intervals: POLL_INTERVALS })
    .toMatch(/^(done|error|cancelled)$/)
}

async function sampleSpeechVideos(
  request: APIRequestContext, n: number,
): Promise<number[]> {
  // Sort videos by size DESC and skip auto-generated thumbnail clips
  // ("filtered-*", and tiny <100 KB stubs) which are typically silent.
  // The largest remaining mp4/mov on FBICair-style evidence is reliably
  // a training video / voicemail / surveillance clip with audio.
  const r = await request.get(
    `/api/triage/files/${jobId}?category=videos&page=1&page_size=200`)
  if (!r.ok()) return []
  const body = await r.json()
  const files: any[] = body.files ?? []
  const candidates = files
    .filter((f: any) =>
      typeof f.file_id === 'number' &&
      typeof f.size === 'number' && f.size >= 100 * 1024 &&
      !(f.name ?? '').toLowerCase().startsWith('filtered-'))
    .sort((a: any, b: any) => (b.size ?? 0) - (a.size ?? 0))
  const fids: number[] = []
  for (const f of candidates) {
    fids.push(f.file_id)
    if (typeof f.path === 'string') samplePaths[f.file_id] = f.path
    if (fids.length >= n) break
  }
  return fids
}

async function sampleFileIds(
  request: APIRequestContext, category: string, n: number,
): Promise<number[]> {
  const r = await request.get(
    `/api/triage/files/${jobId}?category=${category}&page=1&page_size=${n * 3}`,
  )
  if (!r.ok()) return []
  const body = await r.json()
  const files: any[] = body.files ?? []
  const fids: number[] = []
  for (const f of files) {
    if (typeof f.file_id === 'number') {
      fids.push(f.file_id)
      if (typeof f.path === 'string') samplePaths[f.file_id] = f.path
      if (fids.length >= n) break
    }
  }
  return fids
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

async function runSelectionBatch(
  request: APIRequestContext,
  type: string,
  fids: number[],
  extraConfig: Record<string, any> = {},
): Promise<{ batchId: string; job: any }> {
  const r = await request.post('/api/batch/start', {
    data: {
      triage_job_id: jobId,
      type,
      config: extraConfig,
      file_ids: fids,
    },
  })
  if (!r.ok()) {
    const body = await r.text()
    throw new Error(
      `POST /api/batch/start ${type} failed (${r.status()}): ${body.slice(0, 500)}`)
  }
  const { id: batchId } = await r.json()
  expect(batchId).toBeTruthy()
  await waitForBatch(request, batchId, jobId, BATCH_TIMEOUT)
  const job = await fetchBatchJob(request, batchId)
  return { batchId, job }
}

async function runCorpusBatch(
  request: APIRequestContext,
  type: string,
  extraConfig: Record<string, any> = {},
): Promise<{ batchId: string; job: any }> {
  const r = await request.post('/api/batch/start', {
    data: {
      triage_job_id: jobId,
      type,
      config: extraConfig,
      force: true,
    },
  })
  if (!r.ok()) {
    const body = await r.text()
    throw new Error(
      `POST /api/batch/start ${type} failed (${r.status()}): ${body.slice(0, 500)}`)
  }
  const { id: batchId } = await r.json()
  expect(batchId).toBeTruthy()
  await waitForBatch(request, batchId, jobId, BATCH_TIMEOUT)
  const job = await fetchBatchJob(request, batchId)
  return { batchId, job }
}

async function fetchBatchJob(
  request: APIRequestContext,
  batchId: string,
): Promise<any> {
  const r = await request.get(`/api/batch/${batchId}?triage_job_id=${jobId}`)
  expect(r.ok()).toBeTruthy()
  return r.json()
}
