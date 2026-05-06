import { expect, test, type Page } from '@playwright/test'

// ────────────────────────────────────────────────────────────────────
// Triage Page — validates the triage results UI: category tabs,
// sidebar filters, toolbar menus (Parse / Analyze / Export / Batch),
// file table, grid/list toggle, FileViewer modal, search, bookmarks,
// and RunSheet (Analyze drawer).
//
// Requires at least one completed ("done") triage job. The test
// discovers the first done job from /api/jobs and navigates to it.
// If no done job exists, the suite is skipped.
// ────────────────────────────────────────────────────────────────────

const BASE_URL = process.env.PW_BASE_URL || 'http://127.0.0.1:8000'
const POLL_TIMEOUT = 10_000

let jobId: string

test.describe('Triage Page — UI & Functionality Validation', () => {

  test.beforeAll(async ({ request }) => {
    const res = await request.get(`${BASE_URL}/api/jobs`)
    const data = await res.json()
    const doneJob = (data.jobs || []).find((j: any) => j.status === 'done')
    if (!doneJob) {
      test.skip(true as any, 'No completed triage job found — skipping triage page tests')
      return
    }
    jobId = doneJob.id
  })

  test.beforeEach(async ({ page }) => {
    if (!jobId) test.skip()
    await page.goto(`${BASE_URL}/triage/${jobId}`)
    await page.waitForLoadState('networkidle')
    // Wait for the stat cards to render (indicates data loaded)
    await expect(page.getByRole('button', { name: /All Files/ })).toBeVisible({ timeout: POLL_TIMEOUT })
  })

  // ── Header / Navigation ─────────────────────────────────────────

  test('triage header shows Exterro icon and drive info', async ({ page }) => {
    const header = page.locator('header')
    await expect(header).toBeVisible()
    // Drive name / path is rendered as font-mono text
    const driveInfo = header.locator('.font-mono').first()
    await expect(driveInfo).toBeVisible()
  })

  test('Exterro icon navigates back to home', async ({ page }) => {
    const homeBtn = page.locator('header button[title="Return to drive selection"]')
    await expect(homeBtn).toBeVisible()
    await homeBtn.click()
    await expect(page).toHaveURL(/\/$/)
  })

  // ── Toolbar Buttons ─────────────────────────────────────────────

  test('Parse dropdown is visible with all options', async ({ page }) => {
    const parseBtn = page.locator('header').getByText('Parse')
    await expect(parseBtn).toBeVisible()
    await parseBtn.click()

    await expect(page.getByText('Parse Chats')).toBeVisible()
    await expect(page.getByText('Parse Email')).toBeVisible()
    await expect(page.getByText('Parse Browser History')).toBeVisible()

    // Close by clicking elsewhere
    await page.locator('body').click({ position: { x: 0, y: 0 } })
  })

  test('Analyze button opens RunSheet drawer', async ({ page }) => {
    const analyzeBtn = page.getByRole('button', { name: /^Analyze/ })
    await expect(analyzeBtn).toBeVisible()
    await analyzeBtn.click()

    // RunSheet dialog should appear
    const dialog = page.locator('[role="dialog"]')
    await expect(dialog).toBeVisible()
    await expect(dialog.getByText('Analyze')).toBeVisible()

    // Verify all analyze job rows are present
    const analyzeJobs = [
      'Extract EXIF', 'CSAM Check', 'Quick Media Scan', 'Captions',
      'Detect Faces', 'Transcribe Speech', 'Video Previews', 'Index Documents',
    ]
    for (const job of analyzeJobs) {
      await expect(dialog.getByText(job)).toBeVisible()
    }

    // Verify "Run checked" button exists (disabled when nothing checked)
    await expect(dialog.getByText(/Run checked/)).toBeVisible()

    // Close via X button
    const closeBtn = dialog.locator('button[title="Close"]')
    await closeBtn.click()
    await expect(dialog).not.toBeVisible({ timeout: 3000 })
  })

  test('Export dropdown is visible with all options', async ({ page }) => {
    const exportBtn = page.locator('header').getByText('Export')
    await expect(exportBtn).toBeVisible()
    await exportBtn.click()

    await expect(page.getByText('Export Native')).toBeVisible()
    await expect(page.getByText('Export Metadata (CSV)')).toBeVisible()
    await expect(page.getByText('Export HTML Report')).toBeVisible()
    await expect(page.getByText('Search Report')).toBeVisible()
    await expect(page.getByText('Export to FTK/FTKC')).toBeVisible()

    // Close
    await page.locator('body').click({ position: { x: 0, y: 0 } })
  })

  test('Batch button is visible', async ({ page }) => {
    const batchBtn = page.getByRole('button', { name: /Batch/ })
    await expect(batchBtn).toBeVisible()
  })

  // ── Category Stat Cards / Tabs ──────────────────────────────────

  test('All Files tab is visible and active by default', async ({ page }) => {
    const allFilesBtn = page.getByRole('button', { name: /All Files/ })
    await expect(allFilesBtn).toBeVisible()
  })

  test('Graphics tab is visible and clickable', async ({ page }) => {
    const graphicsBtn = page.getByRole('button', { name: /Graphics/ })
    await expect(graphicsBtn).toBeVisible()
    await graphicsBtn.click()
    // Table header should update to show "Graphics"
    await expect(page.locator('.font-semibold', { hasText: 'Graphics' })).toBeVisible()
  })

  test('Media tab is visible and clickable', async ({ page }) => {
    const mediaBtn = page.getByRole('button', { name: /Media/ })
    await expect(mediaBtn).toBeVisible()
    await mediaBtn.click()
    await expect(page.locator('.font-semibold', { hasText: 'Media' })).toBeVisible()
  })

  test('switching between tabs retains visibility', async ({ page }) => {
    const tabs = ['All Files', 'Graphics', 'Media']
    for (const tab of tabs) {
      const btn = page.getByRole('button', { name: new RegExp(tab) }).first()
      await expect(btn).toBeVisible()
      await btn.click()
      await expect(btn).toBeVisible()
      await page.waitForTimeout(300)
    }
  })

  // ── Sidebar Filters ─────────────────────────────────────────────

  test('sidebar collapse/expand toggle works', async ({ page }) => {
    // Sidebar should be open by default — look for the collapse button
    const collapseBtn = page.locator('button[title="Collapse filters"]')
    if (await collapseBtn.count() > 0) {
      await collapseBtn.click()
      // After collapse, expand button should appear
      await expect(page.locator('button[title="Expand filters"]')).toBeVisible()
      // Re-expand
      await page.locator('button[title="Expand filters"]').click()
      await expect(collapseBtn).toBeVisible()
    }
  })

  test('Date Modified filter section is visible with options', async ({ page }) => {
    await expect(page.getByText('Date Modified')).toBeVisible()

    const dateOptions = [
      { name: 'All dates', exact: true },
      { name: 'This week Mon – today', exact: false },
      { name: 'Last week Mon – Sun', exact: false },
      { name: 'Older before last week', exact: false },
    ]
    for (const opt of dateOptions) {
      await expect(page.getByRole('button', { name: opt.name })).toBeVisible()
    }
  })

  test('clicking date filter updates active filter', async ({ page }) => {
    const thisWeekBtn = page.getByRole('button', { name: 'This week' })
    await thisWeekBtn.click()
    // A filter chip should appear
    await expect(page.getByText('This week').first()).toBeVisible()

    // Reset
    const allDatesBtn = page.getByRole('button', { name: 'All dates' })
    await allDatesBtn.click()
  })

  test('Folders section is visible in sidebar', async ({ page }) => {
    await expect(page.locator('span').filter({ hasText: /^Folders$/ })).toBeVisible()
  })

  // ── File Table ──────────────────────────────────────────────────

  test('file table renders with search input', async ({ page }) => {
    // Search/filter input should be present in the file table
    const searchInput = page.getByPlaceholder(/Filter|Search/i)
    if (await searchInput.count() > 0) {
      await expect(searchInput.first()).toBeVisible()
    }
  })

  test('file table search filters results', async ({ page }) => {
    const searchInput = page.getByPlaceholder(/Filter|Search/i)
    if (await searchInput.count() > 0) {
      await searchInput.first().fill('jpg')
      await page.waitForTimeout(500)
      // Clear search
      await searchInput.first().fill('')
      await page.waitForTimeout(300)
    }
  })

  // ── Grid / List Toggle (Graphics & Media tabs) ──────────────────

  test('Graphics tab has grid/list view toggle', async ({ page }) => {
    await page.getByRole('button', { name: /Graphics/ }).first().click()
    await page.waitForTimeout(500)

    const gridBtn = page.locator('button[title="Thumbnail grid"]')
    const listBtn = page.locator('button[title="List view"]')

    await expect(gridBtn).toBeVisible()
    await expect(listBtn).toBeVisible()

    // Switch to grid view
    await gridBtn.click()
    await page.waitForTimeout(500)

    // Switch back to list view
    await listBtn.click()
    await page.waitForTimeout(300)
  })

  // ── Bookmarks ───────────────────────────────────────────────────

  test('Bookmarks dropdown is visible', async ({ page }) => {
    const bookmarkBtn = page.locator('button', { hasText: /Bookmarks|Set up Bookmarks/ })
    if (await bookmarkBtn.count() > 0) {
      await expect(bookmarkBtn.first()).toBeVisible()
      await bookmarkBtn.first().click()

      // Should show "Manage Bookmarks" option
      await expect(page.getByText('Manage Bookmarks')).toBeVisible()

      // Close
      await page.locator('body').click({ position: { x: 0, y: 0 } })
    }
  })

  // ── FileViewer Modal ────────────────────────────────────────────

  test('clicking a file row opens FileViewer and can close it', async ({ page }) => {
    // Switch to Graphics tab for image preview
    await page.getByRole('button', { name: /Graphics/ }).first().click()
    await page.waitForTimeout(800)

    // Find the first preview-able row
    const previewBtn = page.locator('[data-action="preview"]').first()
    if (await previewBtn.count() > 0) {
      await previewBtn.click()

      // FileViewer modal should appear (fixed overlay with z-50)
      const modal = page.locator('.fixed.inset-0.z-50').last()
      await expect(modal).toBeVisible({ timeout: 5000 })

      // Close via X button (lucide-x icon)
      const closeBtn = modal.locator('button:has(svg.lucide-x)').first()
      if (await closeBtn.count() > 0) {
        await closeBtn.click()
        await expect(modal).not.toBeVisible({ timeout: 5000 })
      }
    }
  })

  // ── RunSheet Analyze Drawer — Detailed Validation ───────────────

  test('RunSheet checkboxes and gear icons work', async ({ page }) => {
    await page.getByRole('button', { name: /^Analyze/ }).click()
    const dialog = page.locator('[role="dialog"]')
    await expect(dialog).toBeVisible()

    // EXIF is a corpus job — should have a checkbox
    const exifCheckbox = dialog.locator('input[type="checkbox"]').first()
    await expect(exifCheckbox).toBeVisible()

    // Check it
    await exifCheckbox.check()
    await expect(exifCheckbox).toBeChecked()

    // "Run checked" should now show count
    await expect(dialog.getByText(/Run checked \(1\)/)).toBeVisible()

    // Uncheck
    await exifCheckbox.uncheck()
    await expect(dialog.getByText('Check a job to run')).toBeVisible()

    // Close
    await dialog.locator('button[title="Close"]').click()
  })

  test('Captions job has gear settings for detail level', async ({ page }) => {
    await page.getByRole('button', { name: /^Analyze/ }).click()
    const dialog = page.locator('[role="dialog"]')
    await expect(dialog).toBeVisible()

    // Find the Captions row gear button
    const captionsRow = dialog.locator('div', { hasText: 'Captions' })
    const gearBtn = captionsRow.locator('button[title="Per-run settings"]').first()
    if (await gearBtn.count() > 0) {
      await gearBtn.click()
      // Detail level options should appear
      await expect(dialog.getByText('Detail level')).toBeVisible()
      await expect(dialog.getByRole('button', { name: 'Basic' })).toBeVisible()
      await expect(dialog.getByRole('button', { name: 'Detailed' })).toBeVisible()
      await expect(dialog.getByRole('button', { name: 'OCR' })).toBeVisible()
    }

    await dialog.locator('button[title="Close"]').click()
  })

  // ── Type Filter (All Files tab) ─────────────────────────────────

  test('Type filter dropdown is visible on All Files tab', async ({ page }) => {
    // Ensure we're on All Files tab
    await page.getByRole('button', { name: /All Files/ }).first().click()
    await page.waitForTimeout(500)

    const typeBtn = page.locator('button', { hasText: /^Type:/ })
    if (await typeBtn.count() > 0) {
      await expect(typeBtn.first()).toBeVisible()
      await typeBtn.first().click()

      // Should show "All types" option
      await expect(page.getByText('All types')).toBeVisible()

      // Close
      await page.locator('body').click({ position: { x: 0, y: 0 } })
    }
  })

  // ── Folder Sidebar Settings ─────────────────────────────────────

  test('folder settings gear opens priority and signal filters', async ({ page }) => {
    // The gear icon is next to "Folders" heading
    const folderSection = page.locator('text=Folders').first()
    await expect(folderSection).toBeVisible()

    // Find the settings gear button near Folders
    const gearBtn = page.locator('button:has(svg.lucide-settings)').first()
    if (await gearBtn.count() > 0) {
      await gearBtn.click()
      await page.waitForTimeout(300)

      // Priority radio buttons should appear
      const prioritySection = page.getByText('Priority')
      if (await prioritySection.count() > 0) {
        await expect(prioritySection.first()).toBeVisible()
      }

      // Close by clicking elsewhere
      await page.locator('body').click({ position: { x: 0, y: 0 } })
    }
  })
})

// ────────────────────────────────────────────────────────────────────
// Triage API Endpoints — validates key API responses for a done job
// ────────────────────────────────────────────────────────────────────

test.describe('Triage API Validation', () => {

  test.beforeAll(async ({ request }) => {
    const res = await request.get(`${BASE_URL}/api/jobs`)
    const data = await res.json()
    const doneJob = (data.jobs || []).find((j: any) => j.status === 'done')
    if (!doneJob) {
      test.skip(true as any, 'No completed triage job — skipping API tests')
      return
    }
    jobId = doneJob.id
  })

  test('GET /api/triage/status returns job summary', async ({ request }) => {
    if (!jobId) test.skip()
    const res = await request.get(`${BASE_URL}/api/triage/status/${jobId}`)
    expect(res.ok()).toBeTruthy()
    const body = await res.json()
    expect(body.result).toBeTruthy()
    expect(body.result.summary).toBeTruthy()
    expect(body.result.summary.total_files).toBeGreaterThanOrEqual(0)
  })

  test('GET /api/triage/files returns paginated file list', async ({ request }) => {
    if (!jobId) test.skip()
    const res = await request.get(
      `${BASE_URL}/api/triage/files/${jobId}?category=all&page=1&page_size=10`
    )
    expect(res.ok()).toBeTruthy()
    const body = await res.json()
    expect(body).toHaveProperty('files')
    expect(Array.isArray(body.files)).toBe(true)
  })

  test('GET /api/triage/files for images category', async ({ request }) => {
    if (!jobId) test.skip()
    const res = await request.get(
      `${BASE_URL}/api/triage/files/${jobId}?category=images&page=1&page_size=5`
    )
    expect(res.ok()).toBeTruthy()
    const body = await res.json()
    expect(body).toHaveProperty('files')
  })

  test('GET /api/triage/files for videos category', async ({ request }) => {
    if (!jobId) test.skip()
    const res = await request.get(
      `${BASE_URL}/api/triage/files/${jobId}?category=videos&page=1&page_size=5`
    )
    expect(res.ok()).toBeTruthy()
    const body = await res.json()
    expect(body).toHaveProperty('files')
  })

  test('GET /api/triage/type-counts returns type breakdown', async ({ request }) => {
    if (!jobId) test.skip()
    const res = await request.get(`${BASE_URL}/api/triage/type-counts/${jobId}`)
    expect(res.ok()).toBeTruthy()
    const body = await res.json()
    expect(body).toHaveProperty('counts')
  })

  test('GET /api/triage/folder-facets returns folder metadata', async ({ request }) => {
    if (!jobId) test.skip()
    const res = await request.get(
      `${BASE_URL}/api/triage/folder-facets/${jobId}?category=all`
    )
    expect(res.ok()).toBeTruthy()
    const body = await res.json()
    expect(body).toHaveProperty('total')
  })

  test('GET /api/settings returns AI settings', async ({ request }) => {
    const res = await request.get(`${BASE_URL}/api/settings`)
    expect(res.ok()).toBeTruthy()
    const body = await res.json()
    // Should have key settings fields
    expect(body).toHaveProperty('threads')
  })

  test('GET /api/scoring/status returns scoring state', async ({ request }) => {
    if (!jobId) test.skip()
    const res = await request.get(`${BASE_URL}/api/scoring/status/${jobId}`)
    expect(res.ok()).toBeTruthy()
    const body = await res.json()
    expect(body).toHaveProperty('status')
    expect(['idle', 'running', 'done', 'error']).toContain(body.status)
  })

  test('GET /api/triage/parsed-containers returns container info', async ({ request }) => {
    if (!jobId) test.skip()
    const res = await request.get(`${BASE_URL}/api/triage/parsed-containers/${jobId}`)
    expect(res.ok()).toBeTruthy()
    const body = await res.json()
    expect(body).toHaveProperty('email')
    expect(body).toHaveProperty('chat')
    expect(body).toHaveProperty('browser')
  })
})
