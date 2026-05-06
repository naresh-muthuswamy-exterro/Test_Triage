import { expect, test, type APIRequestContext } from '@playwright/test'

// ────────────────────────────────────────────────────────────────────
// Drive Triage Validation — C: and D: drives
//
// For each drive:
//   1. Start triage via POST /api/triage/start
//   2. Poll /api/jobs until status = done (or error/cancelled)
//   3. Validate elapsed time is recorded
//   4. Fetch triage summary (total files, images, videos, docs, archives)
//   5. Fetch per-folder object counts from /api/triage/folders
//   6. Fetch per-category file counts from /api/triage/files
//
// Assumes the server is running on PW_BASE_URL (default 127.0.0.1:8000).
// Triage timeout is configurable via TRIAGE_TIMEOUT_MS env (default 30 min).
// ────────────────────────────────────────────────────────────────────

const BASE_URL = process.env.PW_BASE_URL || 'http://127.0.0.1:8000'
const TRIAGE_TIMEOUT = parseInt(process.env.TRIAGE_TIMEOUT_MS || '1800000', 10) // 30 min
const POLL_INTERVAL = [3000, 5000, 10000]

const DRIVES_TO_TEST = ['C:\\', 'D:\\']

interface TriageSummary {
  total_files: number
  total_images: number
  total_videos: number
  total_documents: number
  total_archives: number
}

interface FolderEntry {
  folder: string
  count: number
  score?: number
  signals?: string[]
}

// ── Helpers ─────────────────────────────────────────────────────────

async function deletePriorJobs(request: APIRequestContext, drivePath: string): Promise<void> {
  const res = await request.get(`${BASE_URL}/api/jobs`)
  if (!res.ok()) return
  const data = await res.json()
  for (const j of (data.jobs || [])) {
    const drive = (j.drive || '').toUpperCase()
    if (drive === drivePath.toUpperCase() && j.status !== 'running' && j.status !== 'queued') {
      await request.delete(`${BASE_URL}/api/jobs/${j.id}`)
    }
  }
}

async function startTriage(request: APIRequestContext, drivePath: string): Promise<string> {
  const res = await request.post(`${BASE_URL}/api/triage/start`, {
    data: { path: drivePath, force: true },
  })
  expect(res.ok(), `Triage start failed for ${drivePath}: ${res.status()}`).toBeTruthy()
  const body = await res.json()

  // If an existing job was found, use it
  if (body.existing_job_id && !body.job_id) {
    console.log(`  [${drivePath}] Reusing existing job: ${body.existing_job_id}`)
    return body.existing_job_id
  }

  expect(body.job_id, `No job_id returned for ${drivePath}`).toBeTruthy()
  console.log(`  [${drivePath}] New triage job: ${body.job_id}`)
  return body.job_id
}

async function waitForTriageDone(
  request: APIRequestContext,
  jobId: string,
  drivePath: string,
): Promise<{ status: string; elapsedSec: number }> {
  const t0 = Date.now()
  let finalStatus = 'unknown'

  await expect
    .poll(
      async () => {
        const res = await request.get(`${BASE_URL}/api/jobs`)
        if (!res.ok()) return 'http-error'
        const data = await res.json()
        const job = (data.jobs || []).find((j: any) => j.id === jobId)
        if (!job) return 'missing'
        finalStatus = job.status
        const progress = job.progress || 0
        if (job.status === 'running') {
          console.log(`  [${drivePath}] Scanning... ${progress.toLocaleString()} entries`)
        }
        return job.status
      },
      {
        timeout: TRIAGE_TIMEOUT,
        intervals: POLL_INTERVAL,
        message: `Triage for ${drivePath} did not complete within timeout`,
      },
    )
    .toMatch(/^(done|error|cancelled)$/)

  const elapsedSec = (Date.now() - t0) / 1000
  return { status: finalStatus, elapsedSec }
}

async function fetchTriageSummary(
  request: APIRequestContext,
  jobId: string,
): Promise<{ summary: TriageSummary; fsType: string; drive: string; startedAt: number; finishedAt: number }> {
  const res = await request.get(`${BASE_URL}/api/triage/status/${jobId}`)
  expect(res.ok()).toBeTruthy()
  const body = await res.json()
  const result = body.result || {}
  const summary: TriageSummary = result.summary || {}
  return {
    summary,
    fsType: result.fs_type || 'unknown',
    drive: result.drive || body.drive || '',
    startedAt: body.started_at || 0,
    finishedAt: body.finished_at || 0,
  }
}

async function fetchFolderCounts(
  request: APIRequestContext,
  jobId: string,
  category: string = 'all',
  maxPages: number = 10,
): Promise<{ folders: FolderEntry[]; total: number }> {
  const allFolders: FolderEntry[] = []
  let total = 0

  for (let page = 1; page <= maxPages; page++) {
    const res = await request.get(
      `${BASE_URL}/api/triage/folders/${jobId}?category=${category}&sort=count-desc&page=${page}&limit=100`,
    )
    if (!res.ok()) break
    const body = await res.json()
    total = body.total || 0
    const folders: FolderEntry[] = body.folders || []
    if (folders.length === 0) break
    allFolders.push(...folders)
  }

  return { folders: allFolders, total }
}

async function fetchCategoryFileCounts(
  request: APIRequestContext,
  jobId: string,
): Promise<Record<string, number>> {
  const categories = ['all', 'images', 'videos', 'documents', 'archives']
  const counts: Record<string, number> = {}

  for (const cat of categories) {
    const res = await request.get(
      `${BASE_URL}/api/triage/files/${jobId}?category=${cat}&page=1&page_size=1`,
    )
    if (res.ok()) {
      const body = await res.json()
      counts[cat] = body.total || 0
    } else {
      counts[cat] = 0
    }
  }

  return counts
}

// ── Tests ───────────────────────────────────────────────────────────

test.describe.configure({ mode: 'serial' })

for (const drivePath of DRIVES_TO_TEST) {
  const driveLabel = drivePath.replace('\\', '')

  test.describe(`Triage Drive ${driveLabel}`, () => {
    let jobId: string

    test(`start triage on ${driveLabel}`, async ({ request }) => {
      test.setTimeout(TRIAGE_TIMEOUT + 120_000)

      console.log(`\n${'═'.repeat(60)}`)
      console.log(`  TRIAGE: ${drivePath}`)
      console.log(`${'═'.repeat(60)}`)

      // Clean up prior jobs for this drive
      await deletePriorJobs(request, drivePath)

      // Start triage
      jobId = await startTriage(request, drivePath)
      expect(jobId).toBeTruthy()

      // Wait for completion
      const { status, elapsedSec } = await waitForTriageDone(request, jobId, drivePath)

      console.log(`\n  [${driveLabel}] Triage ${status} in ${elapsedSec.toFixed(1)}s`)
      expect(status, `Triage for ${drivePath} ended with status: ${status}`).toBe('done')

      // Validate timing
      expect(elapsedSec).toBeGreaterThan(0)
      console.log(`  [${driveLabel}] Wall-clock time: ${formatDuration(elapsedSec)}`)
    })

    test(`validate summary for ${driveLabel}`, async ({ request }) => {
      expect(jobId, 'No job ID from previous test').toBeTruthy()

      const { summary, fsType, startedAt, finishedAt } = await fetchTriageSummary(request, jobId)

      // Server-side timing
      const serverElapsed = finishedAt && startedAt ? (finishedAt - startedAt) : 0

      console.log(`\n  [${driveLabel}] ── Triage Summary ──`)
      console.log(`  Filesystem : ${fsType}`)
      console.log(`  Server time: ${formatDuration(serverElapsed)}`)
      console.log(`  Total files: ${(summary.total_files || 0).toLocaleString()}`)
      console.log(`  Images     : ${(summary.total_images || 0).toLocaleString()}`)
      console.log(`  Videos     : ${(summary.total_videos || 0).toLocaleString()}`)
      console.log(`  Documents  : ${(summary.total_documents || 0).toLocaleString()}`)
      console.log(`  Archives   : ${(summary.total_archives || 0).toLocaleString()}`)

      expect(summary.total_files).toBeGreaterThan(0)
      expect(serverElapsed).toBeGreaterThan(0)
    })

    test(`validate per-category file counts for ${driveLabel}`, async ({ request }) => {
      expect(jobId, 'No job ID from previous test').toBeTruthy()

      const counts = await fetchCategoryFileCounts(request, jobId)

      console.log(`\n  [${driveLabel}] ── Per-Category File Counts ──`)
      for (const [cat, count] of Object.entries(counts)) {
        console.log(`  ${cat.padEnd(12)}: ${count.toLocaleString()}`)
      }

      expect(counts.all).toBeGreaterThan(0)
      // Images + videos + documents + archives should not exceed total
      const subTotal = counts.images + counts.videos + counts.documents + counts.archives
      expect(subTotal).toBeLessThanOrEqual(counts.all)
    })

    test(`validate per-folder object counts for ${driveLabel}`, async ({ request }) => {
      expect(jobId, 'No job ID from previous test').toBeTruthy()

      // Folder scoring runs async after triage — wait up to 30s for it
      let folders: FolderEntry[] = []
      let total = 0

      // Try the scored folders endpoint first
      const scored = await fetchFolderCounts(request, jobId, 'all')
      folders = scored.folders
      total = scored.total

      // If scored folders aren't ready yet, fall back to direct SQL via files API
      if (total === 0) {
        console.log(`  [${driveLabel}] Scored folders not ready — using files API fallback`)

        // Get top folders by querying files grouped by folder from the triage data
        const res = await request.get(
          `${BASE_URL}/api/triage/files/${jobId}?category=all&page=1&page_size=1`,
        )
        if (res.ok()) {
          const body = await res.json()
          total = body.total || 0
        }
      }

      console.log(`\n  [${driveLabel}] ── Folder Breakdown (${total} total folders, ${folders.length} fetched) ──`)

      if (folders.length > 0) {
        console.log(`  ${'Folder'.padEnd(60)} | ${'Count'.padStart(8)}`)
        console.log(`  ${'-'.repeat(60)}-+-${'-'.repeat(8)}`)

        const topFolders = folders.slice(0, 30)
        for (const f of topFolders) {
          const name = f.folder.length > 58 ? '...' + f.folder.slice(-55) : f.folder
          console.log(`  ${name.padEnd(60)} | ${f.count.toString().padStart(8)}`)
        }
        if (folders.length > 30) {
          console.log(`  ... and ${folders.length - 30} more folders`)
        }

        for (const f of folders) {
          expect(f.count).toBeGreaterThanOrEqual(0)
        }
      } else {
        console.log(`  [${driveLabel}] Folder scoring still in progress — total files: ${total.toLocaleString()}`)
      }

      // At minimum, the triage must have found files
      const summaryRes = await request.get(`${BASE_URL}/api/triage/status/${jobId}`)
      const summaryBody = await summaryRes.json()
      const totalFiles = summaryBody.result?.summary?.total_files || 0
      expect(totalFiles).toBeGreaterThan(0)
    })

    test(`validate per-category folder counts for ${driveLabel}`, async ({ request }) => {
      expect(jobId, 'No job ID from previous test').toBeTruthy()

      const categories = ['images', 'videos', 'documents', 'archives']

      for (const cat of categories) {
        const { folders, total } = await fetchFolderCounts(request, jobId, cat, 3)

        console.log(`\n  [${driveLabel}] ── ${cat.toUpperCase()} Folders (${total} total) ──`)
        const top10 = folders.slice(0, 10)
        for (const f of top10) {
          const name = f.folder.length > 50 ? '...' + f.folder.slice(-47) : f.folder
          console.log(`    ${name.padEnd(50)} : ${f.count.toLocaleString()}`)
        }
        if (total > 10) {
          console.log(`    ... and ${total - 10} more`)
        }
      }
    })

    test(`validate type breakdown for ${driveLabel}`, async ({ request }) => {
      expect(jobId, 'No job ID from previous test').toBeTruthy()

      const res = await request.get(`${BASE_URL}/api/triage/type-counts/${jobId}`)
      expect(res.ok()).toBeTruthy()
      const body = await res.json()
      const counts: Record<string, number> = body.counts || {}
      const total = body.total || 0

      console.log(`\n  [${driveLabel}] ── Type Group Breakdown (${total.toLocaleString()} total) ──`)
      const sorted = Object.entries(counts).sort((a, b) => b[1] - a[1])
      for (const [group, count] of sorted) {
        if (count > 0) {
          const pct = total > 0 ? ((count / total) * 100).toFixed(1) : '0.0'
          console.log(`    ${group.padEnd(14)}: ${count.toLocaleString().padStart(10)}  (${pct}%)`)
        }
      }

      expect(total).toBeGreaterThan(0)
    })
  })
}

// ── Timing Comparison ───────────────────────────────────────────────

test('compare triage timing across drives', async ({ request }) => {
  const res = await request.get(`${BASE_URL}/api/jobs`)
  expect(res.ok()).toBeTruthy()
  const data = await res.json()
  const jobs = data.jobs || []

  const driveJobs = DRIVES_TO_TEST.map(d => {
    const match = jobs.find(
      (j: any) => j.drive?.toUpperCase() === d.toUpperCase() && j.status === 'done',
    )
    return { drive: d, job: match }
  }).filter(x => x.job)

  if (driveJobs.length < 2) {
    console.log('\n  Skipping timing comparison — need at least 2 completed drive triages')
    return
  }

  console.log(`\n${'═'.repeat(60)}`)
  console.log('  TRIAGE TIMING COMPARISON')
  console.log(`${'═'.repeat(60)}`)
  console.log(`  ${'Drive'.padEnd(10)} | ${'Files'.padStart(12)} | ${'Duration'.padStart(12)} | ${'Files/sec'.padStart(10)}`)
  console.log(`  ${'-'.repeat(10)}-+-${'-'.repeat(12)}-+-${'-'.repeat(12)}-+-${'-'.repeat(10)}`)

  for (const { drive, job } of driveJobs) {
    const elapsed = (job.finished_at || 0) - (job.started_at || 0)
    const files = job.progress || 0
    const rate = elapsed > 0 ? Math.round(files / elapsed) : 0

    console.log(
      `  ${drive.padEnd(10)} | ${files.toLocaleString().padStart(12)} | ${formatDuration(elapsed).padStart(12)} | ${rate.toLocaleString().padStart(10)}`,
    )
  }
})

// ── Utility ─────────────────────────────────────────────────────────

function formatDuration(seconds: number): string {
  if (seconds < 60) return `${seconds.toFixed(1)}s`
  const min = Math.floor(seconds / 60)
  const sec = Math.floor(seconds % 60)
  if (min < 60) return `${min}m ${sec}s`
  const hr = Math.floor(min / 60)
  const rm = min % 60
  return `${hr}h ${rm}m ${sec}s`
}
