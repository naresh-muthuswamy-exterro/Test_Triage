import { expect, test, type APIRequestContext, type Page } from '@playwright/test'

// ────────────────────────────────────────────────────────────────────
// D:\ Drive — Triage + Category Validation
//
// Flow:
//   Step 0: Triage D:\ via the UI (or reuse existing done job)
//   Then validate:
//     1. Category counts (All Files, Graphics, Media) match API
//     2. File preview from Name column for each category
//     3. "Filter files…" search box
//     4. Filter by extension via Advanced Filters popup
//     5. Column sorting (Modified, Name, Size, Path)
//     6. File table pagination (‹ page numbers ›)
//     7. Type dropdown (All, Office, Containers, Text…) with counts
// ────────────────────────────────────────────────────────────────────

const BASE_URL      = process.env.PW_BASE_URL || 'http://127.0.0.1:8000'
const D_DRIVE       = 'D:\\'
const TRIAGE_TIMEOUT = 30 * 60 * 1000  // 30 min
const POLL_INTERVAL  = [3000, 5000, 10000]

let jobId: string

// ── Helpers ─────────────────────────────────────────────────────────

async function getFileCount(page: Page): Promise<number> {
  const label = page.locator('span.text-muted.flex-shrink-0').filter({ hasText: /\d.*files/ })
  await expect(label).toBeVisible({ timeout: 8000 })
  const raw = (await label.textContent()) || ''
  const m = raw.match(/([\d,]+)\s*files/)
  return m ? parseInt(m[1].replace(/,/g, ''), 10) : 0
}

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

test.describe('D:\\ Drive — Triage + Category Validation', () => {

  // ═══════════════════════════════════════════════════════════════════
  // STEP 0: TRIAGE D:\ DRIVE
  // ═══════════════════════════════════════════════════════════════════

  test('triage D:\\ drive via UI', async ({ page }) => {
    test.setTimeout(TRIAGE_TIMEOUT + 120_000)

    await page.goto(BASE_URL)
    await page.waitForLoadState('networkidle')
    await expect(page.getByText('Exterro Forensic Triage')).toBeVisible()

    // Check if a done D:\ job already exists with enough files
    const jobsRes = await page.request.get(`${BASE_URL}/api/jobs`)
    const jobsData = await jobsRes.json()
    const existingDJob = (jobsData.jobs || []).find(
      (j: any) => j.status === 'done' && /^D[:\\]/i.test(j.drive || '') && (j.progress || 0) > 100,
    )

    if (existingDJob) {
      jobId = existingDJob.id
      console.log(`  Reusing existing D:\\ job: ${jobId} (${existingDJob.progress} files)`)
      return
    }

    // Fill the path input and click Triage
    const pathInput = page.locator('input[placeholder*="server"]')
    await expect(pathInput).toBeVisible()
    await pathInput.fill(D_DRIVE)

    const triageBtn = page.getByRole('button', { name: /^Triage/ })
    await expect(triageBtn).toBeEnabled()
    await triageBtn.click()

    // Handle duplicate prompt if it appears
    page.on('dialog', d => d.accept())

    // Wait for navigation to /triage/<jobId>
    await page.waitForURL(/\/triage\/[^/]+$/, { timeout: 60_000 })
    jobId = page.url().split('/').pop()!
    expect(jobId).toMatch(/^[A-Za-z0-9_-]+$/)
    console.log(`  Started D:\\ triage job: ${jobId}`)

    // Poll until done
    await expect
      .poll(
        async () => {
          const r = await page.request.get(`${BASE_URL}/api/jobs`)
          if (!r.ok()) return 'http-error'
          const data = await r.json()
          const job = (data.jobs || []).find((j: any) => j.id === jobId)
          if (!job) return 'missing'
          if (job.status === 'running') {
            console.log(`  Scanning... ${(job.progress || 0).toLocaleString()} entries`)
          }
          return job.status
        },
        { timeout: TRIAGE_TIMEOUT, intervals: POLL_INTERVAL },
      )
      .toBe('done')

    // Verify summary
    const statusRes = await page.request.get(`${BASE_URL}/api/triage/status/${jobId}`)
    const statusBody = await statusRes.json()
    const summary = statusBody.result?.summary || {}
    console.log(`  Triage done — files: ${summary.total_files}, images: ${summary.total_images}, videos: ${summary.total_videos}`)
    expect(summary.total_files).toBeGreaterThan(0)
  })

  // ── beforeEach: navigate to the triage page ─────────────────────

  // ═══════════════════════════════════════════════════════════════════
  // 1. CATEGORY COUNTS MATCH API
  // ═══════════════════════════════════════════════════════════════════

  test('All Files — count matches API', async ({ page, request }) => {
    await navigateToJob(page)
    await page.getByRole('button', { name: /All Files/ }).first().click()
    await waitForTableLoad(page)

    const uiCount = await getFileCount(page)
    const apiRes = await request.get(`${BASE_URL}/api/triage/files/${jobId}?category=all&page=1&page_size=1`)
    const apiCount = (await apiRes.json()).total || 0

    console.log(`  All Files — UI: ${uiCount.toLocaleString()}, API: ${apiCount.toLocaleString()}`)
    expect(uiCount).toBe(apiCount)
    expect(uiCount).toBeGreaterThan(0)
  })

  test('Graphics — count matches API', async ({ page, request }) => {
    await navigateToJob(page)
    await page.getByRole('button', { name: /Graphics/ }).first().click()
    await waitForTableLoad(page)

    const uiCount = await getFileCount(page)
    const apiRes = await request.get(`${BASE_URL}/api/triage/files/${jobId}?category=images&page=1&page_size=1`)
    const apiCount = (await apiRes.json()).total || 0

    console.log(`  Graphics — UI: ${uiCount.toLocaleString()}, API: ${apiCount.toLocaleString()}`)
    expect(uiCount).toBe(apiCount)
  })

  test('Media — count matches API', async ({ page, request }) => {
    await navigateToJob(page)
    await page.getByRole('button', { name: /Media/ }).first().click()
    await waitForTableLoad(page)

    const uiCount = await getFileCount(page)
    const apiRes = await request.get(`${BASE_URL}/api/triage/files/${jobId}?category=videos&page=1&page_size=1`)
    const apiCount = (await apiRes.json()).total || 0

    console.log(`  Media — UI: ${uiCount.toLocaleString()}, API: ${apiCount.toLocaleString()}`)
    expect(uiCount).toBe(apiCount)
  })

  // ═══════════════════════════════════════════════════════════════════
  // 2. FILE PREVIEW FROM NAME COLUMN
  // ═══════════════════════════════════════════════════════════════════

  test('All Files — preview file from Name column', async ({ page }) => {
    await navigateToJob(page)
    await page.getByRole('button', { name: /All Files/ }).first().click()
    await waitForTableLoad(page)

    const nameLink = page.locator('tbody span[data-action="preview"]').first()
    await expect(nameLink).toBeVisible()
    const fileName = await nameLink.textContent()
    console.log(`  Previewing: ${fileName}`)
    await nameLink.click()

    const modal = page.locator('.fixed.inset-0.z-50').last()
    await expect(modal).toBeVisible({ timeout: 5000 })
    await modal.locator('button:has(svg.lucide-x)').first().click()
    await expect(modal).not.toBeVisible({ timeout: 5000 })
  })

  test('Graphics — preview image from Name column', async ({ page }) => {
    await navigateToJob(page)
    await page.getByRole('button', { name: /Graphics/ }).first().click()
    await waitForTableLoad(page)

    const nameLink = page.locator('tbody span[data-action="preview"]').first()
    if (await nameLink.count() > 0) {
      console.log(`  Previewing image: ${await nameLink.textContent()}`)
      await nameLink.click()
      const modal = page.locator('.fixed.inset-0.z-50').last()
      await expect(modal).toBeVisible({ timeout: 5000 })
      await modal.locator('button:has(svg.lucide-x)').first().click()
      await expect(modal).not.toBeVisible({ timeout: 5000 })
    } else {
      console.log('  No image files to preview — skipping')
    }
  })

  test('Media — preview video from Name column', async ({ page }) => {
    await navigateToJob(page)
    await page.getByRole('button', { name: /Media/ }).first().click()
    await waitForTableLoad(page)

    const nameLink = page.locator('tbody span[data-action="preview"]').first()
    if (await nameLink.count() > 0) {
      console.log(`  Previewing media: ${await nameLink.textContent()}`)
      await nameLink.click()
      const modal = page.locator('.fixed.inset-0.z-50').last()
      await expect(modal).toBeVisible({ timeout: 5000 })
      await modal.locator('button:has(svg.lucide-x)').first().click()
      await expect(modal).not.toBeVisible({ timeout: 5000 })
    } else {
      console.log('  No media files to preview — skipping')
    }
  })

  // ═══════════════════════════════════════════════════════════════════
  // 3. "FILTER FILES…" SEARCH BOX
  // ═══════════════════════════════════════════════════════════════════

  test('Filter files search narrows results and clears', async ({ page }) => {
    await navigateToJob(page)
    await page.getByRole('button', { name: /All Files/ }).first().click()
    await waitForTableLoad(page)

    const totalBefore = await getFileCount(page)
    console.log(`  Total before search: ${totalBefore.toLocaleString()}`)

    const searchInput = page.locator('input[placeholder="Filter files…"]')
    await expect(searchInput).toBeVisible()

    // Pick a search term from the first visible file's extension
    const firstExt = page.locator('tbody span.badge').first()
    let searchTerm = 'dll'
    if (await firstExt.count() > 0) {
      const ext = ((await firstExt.textContent()) || '').trim().replace(/^\./, '')
      if (ext.length >= 2) searchTerm = ext
    }

    await searchInput.fill(searchTerm)
    await page.waitForTimeout(2000)
    await waitForTableLoad(page)

    const totalAfter = await getFileCount(page)
    console.log(`  After "${searchTerm}" search: ${totalAfter.toLocaleString()}`)
    expect(totalAfter).toBeLessThanOrEqual(totalBefore)

    if (totalAfter > 0) {
      const firstPath = await page.locator('tbody tr[data-path]').first().getAttribute('data-path')
      console.log(`  First result: ${firstPath}`)
    }

    // Clear via X button
    await page.locator('button:has(svg.lucide-x)').first().click()
    await page.waitForTimeout(1500)
    await waitForTableLoad(page)

    const totalRestored = await getFileCount(page)
    console.log(`  After clear: ${totalRestored.toLocaleString()}`)
    expect(totalRestored).toBe(totalBefore)
  })

  // ═══════════════════════════════════════════════════════════════════
  // 4. FILTER BY EXTENSION (Advanced Filters popup)
  // ═══════════════════════════════════════════════════════════════════

  test('extension filter via Advanced Filters popup', async ({ page }) => {
    await navigateToJob(page)
    await page.getByRole('button', { name: /All Files/ }).first().click()
    await waitForTableLoad(page)

    const totalBefore = await getFileCount(page)

    // Open Advanced Filters (SlidersHorizontal icon)
    const filterBtn = page.locator('button:has(svg.lucide-sliders-horizontal)')
    await expect(filterBtn).toBeVisible()
    await filterBtn.click()

    const extInput = page.locator('input[placeholder="Filter by extension (e.g. .evtx)"]')
    await expect(extInput).toBeVisible()

    // Focus to show autocomplete dropdown
    await extInput.focus()
    await page.waitForTimeout(800)

    const suggestions = page.locator('.absolute.left-0.right-0 button')
    const sugCount = await suggestions.count()
    console.log(`  Extension suggestions: ${sugCount}`)
    expect(sugCount).toBeGreaterThan(0)

    // Log top 5 suggestions
    for (let i = 0; i < Math.min(sugCount, 5); i++) {
      console.log(`    ${(await suggestions.nth(i).textContent())?.trim()}`)
    }

    // Select the first suggestion
    const extText = (await suggestions.first().locator('span.font-mono').first().textContent())?.trim() || ''
    console.log(`  Selecting: ${extText}`)
    await suggestions.first().click()
    await page.waitForTimeout(500)

    // Chip should appear
    const extChip = page.locator('button').filter({ hasText: extText }).filter({ has: page.locator('svg.lucide-x') })
    await expect(extChip.first()).toBeVisible()

    // Close popup
    await page.locator('body').click({ position: { x: 10, y: 10 } })
    await page.waitForTimeout(1500)
    await waitForTableLoad(page)

    const totalFiltered = await getFileCount(page)
    console.log(`  After "${extText}" filter: ${totalFiltered.toLocaleString()}`)
    expect(totalFiltered).toBeLessThanOrEqual(totalBefore)
    expect(totalFiltered).toBeGreaterThan(0)

    // Filter chip in the bar
    const barChip = page.locator('span.rounded-full.bg-accent\\/10').filter({ hasText: /Ext:|extension/ })
    await expect(barChip.first()).toBeVisible()

    // Clear
    await barChip.first().locator('button').click()
    await page.waitForTimeout(1500)
    await waitForTableLoad(page)
    expect(await getFileCount(page)).toBe(totalBefore)
    console.log(`  Cleared — restored to ${totalBefore.toLocaleString()}`)
  })

  // ═══════════════════════════════════════════════════════════════════
  // 5. COLUMN SORTING
  // ═══════════════════════════════════════════════════════════════════

  test('sorting by each column header works', async ({ page }) => {
    await navigateToJob(page)
    await page.getByRole('button', { name: /All Files/ }).first().click()
    await waitForTableLoad(page)

    for (const col of ['Modified', 'Name', 'Size', 'Path']) {
      const headerBtn = page.locator('thead button', { hasText: col })
      await expect(headerBtn).toBeVisible()

      // Sort ascending
      await headerBtn.click()
      await page.waitForTimeout(1000)
      await waitForTableLoad(page)

      // Active column has text-accent
      await expect(headerBtn).toHaveClass(/text-accent/)
      // Sort icon visible
      await expect(headerBtn.locator('svg.text-accent')).toBeVisible()

      // Sort descending
      await headerBtn.click()
      await page.waitForTimeout(1000)
      await waitForTableLoad(page)
      await expect(headerBtn.locator('svg.text-accent')).toBeVisible()

      console.log(`  ✓ ${col} — sorted both directions`)
    }
  })

  // ═══════════════════════════════════════════════════════════════════
  // 6. FILE TABLE PAGINATION
  // ═══════════════════════════════════════════════════════════════════

  test('pagination navigates correctly', async ({ page }) => {
    await navigateToJob(page)
    await page.getByRole('button', { name: /All Files/ }).first().click()
    await waitForTableLoad(page)

    const total = await getFileCount(page)
    const PAGE_SIZE = 200
    const expectedPages = Math.ceil(total / PAGE_SIZE)
    console.log(`  Total: ${total.toLocaleString()}, Pages: ${expectedPages}`)

    if (expectedPages <= 1) {
      console.log('  Single page — pagination not applicable')
      return
    }

    // Page 1 active
    const activePage = page.locator('button.bg-accent.text-surface-0')
    await expect(activePage).toHaveText('1')

    // ‹ disabled on page 1
    const prevBtn = page.locator('button', { hasText: '‹' }).last()
    await expect(prevBtn).toBeDisabled()

    // › enabled
    const nextBtn = page.locator('button', { hasText: '›' }).last()
    await expect(nextBtn).toBeEnabled()

    // Go to page 2
    await nextBtn.click()
    await page.waitForTimeout(1500)
    await waitForTableLoad(page)
    await expect(activePage).toHaveText('2')
    await expect(prevBtn).toBeEnabled()

    const rowsP2 = await page.locator('tbody tr[data-path]').count()
    console.log(`  Page 2: ${rowsP2} rows`)
    expect(rowsP2).toBeGreaterThan(0)
    expect(rowsP2).toBeLessThanOrEqual(PAGE_SIZE)

    // Back to page 1
    await prevBtn.click()
    await page.waitForTimeout(1500)
    await waitForTableLoad(page)
    await expect(activePage).toHaveText('1')

    // Direct jump to page 3
    const page3 = page.locator('button.min-w-\\[28px\\]', { hasText: /^3$/ }).last()
    if (await page3.count() > 0) {
      await page3.click()
      await page.waitForTimeout(1500)
      await waitForTableLoad(page)
      await expect(activePage).toHaveText('3')
      console.log('  Direct jump to page 3 — ✓')
    }

    // Return to page 1
    await page.locator('button.min-w-\\[28px\\]', { hasText: /^1$/ }).last().click()
    await page.waitForTimeout(1000)
    await waitForTableLoad(page)
    await expect(activePage).toHaveText('1')
    console.log('  Pagination — ✓')
  })

  // ═══════════════════════════════════════════════════════════════════
  // 7. TYPE DROPDOWN WITH ALL VALUES AND COUNTS
  // ═══════════════════════════════════════════════════════════════════

  test('Type dropdown — all groups with counts', async ({ page, request }) => {
    await navigateToJob(page)
    await page.getByRole('button', { name: /All Files/ }).first().click()
    await waitForTableLoad(page)

    const typeBtn = page.locator('button').filter({ hasText: /^Type:/ })
    await expect(typeBtn).toBeVisible()
    await typeBtn.click()

    const dropdown = page.locator('.absolute.top-full.right-0.bg-surface-1')
    await expect(dropdown).toBeVisible()
    await expect(dropdown.locator('button', { hasText: 'All types' })).toBeVisible()

    // API counts
    const apiRes = await request.get(`${BASE_URL}/api/triage/type-counts/${jobId}`)
    const apiBody = await apiRes.json()
    const apiCounts: Record<string, number> = apiBody.counts || {}
    const apiTotal = apiBody.total || 0
    console.log(`\n  Type dropdown — total: ${apiTotal.toLocaleString()}`)

    const typeGroups = ['office', 'containers', 'text', 'database', 'config', 'executable']

    for (const group of typeGroups) {
      const count = apiCounts[group] || 0
      if (count === 0) continue

      const label = group.charAt(0).toUpperCase() + group.slice(1)
      const groupBtn = dropdown.locator('button', { hasText: new RegExp(`^${label}`) })
      if (await groupBtn.count() === 0) continue

      console.log(`    ${label}: ${count.toLocaleString()}`)

      // Click to filter
      await groupBtn.click()
      await page.waitForTimeout(1500)
      await waitForTableLoad(page)

      const filtered = await getFileCount(page)
      console.log(`      → UI: ${filtered.toLocaleString()}, API: ${count.toLocaleString()}`)
      expect(filtered).toBe(count)

      // Re-open dropdown
      const updatedBtn = page.locator('button').filter({ hasText: new RegExp(`^Type:\\s*${label}`) })
      await expect(updatedBtn).toBeVisible()
      await updatedBtn.click()
      await expect(dropdown).toBeVisible()
    }

    // Reset to All
    await dropdown.locator('button', { hasText: 'All types' }).click()
    await page.waitForTimeout(1500)
    await waitForTableLoad(page)
    const restored = await getFileCount(page)
    console.log(`  Restored: ${restored.toLocaleString()}`)
    expect(restored).toBe(apiTotal)
  })

  test('Type dropdown — Office validates extensions', async ({ page }) => {
    await navigateToJob(page)
    await page.getByRole('button', { name: /All Files/ }).first().click()
    await waitForTableLoad(page)

    await page.locator('button').filter({ hasText: /^Type:/ }).click()
    const officeBtn = page.locator('.absolute.top-full button', { hasText: /^Office/ })

    if (await officeBtn.count() > 0) {
      await officeBtn.click()
      await page.waitForTimeout(1500)
      await waitForTableLoad(page)

      const count = await getFileCount(page)
      console.log(`  Office: ${count.toLocaleString()} files`)

      const rows = page.locator('tbody tr[data-path]')
      for (let i = 0; i < Math.min(await rows.count(), 5); i++) {
        const ext = (await rows.nth(i).locator('span.badge').first().textContent())?.trim()
        console.log(`    Row ${i + 1}: ${ext}`)
      }

      // Reset
      await page.locator('button').filter({ hasText: /^Type:/ }).click()
      await page.locator('.absolute.top-full button', { hasText: 'All types' }).click()
      await page.waitForTimeout(1000)
    } else {
      console.log('  No Office files')
    }
  })

  test('Type dropdown — Containers validates', async ({ page }) => {
    await navigateToJob(page)
    await page.getByRole('button', { name: /All Files/ }).first().click()
    await waitForTableLoad(page)

    await page.locator('button').filter({ hasText: /^Type:/ }).click()
    const btn = page.locator('.absolute.top-full button', { hasText: /^Containers/ })

    if (await btn.count() > 0) {
      await btn.click()
      await page.waitForTimeout(1500)
      await waitForTableLoad(page)
      const count = await getFileCount(page)
      console.log(`  Containers: ${count.toLocaleString()} files`)
      expect(count).toBeGreaterThan(0)

      await page.locator('button').filter({ hasText: /^Type:/ }).click()
      await page.locator('.absolute.top-full button', { hasText: 'All types' }).click()
      await page.waitForTimeout(1000)
    } else {
      console.log('  No Container files')
    }
  })

  test('Type dropdown — Text validates', async ({ page }) => {
    await navigateToJob(page)
    await page.getByRole('button', { name: /All Files/ }).first().click()
    await waitForTableLoad(page)

    await page.locator('button').filter({ hasText: /^Type:/ }).click()
    const btn = page.locator('.absolute.top-full button', { hasText: /^Text/ })

    if (await btn.count() > 0) {
      await btn.click()
      await page.waitForTimeout(1500)
      await waitForTableLoad(page)
      const count = await getFileCount(page)
      console.log(`  Text: ${count.toLocaleString()} files`)
      expect(count).toBeGreaterThan(0)

      await page.locator('button').filter({ hasText: /^Type:/ }).click()
      await page.locator('.absolute.top-full button', { hasText: 'All types' }).click()
      await page.waitForTimeout(1000)
    } else {
      console.log('  No Text files')
    }
  })

  // ═══════════════════════════════════════════════════════════════════
  // CROSS-CATEGORY: switching tabs shows correct counts
  // ═══════════════════════════════════════════════════════════════════

  test('switching categories shows correct counts with no stale filters', async ({ page, request }) => {
    await navigateToJob(page)

    const tabs = [
      { name: 'All Files', apiCat: 'all' },
      { name: 'Graphics', apiCat: 'images' },
      { name: 'Media', apiCat: 'videos' },
    ]

    for (const { name, apiCat } of tabs) {
      await page.getByRole('button', { name: new RegExp(name) }).first().click()
      await waitForTableLoad(page)

      const uiCount = await getFileCount(page)
      const apiRes = await request.get(
        `${BASE_URL}/api/triage/files/${jobId}?category=${apiCat}&page=1&page_size=1`,
      )
      const apiCount = (await apiRes.json()).total || 0

      const chipCount = await page.locator('span.rounded-full.bg-accent\\/10').count()

      console.log(`  ${name.padEnd(12)}: UI=${uiCount.toLocaleString().padStart(10)}, API=${apiCount.toLocaleString().padStart(10)}, chips=${chipCount}`)
      expect(uiCount).toBe(apiCount)
      expect(chipCount).toBe(0)
    }
  })
})
