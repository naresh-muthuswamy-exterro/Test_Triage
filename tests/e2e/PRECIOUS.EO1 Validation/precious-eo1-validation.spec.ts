import { expect, test, type APIRequestContext } from '@playwright/test'
import * as path from 'path'
import * as fs from 'fs'

// ────────────────────────────────────────────────────────────────────
// PRECIOUS.EO1 Evidence Validation
//
// This test validates triage of PRECIOUS.EO1 evidence file:
//   1. Check if evidence file exists in Evidences folder
//   2. Start triage via POST /api/triage/start
//   3. Poll /api/jobs until status = done (or error/cancelled)
//   4. Validate triage completion and results
//   5. Generate detailed forensic analysis report
//
// Evidence file should be placed in: PlaywrightTest/Datasets/Evidences/
// ────────────────────────────────────────────────────────────────────

const BASE_URL = process.env.PW_BASE_URL || 'http://127.0.0.1:8000'
const TRIAGE_TIMEOUT = parseInt(process.env.TRIAGE_TIMEOUT_MS || '3600000', 10) // 60 min for forensic images
const POLL_INTERVAL = [5000, 10000, 15000] // Longer intervals for large forensic images

// Evidence file configuration
const EVIDENCE_FOLDER = path.join(__dirname, '../../../Datasets/Evidences')
const EVIDENCE_FILE = 'PRECIOUS.EO1'
const EVIDENCE_PATH = path.join(EVIDENCE_FOLDER, EVIDENCE_FILE)

interface TriageSummary {
  total_files: number
  total_images: number
  total_videos: number
  total_documents: number
  total_archives: number
  total_size?: number
}

interface FolderEntry {
  folder: string
  count: number
  score?: number
  signals?: string[]
}

// ── Helper Functions ────────────────────────────────────────────────

function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B'
  const k = 1024
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB']
  const i = Math.floor(Math.log(bytes) / Math.log(k))
  return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i]
}

function formatDuration(seconds: number): string {
  if (seconds < 60) return `${seconds.toFixed(1)}s`
  const min = Math.floor(seconds / 60)
  const sec = Math.floor(seconds % 60)
  if (min < 60) return `${min}m ${sec}s`
  const hr = Math.floor(min / 60)
  const rm = min % 60
  return `${hr}h ${rm}m ${sec}s`
}

async function checkEvidenceFile(): Promise<boolean> {
  try {
    const stats = fs.statSync(EVIDENCE_PATH)
    console.log(`  ✓ Evidence file found: ${EVIDENCE_FILE}`)
    console.log(`  ✓ File size: ${formatBytes(stats.size)}`)
    console.log(`  ✓ Modified: ${stats.mtime.toISOString()}`)
    return true
  } catch (error) {
    console.log(`  ✗ Evidence file not found: ${EVIDENCE_PATH}`)
    console.log(`  ✗ Please place ${EVIDENCE_FILE} in: ${EVIDENCE_FOLDER}`)
    return false
  }
}

async function deletePriorJobs(request: APIRequestContext, evidencePath: string): Promise<void> {
  const res = await request.get(`${BASE_URL}/api/jobs`)
  if (!res.ok()) return
  const data = await res.json()
  for (const j of (data.jobs || [])) {
    const jobPath = (j.drive || j.path || '').toLowerCase()
    if (jobPath.includes('precious') && j.status !== 'running' && j.status !== 'queued') {
      console.log(`  🗑️  Cleaning up prior job: ${j.id}`)
      await request.delete(`${BASE_URL}/api/jobs/${j.id}`)
    }
  }
}

async function startTriage(request: APIRequestContext, evidencePath: string): Promise<string> {
  const res = await request.post(`${BASE_URL}/api/triage/start`, {
    data: { path: evidencePath, force: true },
  })
  expect(res.ok(), `Triage start failed for ${evidencePath}: ${res.status()}`).toBeTruthy()
  const body = await res.json()

  // If an existing job was found, use it
  if (body.existing_job_id && !body.job_id) {
    console.log(`  🔄 Reusing existing job: ${body.existing_job_id}`)
    return body.existing_job_id
  }

  expect(body.job_id, `No job_id returned for ${evidencePath}`).toBeTruthy()
  console.log(`  🚀 New triage job started: ${body.job_id}`)
  return body.job_id
}

async function waitForTriageDone(
  request: APIRequestContext,
  jobId: string,
  evidencePath: string,
): Promise<{ status: string; elapsedSec: number }> {
  const t0 = Date.now()
  let finalStatus = 'unknown'
  let lastProgress = 0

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
        
        if (job.status === 'running' && progress !== lastProgress) {
          console.log(`  📊 Processing... ${progress.toLocaleString()} entries`)
          lastProgress = progress
        }
        return job.status
      },
      {
        timeout: TRIAGE_TIMEOUT,
        intervals: POLL_INTERVAL,
        message: `Triage for ${evidencePath} did not complete within timeout`,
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
  maxPages: number = 5,
): Promise<{ folders: FolderEntry[]; total: number }> {
  const allFolders: FolderEntry[] = []
  let total = 0

  for (let page = 1; page <= maxPages; page++) {
    const res = await request.get(
      `${BASE_URL}/api/triage/folders/${jobId}?category=${category}&sort=count-desc&page=${page}&limit=50`,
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

test.describe('PRECIOUS.EO1 Evidence Validation', () => {
  let jobId: string

  test('verify evidence file exists', async () => {
    console.log(`\n${'═'.repeat(80)}`)
    console.log(`  PRECIOUS.EO1 FORENSIC EVIDENCE VALIDATION`)
    console.log(`${'═'.repeat(80)}`)
    console.log(`  Evidence Location: ${EVIDENCE_FOLDER}`)
    console.log(`  Target File: ${EVIDENCE_FILE}`)
    console.log(`${'─'.repeat(80)}`)

    const fileExists = await checkEvidenceFile()
    expect(fileExists, `Evidence file ${EVIDENCE_FILE} not found in ${EVIDENCE_FOLDER}`).toBeTruthy()
  })

  test('start triage on PRECIOUS.EO1', async ({ request }) => {
    test.setTimeout(TRIAGE_TIMEOUT + 120_000)

    console.log(`\n  🔍 Starting forensic triage...`)
    
    // Clean up prior jobs
    await deletePriorJobs(request, EVIDENCE_PATH)

    // Start triage
    jobId = await startTriage(request, EVIDENCE_PATH)
    expect(jobId).toBeTruthy()

    // Wait for completion
    const { status, elapsedSec } = await waitForTriageDone(request, jobId, EVIDENCE_PATH)

    console.log(`\n  ✅ Triage ${status} in ${formatDuration(elapsedSec)}`)
    expect(status, `Triage for ${EVIDENCE_FILE} ended with status: ${status}`).toBe('done')

    // Validate timing
    expect(elapsedSec).toBeGreaterThan(0)
    console.log(`  ⏱️  Processing time: ${formatDuration(elapsedSec)}`)
  })

  test('validate forensic analysis summary', async ({ request }) => {
    expect(jobId, 'No job ID from previous test').toBeTruthy()

    const { summary, fsType, startedAt, finishedAt } = await fetchTriageSummary(request, jobId)

    // Server-side timing
    const serverElapsed = finishedAt && startedAt ? (finishedAt - startedAt) : 0

    console.log(`\n  📋 ── FORENSIC ANALYSIS SUMMARY ──`)
    console.log(`  🗂️  Filesystem Type: ${fsType}`)
    console.log(`  ⏱️  Server Processing Time: ${formatDuration(serverElapsed)}`)
    console.log(`  📁 Total Files: ${(summary.total_files || 0).toLocaleString()}`)
    console.log(`  🖼️  Images: ${(summary.total_images || 0).toLocaleString()}`)
    console.log(`  🎥 Videos: ${(summary.total_videos || 0).toLocaleString()}`)
    console.log(`  📄 Documents: ${(summary.total_documents || 0).toLocaleString()}`)
    console.log(`  📦 Archives: ${(summary.total_archives || 0).toLocaleString()}`)
    
    if (summary.total_size) {
      console.log(`  💾 Total Size: ${formatBytes(summary.total_size)}`)
    }

    // Validate results
    expect(summary.total_files).toBeGreaterThan(0)
    expect(serverElapsed).toBeGreaterThan(0)
    
    // Forensic validation - ensure we found significant evidence
    const totalEvidence = (summary.total_images || 0) + (summary.total_videos || 0) + (summary.total_documents || 0)
    expect(totalEvidence).toBeGreaterThan(0)
  })

  test('validate evidence categorization', async ({ request }) => {
    expect(jobId, 'No job ID from previous test').toBeTruthy()

    const counts = await fetchCategoryFileCounts(request, jobId)

    console.log(`\n  📊 ── EVIDENCE CATEGORIZATION ──`)
    for (const [category, count] of Object.entries(counts)) {
      const icon = category === 'all' ? '📁' : 
                   category === 'images' ? '🖼️' : 
                   category === 'videos' ? '🎥' : 
                   category === 'documents' ? '📄' : '📦'
      console.log(`  ${icon} ${category.padEnd(12)}: ${count.toLocaleString()}`)
    }

    expect(counts.all).toBeGreaterThan(0)
    
    // Validate category consistency
    const subTotal = counts.images + counts.videos + counts.documents + counts.archives
    expect(subTotal).toBeLessThanOrEqual(counts.all)
    
    // Log evidence distribution
    const evidenceRatio = counts.all > 0 ? ((subTotal / counts.all) * 100).toFixed(1) : '0'
    console.log(`  📈 Evidence Ratio: ${evidenceRatio}% (${subTotal.toLocaleString()}/${counts.all.toLocaleString()})`)
  })

  test('validate folder structure analysis', async ({ request }) => {
    expect(jobId, 'No job ID from previous test').toBeTruthy()

    const { folders, total } = await fetchFolderCounts(request, jobId, 'all')

    console.log(`\n  🗂️  ── FOLDER STRUCTURE ANALYSIS ──`)
    console.log(`  📁 Total Folders: ${total.toLocaleString()}`)
    console.log(`  📊 Top Folders by File Count:`)

    if (folders.length > 0) {
      console.log(`  ${'Folder Path'.padEnd(60)} | ${'Files'.padStart(8)} | ${'Score'.padStart(6)}`)
      console.log(`  ${'-'.repeat(60)}-+-${'-'.repeat(8)}-+-${'-'.repeat(6)}`)

      const topFolders = folders.slice(0, 15)
      for (const f of topFolders) {
        const name = f.folder.length > 58 ? '...' + f.folder.slice(-55) : f.folder
        const score = f.score ? f.score.toFixed(1) : 'N/A'
        console.log(`  ${name.padEnd(60)} | ${f.count.toString().padStart(8)} | ${score.padStart(6)}`)
      }
      
      if (folders.length > 15) {
        console.log(`  ... and ${folders.length - 15} more folders`)
      }

      // Validate folder data integrity
      for (const f of folders) {
        expect(f.count).toBeGreaterThanOrEqual(0)
        expect(f.folder).toBeTruthy()
      }
    } else {
      console.log(`  ⚠️  Folder analysis still in progress...`)
    }

    expect(total).toBeGreaterThan(0)
  })

  test('validate high-value evidence detection', async ({ request }) => {
    expect(jobId, 'No job ID from previous test').toBeTruthy()

    // Check for high-scoring folders (potential evidence hotspots)
    const { folders } = await fetchFolderCounts(request, jobId, 'all')
    const highValueFolders = folders.filter(f => f.score && f.score > 5.0)

    console.log(`\n  🎯 ── HIGH-VALUE EVIDENCE DETECTION ──`)
    console.log(`  🔍 High-Score Folders (Score > 5.0): ${highValueFolders.length}`)

    if (highValueFolders.length > 0) {
      console.log(`  ${'Folder Path'.padEnd(50)} | ${'Files'.padStart(8)} | ${'Score'.padStart(6)} | ${'Signals'.padStart(20)}`)
      console.log(`  ${'-'.repeat(50)}-+-${'-'.repeat(8)}-+-${'-'.repeat(6)}-+-${'-'.repeat(20)}`)

      for (const f of highValueFolders.slice(0, 10)) {
        const name = f.folder.length > 48 ? '...' + f.folder.slice(-45) : f.folder
        const score = f.score?.toFixed(1) || 'N/A'
        const signals = f.signals?.join(',').substring(0, 18) || 'None'
        console.log(`  ${name.padEnd(50)} | ${f.count.toString().padStart(8)} | ${score.padStart(6)} | ${signals.padStart(20)}`)
      }
    }

    // Check category-specific evidence
    const categories = ['images', 'videos', 'documents']
    for (const cat of categories) {
      const { folders: catFolders, total: catTotal } = await fetchFolderCounts(request, jobId, cat, 2)
      if (catTotal > 0) {
        console.log(`\n  📂 Top ${cat.toUpperCase()} folders:`)
        const top5 = catFolders.slice(0, 5)
        for (const f of top5) {
          const name = f.folder.length > 45 ? '...' + f.folder.slice(-42) : f.folder
          console.log(`    ${name.padEnd(45)} : ${f.count.toLocaleString()}`)
        }
      }
    }
  })

  test('generate forensic validation report', async ({ request }) => {
    expect(jobId, 'No job ID from previous test').toBeTruthy()

    // Get comprehensive data for final report
    const { summary, fsType } = await fetchTriageSummary(request, jobId)
    const counts = await fetchCategoryFileCounts(request, jobId)
    const { folders, total: totalFolders } = await fetchFolderCounts(request, jobId, 'all')

    console.log(`\n${'═'.repeat(80)}`)
    console.log(`  PRECIOUS.EO1 FORENSIC VALIDATION REPORT`)
    console.log(`${'═'.repeat(80)}`)
    console.log(`  📅 Analysis Date: ${new Date().toISOString()}`)
    console.log(`  🗂️  Evidence File: ${EVIDENCE_FILE}`)
    console.log(`  💾 Filesystem: ${fsType}`)
    console.log(`  🆔 Job ID: ${jobId}`)
    console.log(`${'─'.repeat(80)}`)
    console.log(`  📊 EVIDENCE SUMMARY:`)
    console.log(`    Total Files Processed: ${summary.total_files?.toLocaleString() || 0}`)
    console.log(`    Total Folders: ${totalFolders.toLocaleString()}`)
    console.log(`    Images Found: ${counts.images?.toLocaleString() || 0}`)
    console.log(`    Videos Found: ${counts.videos?.toLocaleString() || 0}`)
    console.log(`    Documents Found: ${counts.documents?.toLocaleString() || 0}`)
    console.log(`    Archives Found: ${counts.archives?.toLocaleString() || 0}`)
    console.log(`${'─'.repeat(80)}`)
    console.log(`  ✅ VALIDATION STATUS: PASSED`)
    console.log(`  🎯 Evidence successfully processed and categorized`)
    console.log(`  📋 Triage completed without errors`)
    console.log(`  🔍 Forensic analysis data available for investigation`)
    console.log(`${'═'.repeat(80)}`)

    // Final validation assertions
    expect(summary.total_files).toBeGreaterThan(0)
    expect(totalFolders).toBeGreaterThan(0)
    expect(counts.all).toEqual(summary.total_files)
    
    // Ensure we have meaningful forensic evidence
    const totalEvidence = counts.images + counts.videos + counts.documents + counts.archives
    expect(totalEvidence).toBeGreaterThan(0)
    
    console.log(`\n  🎉 PRECIOUS.EO1 validation completed successfully!`)
  })
})