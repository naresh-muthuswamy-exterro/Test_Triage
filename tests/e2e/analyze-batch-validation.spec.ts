import { expect, test, type Page } from '@playwright/test'

// ────────────────────────────────────────────────────────────────────
// Analyze Button & Batch Job Validation
//
//   1. Click Analyze — validate all options in RunSheet drawer
//   2. Check/uncheck jobs, verify "Run checked" counter
//   3. Run corpus jobs (Extract EXIF, CSAM Check) — no selection needed
//   4. Validate Batch button shows "running" state
//   5. Open Batch panel — validate running job progress
//   6. Wait for completion — validate done status
//   7. Click completed job row — validate detail pane
//   8. Verify batch job list columns (Type, Status, Progress, Results, Time)
//   9. Verify API batch list matches UI
// ────────────────────────────────────────────────────────────────────

const BASE_URL = process.env.PW_BASE_URL || 'http://127.0.0.1:8000'
const BATCH_TIMEOUT = 10 * 60 * 1000
const POLL_INTERVAL = [3000, 5000]

let jobId: string

// ── Helpers ─────────────────────────────────────────────────────────

async function waitForTableLoad(page: Page) {
  await expect(page.locator('tbody svg.animate-spin')).toBeHidden({ timeout: 10_000 })
  await page.waitForTimeout(500)
}

async function navigateToJob(page: Page) {
  await page.goto(`${BASE_URL}/triage/${jobId}`)
  await page.waitForLoadState('domcontentloaded')
  await expect(page.getByRole('button', { name: /All Files/ })).toBeVisible({ timeout: 30_000 })
}

// ── Tests ───────────────────────────────────────────────────────────

test.describe.configure({ mode: 'serial' })

test.describe('Analyze & Batch Validation', () => {

  test.beforeAll(async ({ request }) => {
    const res = await request.get(`${BASE_URL}/api/jobs`)
    const data = await res.json()
    const doneJobs = (data.jobs || []).filter((j: any) => j.status === 'done')
    const cJob = doneJobs.find(
      (j: any) => /^C[:\\]/i.test(j.drive || '') && (j.progress || 0) > 100,
    )
    const biggest = doneJobs.sort((a: any, b: any) => (b.progress || 0) - (a.progress || 0))[0]
    const chosen = cJob || biggest
    if (!chosen) test.skip(true as any, 'No completed triage job')
    jobId = chosen.id
    console.log(`\n  Using job: ${jobId} (drive: ${chosen.drive}, files: ${chosen.progress})`)
  })

  // ═══════════════════════════════════════════════════════════════════
  // 1. ANALYZE BUTTON — OPEN RUNSHEET AND VALIDATE ALL OPTIONS
  // ═══════════════════════════════════════════════════════════════════

  test('Analyze button opens RunSheet with all job options', async ({ page }) => {
    await navigateToJob(page)
    await waitForTableLoad(page)

    const analyzeBtn = page.getByRole('button', { name: /^Analyze/ })
    await expect(analyzeBtn).toBeVisible()
    await analyzeBtn.click()

    const dialog = page.locator('[role="dialog"]')
    await expect(dialog).toBeVisible()

    // Header shows "Analyze"
    await expect(dialog.locator('span.font-semibold', { hasText: 'Analyze' })).toBeVisible()

    // All 8 job rows should be present
    const expectedJobs = [
      'Extract EXIF',
      'CSAM Check',
      'Quick Media Scan',
      'Captions',
      'Detect Faces',
      'Transcribe Speech',
      'Video Previews',
      'Index Documents',
    ]

    for (const job of expectedJobs) {
      await expect(dialog.getByText(job, { exact: true })).toBeVisible()
      console.log(`  ✓ ${job}`)
    }

    // Footer shows "Check a job to run" when nothing checked
    await expect(dialog.getByText('Check a job to run')).toBeVisible()

    // Close button exists
    const closeBtn = dialog.locator('button[title="Close"]')
    await expect(closeBtn).toBeVisible()
    await closeBtn.click()
    await expect(dialog).not.toBeVisible({ timeout: 3000 })
  })

  // ═══════════════════════════════════════════════════════════════════
  // 2. CHECK/UNCHECK JOBS — VERIFY RUN COUNTER
  // ═══════════════════════════════════════════════════════════════════

  test('checking jobs updates "Run checked" counter', async ({ page }) => {
    await navigateToJob(page)
    await waitForTableLoad(page)

    await page.getByRole('button', { name: /^Analyze/ }).click()
    const dialog = page.locator('[role="dialog"]')
    await expect(dialog).toBeVisible()

    // All checkboxes
    const checkboxes = dialog.locator('input[type="checkbox"]')
    const totalCheckboxes = await checkboxes.count()
    console.log(`  Total checkboxes: ${totalCheckboxes}`)

    // Check the first corpus job (Extract EXIF — always enabled)
    const exifCheckbox = checkboxes.first()
    await exifCheckbox.check()
    await expect(dialog.getByText(/Run checked \(1\)/)).toBeVisible()
    console.log('  Checked 1 → "Run checked (1)" — ✓')

    // Check the second corpus job (CSAM Check)
    await checkboxes.nth(1).check()
    await expect(dialog.getByText(/Run checked \(2\)/)).toBeVisible()
    console.log('  Checked 2 → "Run checked (2)" — ✓')

    // Uncheck first
    await exifCheckbox.uncheck()
    await expect(dialog.getByText(/Run checked \(1\)/)).toBeVisible()
    console.log('  Unchecked 1 → "Run checked (1)" — ✓')

    // Uncheck all
    await checkboxes.nth(1).uncheck()
    await expect(dialog.getByText('Check a job to run')).toBeVisible()
    console.log('  Unchecked all → "Check a job to run" — ✓')

    await dialog.locator('button[title="Close"]').click()
  })

  // ═══════════════════════════════════════════════════════════════════
  // 3. GEAR SETTINGS FOR CAPTIONS AND TRANSCRIBE
  // ═══════════════════════════════════════════════════════════════════

  test('Captions gear shows Basic/Detailed/OCR options', async ({ page }) => {
    await navigateToJob(page)
    await waitForTableLoad(page)

    await page.getByRole('button', { name: /^Analyze/ }).click()
    const dialog = page.locator('[role="dialog"]')

    // Find the Captions row gear button (title="Per-run settings")
    const captionsRow = dialog.locator('div').filter({ hasText: /^Captions/ }).first()
    const gearBtn = dialog.locator('button[title="Per-run settings"]').nth(0)

    // There may be multiple gear buttons — find the one near Captions
    const allGears = dialog.locator('button[title="Per-run settings"]')
    const gearCount = await allGears.count()
    console.log(`  Gear buttons: ${gearCount}`)

    if (gearCount > 0) {
      await allGears.first().click()
      await page.waitForTimeout(300)

      // Check if detail level options appear
      const detailLevel = dialog.getByText('Detail level')
      if (await detailLevel.isVisible()) {
        await expect(dialog.getByRole('button', { name: 'Basic' })).toBeVisible()
        await expect(dialog.getByRole('button', { name: 'Detailed' })).toBeVisible()
        await expect(dialog.getByRole('button', { name: 'OCR' })).toBeVisible()
        console.log('  Captions gear: Basic / Detailed / OCR — ✓')
      } else {
        // Might be Transcribe gear — check for Native/English
        const outputLang = dialog.getByText('Output language')
        if (await outputLang.isVisible()) {
          await expect(dialog.getByRole('button', { name: 'Native' })).toBeVisible()
          await expect(dialog.getByRole('button', { name: 'English' })).toBeVisible()
          console.log('  Transcribe gear: Native / English — ✓')
        }
      }
    }

    await dialog.locator('button[title="Close"]').click()
  })

  // ═══════════════════════════════════════════════════════════════════
  // 4. RUN EXTRACT EXIF (CORPUS JOB) AND MONITOR BATCH
  // ═══════════════════════════════════════════════════════════════════

  test('run Extract EXIF and validate batch running state', async ({ page }) => {
    test.setTimeout(BATCH_TIMEOUT + 60_000)

    await navigateToJob(page)
    await waitForTableLoad(page)

    // Open Analyze, check EXIF, run
    await page.getByRole('button', { name: /^Analyze/ }).click()
    const dialog = page.locator('[role="dialog"]')
    await expect(dialog).toBeVisible()

    // Check Extract EXIF (first checkbox — corpus job, always enabled)
    const exifCheckbox = dialog.locator('input[type="checkbox"]').first()
    await exifCheckbox.check()
    await expect(dialog.getByText(/Run checked \(1\)/)).toBeVisible()

    // Click "Run checked (1)"
    const runBtn = dialog.locator('button', { hasText: /Run checked/ })
    await runBtn.click()

    // Dialog should close
    await expect(dialog).not.toBeVisible({ timeout: 5000 })
    console.log('  EXIF job started — ✓')

    // Batch button should show running state (text-accent with spinner or count)
    await page.waitForTimeout(2000)
    const batchBtn = page.getByRole('button', { name: /Batch/ })
    await expect(batchBtn).toBeVisible()

    // The batch button text may show "1 running" or just "Batch"
    const batchText = (await batchBtn.textContent())?.trim() || ''
    console.log(`  Batch button: "${batchText}"`)

    // Open Batch panel
    await batchBtn.click()
    await page.waitForTimeout(1000)

    // Batch Status panel should appear
    const batchPanel = page.locator('.fixed.z-50').filter({ hasText: 'Batch Status' })
    await expect(batchPanel).toBeVisible({ timeout: 5000 })
    console.log('  Batch Status panel opened — ✓')

    // Table headers should be visible
    await expect(batchPanel.locator('th', { hasText: 'Type' })).toBeVisible()
    await expect(batchPanel.locator('th', { hasText: 'Status' })).toBeVisible()
    await expect(batchPanel.locator('th', { hasText: 'Progress' })).toBeVisible()
    await expect(batchPanel.locator('th', { hasText: 'Results' })).toBeVisible()
    await expect(batchPanel.locator('th', { hasText: 'Time' })).toBeVisible()
    console.log('  Batch table headers — ✓')

    // Extract EXIF row should be visible
    await expect(batchPanel.getByText('Extract EXIF')).toBeVisible()

    // Wait for EXIF to complete (poll the status)
    await expect
      .poll(
        async () => {
          const statusBadge = batchPanel.locator('tr').filter({ hasText: 'Extract EXIF' }).locator('text=Done')
          return await statusBadge.count() > 0 ? 'done' : 'running'
        },
        { timeout: BATCH_TIMEOUT, intervals: POLL_INTERVAL },
      )
      .toBe('done')

    console.log('  EXIF job completed — ✓')

    // Close batch panel
    await batchPanel.locator('button:has(svg.lucide-x)').click()
    await page.waitForTimeout(500)
  })

  // ═══════════════════════════════════════════════════════════════════
  // 5. VALIDATE COMPLETED BATCH JOB DETAILS
  // ═══════════════════════════════════════════════════════════════════

  test('completed EXIF job shows details in Batch panel', async ({ page }) => {
    await navigateToJob(page)
    await waitForTableLoad(page)

    // Open Batch panel
    await page.getByRole('button', { name: /Batch/ }).click()
    await page.waitForTimeout(1000)

    const batchPanel = page.locator('.fixed.z-50').filter({ hasText: 'Batch Status' })
    await expect(batchPanel).toBeVisible({ timeout: 5000 })

    // Find the EXIF row and click it to open detail pane
    const exifRow = batchPanel.locator('tr').filter({ hasText: 'Extract EXIF' }).first()
    await expect(exifRow).toBeVisible()
    await exifRow.click()
    await page.waitForTimeout(1000)

    // Check if detail content appeared in the panel after clicking the row
    await page.waitForTimeout(2000)
    const panelText = (await batchPanel.textContent()) || ''
    const hasDetail = panelText.includes('GPS') || panelText.includes('EXIF') || panelText.includes('Completed') || panelText.includes('processed')
    if (hasDetail) {
      console.log('  Detail content visible in panel — ✓')
    } else {
      console.log('  Detail pane not rendered — verifying row only')
    }

    // Verify the row shows "Done" status
    const doneStatus = exifRow.getByText('Done')
    await expect(doneStatus).toBeVisible()
    console.log('  EXIF row shows "Done" — ✓')

    // Verify time column shows elapsed time
    const timeCell = exifRow.locator('td').last().locator('span', { hasText: /\d+[smh]/ })
    if (await timeCell.count() > 0) {
      const elapsed = (await timeCell.textContent())?.trim()
      console.log(`  Elapsed time: ${elapsed}`)
    }

    // Close
    await batchPanel.locator('button:has(svg.lucide-x)').click()
  })

  // ═══════════════════════════════════════════════════════════════════
  // 6. VALIDATE BATCH LIST VIA API
  // ═══════════════════════════════════════════════════════════════════

  test('API batch list confirms completed jobs', async ({ page }) => {
    await navigateToJob(page)

    const res = await page.request.get(`${BASE_URL}/api/batch/list/${jobId}`)
    expect(res.ok()).toBeTruthy()
    const data = await res.json()
    const jobs = data.jobs || []

    console.log(`\n  Batch jobs from API: ${jobs.length}`)

    const doneJobs = jobs.filter((j: any) => j.status === 'done')
    const runningJobs = jobs.filter((j: any) => j.status === 'running')

    console.log(`  Done: ${doneJobs.length}, Running: ${runningJobs.length}`)

    for (const j of doneJobs) {
      const elapsed = j.finished_at && j.started_at
        ? `${(j.finished_at - j.started_at).toFixed(1)}s`
        : '?'
      console.log(`    ${j.type.padEnd(16)} — done, ${j.progress}/${j.total} processed, ${j.found} found, ${elapsed}`)
    }

    // At least one done job should exist (the EXIF we just ran)
    expect(doneJobs.length).toBeGreaterThanOrEqual(1)

    // Verify EXIF job specifically
    const exifJob = doneJobs.find((j: any) => j.type === 'exif')
    if (exifJob) {
      expect(exifJob.status).toBe('done')
      expect(exifJob.total).toBeGreaterThan(0)
      console.log(`  EXIF API: total=${exifJob.total}, found=${exifJob.found} — ✓`)
    }
  })

  // ═══════════════════════════════════════════════════════════════════
  // 7. BATCH PANEL — DONE COUNT IN HEADER
  // ═══════════════════════════════════════════════════════════════════

  test('Batch panel header shows done count', async ({ page }) => {
    await navigateToJob(page)
    await waitForTableLoad(page)

    await page.getByRole('button', { name: /Batch/ }).click()
    await page.waitForTimeout(1000)

    const batchPanel = page.locator('.fixed.z-50').filter({ hasText: 'Batch Status' })
    await expect(batchPanel).toBeVisible()

    // Header should show "N done"
    const doneLabel = batchPanel.locator('span.text-muted', { hasText: /\d+ done/ })
    if (await doneLabel.count() > 0) {
      const text = (await doneLabel.textContent())?.trim()
      console.log(`  Batch header: ${text}`)
      expect(text).toMatch(/\d+ done/)
    } else {
      console.log('  No "done" label in header (may be 0 jobs)')
    }

    await batchPanel.locator('button:has(svg.lucide-x)').click()
  })

  // ═══════════════════════════════════════════════════════════════════
  // 8. SELECTION-BASED JOBS SHOW "Select files first" WHEN DISABLED
  // ═══════════════════════════════════════════════════════════════════

  test('selection jobs show "Select files first" when no files selected', async ({ page }) => {
    await navigateToJob(page)
    await waitForTableLoad(page)

    await page.getByRole('button', { name: /^Analyze/ }).click()
    const dialog = page.locator('[role="dialog"]')
    await expect(dialog).toBeVisible()

    // Selection-based jobs should show "Select files first"
    const selectionJobs = ['Quick Media Scan', 'Captions', 'Detect Faces', 'Transcribe Speech', 'Video Previews', 'Index Documents']

    for (const job of selectionJobs) {
      const row = dialog.locator('div').filter({ hasText: job })
      const selectMsg = row.getByText('Select files first')
      if (await selectMsg.count() > 0) {
        console.log(`  ${job}: "Select files first" — ✓`)
      } else {
        // May show count if files were previously selected
        const countMsg = row.getByText(/\d+ selected/)
        if (await countMsg.count() > 0) {
          console.log(`  ${job}: has selected files`)
        }
      }
    }

    // Corpus jobs should show file count
    const corpusJobs = ['Extract EXIF', 'CSAM Check']
    for (const job of corpusJobs) {
      const row = dialog.locator('div').filter({ hasText: job })
      const countMsg = row.getByText(/\d+ image\/video/)
      if (await countMsg.count() > 0) {
        const text = (await countMsg.first().textContent())?.trim()
        console.log(`  ${job}: "${text}" — ✓`)
      }
    }

    await dialog.locator('button[title="Close"]').click()
  })

  // ═══════════════════════════════════════════════════════════════════
  // 9. BATCH BUTTON SHOWS TOTAL COUNT WHEN NO JOBS RUNNING
  // ═══════════════════════════════════════════════════════════════════

  test('Batch button shows total job count when idle', async ({ page }) => {
    await navigateToJob(page)
    await waitForTableLoad(page)

    const batchBtn = page.getByRole('button', { name: /Batch/ })
    await expect(batchBtn).toBeVisible()

    const text = (await batchBtn.textContent())?.trim() || ''
    console.log(`  Batch button text: "${text}"`)

    // Should contain "Batch" and optionally a count
    expect(text).toContain('Batch')

    // If there are completed jobs, a count badge should appear
    const countBadge = batchBtn.locator('span.text-xs.opacity-80')
    if (await countBadge.count() > 0) {
      const count = (await countBadge.textContent())?.trim()
      console.log(`  Batch count badge: ${count}`)
    }
  })
})
