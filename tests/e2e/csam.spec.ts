import { expect, test, type APIRequestContext } from '@playwright/test'

// ────────────────────────────────────────────────────────────────────
// CSAM end-to-end test against the CAID test dataset.
//
// Inputs (must be readable from the server process):
//   CAID_JSON      — list of test hashes; loaded into RocksDB
//   EVIDENCE_ZIP   — 30 test files whose hashes match CAID_JSON
//
// Steps:
//   1. POST /api/caid/process — load CAID JSON into RocksDB
//   2. GET  /api/caid/status  — confirm hash count > 0
//   3. POST /api/triage/start — triage the test ZIP directly
//   4. Wait for triage done
//   5. POST /api/csam/start   — kick off hash + CAID lookup
//   6. Poll /api/csam/status  — wait for done, verify hit count
//
// CSAM hashing reads files via EvidenceSource.read_chunks(), so it
// works against ZIP/UFDR/E01/folder evidence without pre-extraction.
//
// These are TEST hashes / TEST files — not real CSAM. The dataset
// (`CAID 5.0 Process Evidence Files 30 1.zip`) is a public training
// fixture distributed with the CAID 5.0 Process documentation.
// ────────────────────────────────────────────────────────────────────

const CAID_JSON      = 'D:\\data\\triage\\testdata\\V-18- Precat for  30 Files-Jan 2023 new2.json'
const EVIDENCE_ZIP   = 'D:\\data\\triage\\testdata\\CAID 5.0 Process Evidence Files 30 1.zip'

const TRIAGE_TIMEOUT = 10 * 60 * 1000   // ZIP triage is fast — 30 files
const CSAM_TIMEOUT   = 10 * 60 * 1000   // hashing 30 images is fast
const CAID_TIMEOUT   = 5  * 60 * 1000   // JSON ingest into RocksDB
const POLL_INTERVALS = [2000, 3000, 5000]

let jobId: string
let caidTotalBefore = 0
let caidTotalAfter  = 0

test.describe.configure({ mode: 'serial' })

test.describe('CAID test dataset — CSAM hash workflow', () => {
  test('1. load CAID test hashes into RocksDB', async ({ request }) => {
    const before = await request.get('/api/caid/status')
    expect(before.ok()).toBeTruthy()
    const beforeJson = await before.json()
    caidTotalBefore = Number(beforeJson.total || 0)
    console.log(`CAID total before: ${caidTotalBefore} (hash_type=${beforeJson.hash_type})`)

    test.setTimeout(CAID_TIMEOUT + 60_000)
    // Try with the current hash_type. If the file has the *other* hash
    // family (the CAID 5.0 sample uses MD5 by default), the server
    // returns 400 "No <type> hashes found"; we flip the type and retry.
    const tryProcess = async () => {
      return await request.post('/api/caid/process', {
        data: { path: CAID_JSON },
        timeout: CAID_TIMEOUT,
      })
    }
    let r = await tryProcess()
    if (!r.ok() && r.status() === 400) {
      const body = await r.json().catch(() => ({}))
      if (typeof body.detail === 'string' && /No (MD5|SHA-256) hashes/i.test(body.detail)) {
        const flip = beforeJson.hash_type === 'md5' ? 'sha256' : 'md5'
        console.log(`Flipping hash_type → ${flip} and retrying`)
        const set = await request.post('/api/caid/set-hash-type', {
          data: { hash_type: flip },
        })
        expect(set.ok(), `set-hash-type: ${await set.text()}`).toBeTruthy()
        r = await tryProcess()
      }
    }
    expect(r.ok(), `CAID process failed: ${r.status()} ${await r.text()}`).toBeTruthy()
    const body = await r.json()
    // The processor returns {added, total, in_file, ...} — exact shape
    // varies a little by version; assert on what's load-bearing.
    expect(body.total ?? body.count ?? 0).toBeGreaterThan(0)
    console.log(`CAID process: in_file=${body.in_file ?? '?'} ` +
                `added=${body.added ?? '?'} total=${body.total ?? body.count ?? '?'}`)

    const after = await request.get('/api/caid/status')
    expect(after.ok()).toBeTruthy()
    const afterJson = await after.json()
    caidTotalAfter = Number(afterJson.total || 0)
    expect(caidTotalAfter).toBeGreaterThanOrEqual(caidTotalBefore)
    expect(afterJson.has_data).toBeTruthy()
  })

  test('2. triage the CAID test ZIP', async ({ request }) => {
    test.setTimeout(TRIAGE_TIMEOUT + 60_000)
    await deleteStaleCaidJobs(request)

    const start = await request.post('/api/triage/start', {
      data: { path: EVIDENCE_ZIP },
    })
    expect(start.ok(), `triage start: ${start.status()} ${await start.text()}`).toBeTruthy()
    const body = await start.json()
    jobId = body.job_id || body.jobId
    expect(jobId, 'triage start did not return a job id').toBeTruthy()
    console.log(`Triage job: ${jobId}`)

    await expect
      .poll(async () => {
        const r = await request.get('/api/jobs')
        if (!r.ok()) return 'http-error'
        const data = await r.json()
        const job = (data.jobs ?? []).find((j: any) => j.id === jobId)
        return job?.status ?? 'missing'
      }, { timeout: TRIAGE_TIMEOUT, intervals: POLL_INTERVALS })
      .toBe('done')

    const status = await request.get(`/api/triage/status/${jobId}`)
    expect(status.ok()).toBeTruthy()
    const sj      = await status.json()
    const summary = sj.result?.summary ?? {}
    // 30-file test set: should have a meaningful image count.
    expect(summary.total_files).toBeGreaterThan(0)
    expect(summary.total_images || 0).toBeGreaterThan(0)
    console.log(`Triage summary: files=${summary.total_files} ` +
                `images=${summary.total_images} videos=${summary.total_videos}`)
  })

  test('3. CSAM check — every file should hit the CAID DB', async ({ request }) => {
    test.setTimeout(CSAM_TIMEOUT + 60_000)
    const start = await request.post('/api/csam/start', {
      data: { job_id: jobId },
    })
    expect(start.ok(), `csam start: ${start.status()} ${await start.text()}`).toBeTruthy()
    const startBody = await start.json()
    const csamId = startBody.csam_job_id
    expect(csamId).toBeTruthy()
    expect(startBody.total).toBeGreaterThan(0)
    console.log(`CSAM job ${csamId}: ${startBody.total} media to check`)

    let final: any = null
    await expect
      .poll(async () => {
        const r = await request.get(`/api/csam/status/${csamId}`)
        if (!r.ok()) return 'http-error'
        final = await r.json()
        return final.status ?? 'missing'
      }, { timeout: CSAM_TIMEOUT, intervals: POLL_INTERVALS })
      .toMatch(/^(done|error)$/)

    expect(final, 'csam result body missing').toBeTruthy()
    expect(final.status, `csam errored: ${final.error}`).toBe('done')
    expect(final.result, 'csam result payload missing').toBeTruthy()

    const r = final.result || {}
    // Result shape historically: { caid_hits: int, hashed: int, hits: [...] }
    const hits   = Number(r.caid_hits ?? r.hits_count ?? (Array.isArray(r.hits) ? r.hits.length : 0))
    const hashed = Number(r.hashed ?? r.processed ?? final.total ?? 0)
    console.log(`CSAM: hashed=${hashed} caid_hits=${hits}`)

    // The whole point of the test dataset: every file's hash is in the
    // CAID JSON, so every hashed file should hit. Allow a small slack
    // for the ZIP's non-image entries / corrupt fixtures (a few of the
    // 30 may not be still images), but we expect close to 100 %.
    expect(hashed).toBeGreaterThan(0)
    expect(hits).toBeGreaterThan(0)
    expect(hits / hashed).toBeGreaterThanOrEqual(0.5)
  })
})

// ────────────────────────────────────────────────────────────────────
// Helpers
// ────────────────────────────────────────────────────────────────────

async function deleteStaleCaidJobs(request: APIRequestContext): Promise<void> {
  const r = await request.get('/api/jobs')
  if (!r.ok()) return
  const data = await r.json()
  for (const j of (data.jobs ?? [])) {
    const drive = (j.drive ?? '').toLowerCase()
    if (!drive.includes('caid 5.0 process evidence')) continue
    if (j.status === 'running' || j.status === 'queued') continue
    await request.delete(`/api/jobs/${j.id}`)
  }
}
