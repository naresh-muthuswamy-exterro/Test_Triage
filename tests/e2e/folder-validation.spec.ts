import { expect, test, type APIRequestContext, type Page } from '@playwright/test'

// ────────────────────────────────────────────────────────────────────
// Folder Sidebar & File Table Cross-Validation
//
// Validates:
//   1. Folder sidebar renders folders with counts
//   2. Clicking a folder filters the file table to that folder's files
//   3. The folder count matches the file table "N files" total
//   4. Sidebar pagination (Prev / Next) works correctly
//   5. File table pagination (page numbers, ‹ ›) works correctly
//   6. Category tabs (All Files, Graphics, Media) show correct totals
//   7. Clearing folder filter restores the full file count
//
// Requires at least one completed triage job.
// ────────────────────────────────────────────────────────────────────

const BASE_URL = process.env.PW_BASE_URL || 'http://127.0.0.1:8000'

let jobId: string
let totalAllFiles: number

test.describe.configure({ mode: 'serial' })

test.describe('Folder Sidebar & File Table Validation', () => {

  test.beforeAll(async ({ request }) => {
    const res = await request.get(`${BASE_URL}/api/jobs`)
    const data = await res.json()
    const doneJob = (data.jobs || []).find((j: any) => j.status === 'done')
    if (!doneJob) test.skip(true as any, 'No completed triage job')
    jobId = doneJob.id
  })

  test.beforeEach(async ({ page }) => {
    if (!jobId) test.skip()
    await page.goto(`${BASE_URL}/triage/${jobId}`)
    await page.waitForLoadState('networkidle')
    await expect(page.getByRole('button', { name: /All Files/ })).toBeVisible({ timeout: 15_000 })
  })

  // ── 1. Folder Sidebar Renders ───────────────────────────────────

  test('sidebar shows folder list with counts', async ({ page }) => {
    // Ensure sidebar is expanded
    const expandBtn = page.locator('button[title="Expand filters"]')
    if (await expandBtn.isVisible()) await expandBtn.click()

    // "Folders" heading in sidebar
    await expect(page.locator('span').filter({ hasText: /^Folders$/ })).toBeVisible()

    // Wait for folder items to load — each folder row has a progress bar (h-1 bg-surface-3)
    await page.waitForTimeout(2000)

    // Folder rows: each has a <span> with title=<full folder path> and a count <span>
    const folderRows = page.locator('.overflow-y-auto .group.cursor-pointer')
    const folderCount = await folderRows.count()

    console.log(`\n  Sidebar folder rows visible: ${folderCount}`)
    expect(folderCount).toBeGreaterThan(0)

    // Validate each visible folder has a name and a numeric count
    for (let i = 0; i < Math.min(folderCount, 5); i++) {
      const row = folderRows.nth(i)
      // Folder name — font-mono span with title attribute
      const nameSpan = row.locator('span.font-mono[title]')
      await expect(nameSpan).toBeVisible()
      const folderName = await nameSpan.textContent()
      expect(folderName?.trim().length).toBeGreaterThan(0)

      // Count — the last <span> with font-semibold inside the row
      const countSpan = row.locator('span.font-semibold').last()
      await expect(countSpan).toBeVisible()
      const countText = await countSpan.textContent()
      expect(countText?.trim()).toMatch(/^[\d,]+$/)

      console.log(`    Folder ${i + 1}: "${folderName?.trim()}" — ${countText} files`)
    }
  })

  // ── 2. Folder Click Filters File Table ──────────────────────────

  test('clicking a folder filters file table and count matches', async ({ page, request }) => {
    await page.waitForTimeout(2000)

    // Get the first folder's count from the sidebar
    const firstFolder = page.locator('.overflow-y-auto .group.cursor-pointer').first()
    await expect(firstFolder).toBeVisible()

    const folderNameSpan = firstFolder.locator('span.font-mono[title]')
    const folderPath = await folderNameSpan.getAttribute('title')
    const countSpan = firstFolder.locator('span.font-semibold').last()
    const sidebarCountText = (await countSpan.textContent())?.trim().replace(/,/g, '') || '0'
    const sidebarCount = parseInt(sidebarCountText, 10)

    console.log(`\n  Clicking folder: "${folderPath}"`)
    console.log(`  Sidebar count: ${sidebarCount}`)

    // Click the folder to filter
    await firstFolder.click()
    await page.waitForTimeout(1000)

    // The file table footer shows "N files" — extract the number
    const filesLabel = page.locator('span.text-muted.flex-shrink-0', { hasText: /files$/ })
    await expect(filesLabel).toBeVisible()
    const filesText = (await filesLabel.textContent())?.trim() || ''
    // Extract number: "6,01,934 files" or "123 files" or "(top 250 of 500)"
    const match = filesText.match(/([\d,]+)\s*files/)
    const tableTotal = match ? parseInt(match[1].replace(/,/g, ''), 10) : 0

    console.log(`  File table total: ${tableTotal}`)

    // Cross-validate: sidebar count should match file table total
    expect(tableTotal).toBe(sidebarCount)

    // Also verify via API
    if (folderPath) {
      const apiRes = await request.get(
        `${BASE_URL}/api/triage/files/${jobId}?category=all&page=1&page_size=1&folder=${encodeURIComponent(folderPath)}`,
      )
      if (apiRes.ok()) {
        const apiBody = await apiRes.json()
        console.log(`  API total for folder: ${apiBody.total}`)
        expect(apiBody.total).toBe(sidebarCount)
      }
    }

    // A filter chip should appear showing the folder name
    const filterChips = page.locator('span.rounded-full.bg-accent\\/10')
    expect(await filterChips.count()).toBeGreaterThan(0)
  })

  // ── 3. Clear Folder Filter Restores Full Count ──────────────────

  test('clearing folder filter restores full file count', async ({ page }) => {
    // First, record the unfiltered total
    const filesLabel = page.locator('span.text-muted.flex-shrink-0', { hasText: /files$/ })
    await expect(filesLabel).toBeVisible()
    const unfilteredText = (await filesLabel.textContent())?.trim() || ''
    const unfilteredMatch = unfilteredText.match(/([\d,]+)\s*files/)
    totalAllFiles = unfilteredMatch ? parseInt(unfilteredMatch[1].replace(/,/g, ''), 10) : 0
    console.log(`\n  Unfiltered total: ${totalAllFiles}`)

    // Click a folder to filter
    await page.waitForTimeout(1500)
    const firstFolder = page.locator('.overflow-y-auto .group.cursor-pointer').first()
    if (await firstFolder.count() > 0) {
      await firstFolder.click()
      await page.waitForTimeout(1000)

      // Verify count changed (should be less than total)
      const filteredText = (await filesLabel.textContent())?.trim() || ''
      const filteredMatch = filteredText.match(/([\d,]+)\s*files/)
      const filteredCount = filteredMatch ? parseInt(filteredMatch[1].replace(/,/g, ''), 10) : 0
      console.log(`  Filtered count: ${filteredCount}`)
      expect(filteredCount).toBeLessThanOrEqual(totalAllFiles)

      // Clear the folder filter via the ✕ button on the filter chip
      const clearChipBtn = page.locator('span.rounded-full.bg-accent\\/10 button').first()
      if (await clearChipBtn.count() > 0) {
        await clearChipBtn.click()
        await page.waitForTimeout(1000)

        // Verify count restored
        const restoredText = (await filesLabel.textContent())?.trim() || ''
        const restoredMatch = restoredText.match(/([\d,]+)\s*files/)
        const restoredCount = restoredMatch ? parseInt(restoredMatch[1].replace(/,/g, ''), 10) : 0
        console.log(`  Restored count: ${restoredCount}`)
        expect(restoredCount).toBe(totalAllFiles)
      }
    }
  })

  // ── 4. Sidebar Pagination ───────────────────────────────────────

  test('sidebar folder pagination works (Prev / Next)', async ({ page }) => {
    await page.waitForTimeout(2000)

    // Sidebar pagination is at the bottom: "Prev  1 / N  (total)  Next"
    const sidebarPagination = page.locator('button', { hasText: 'Next' }).first()
    const prevBtn = page.locator('button', { hasText: 'Prev' }).first()

    // Check if pagination exists (only if > 20 folders)
    if (await sidebarPagination.isVisible()) {
      // Read page indicator "1 / N (total)"
      const pageIndicator = page.locator('span.text-muted', { hasText: /\d+\s*\/\s*\d+/ }).first()
      const pageText = (await pageIndicator.textContent())?.trim() || ''
      console.log(`\n  Sidebar pagination: ${pageText}`)

      const pageMatch = pageText.match(/(\d+)\s*\/\s*(\d+)/)
      const currentPage = pageMatch ? parseInt(pageMatch[1], 10) : 1
      const totalPages = pageMatch ? parseInt(pageMatch[2], 10) : 1

      expect(currentPage).toBe(1)
      expect(totalPages).toBeGreaterThan(1)

      // Prev should be disabled on page 1
      await expect(prevBtn).toBeDisabled()

      // Click Next
      await sidebarPagination.click()
      await page.waitForTimeout(1000)

      // Page should now be 2
      const newPageText = (await pageIndicator.textContent())?.trim() || ''
      const newMatch = newPageText.match(/(\d+)\s*\/\s*(\d+)/)
      const newPage = newMatch ? parseInt(newMatch[1], 10) : 0
      expect(newPage).toBe(2)
      console.log(`  After Next: ${newPageText}`)

      // Prev should now be enabled
      await expect(prevBtn).toBeEnabled()

      // Click Prev to go back
      await prevBtn.click()
      await page.waitForTimeout(1000)

      const backPageText = (await pageIndicator.textContent())?.trim() || ''
      const backMatch = backPageText.match(/(\d+)\s*\/\s*(\d+)/)
      expect(backMatch ? parseInt(backMatch[1], 10) : 0).toBe(1)
      console.log(`  After Prev: ${backPageText}`)
    } else {
      console.log('\n  Sidebar has only 1 page of folders — pagination not shown')
    }
  })

  // ── 5. File Table Pagination ────────────────────────────────────

  test('file table pagination navigates pages correctly', async ({ page }) => {
    // File table pagination: ‹ 1 2 3 ... N ›
    // The ‹ and › buttons are in the search/filter bar area
    const nextPageBtn = page.locator('button', { hasText: '›' }).last()
    const prevPageBtn = page.locator('button', { hasText: '‹' }).last()

    if (await nextPageBtn.isVisible()) {
      // Find the active page button (bg-accent)
      const activePage = page.locator('button.bg-accent.text-surface-0')
      const activePageText = (await activePage.textContent())?.trim() || '1'
      console.log(`\n  File table — current page: ${activePageText}`)
      expect(activePageText).toBe('1')

      // Prev should be disabled on page 1
      await expect(prevPageBtn).toBeDisabled()

      // Click Next (›)
      await nextPageBtn.click()
      await page.waitForTimeout(1500)

      // Active page should now be 2
      const newActivePage = page.locator('button.bg-accent.text-surface-0')
      const newPageText = (await newActivePage.textContent())?.trim() || ''
      expect(newPageText).toBe('2')
      console.log(`  After ›: page ${newPageText}`)

      // Prev should now be enabled
      await expect(prevPageBtn).toBeEnabled()

      // Click page 1 directly
      const page1Btn = page.locator('button.min-w-\\[28px\\]', { hasText: /^1$/ }).last()
      if (await page1Btn.count() > 0) {
        await page1Btn.click()
        await page.waitForTimeout(1000)
        const backPage = (await page.locator('button.bg-accent.text-surface-0').textContent())?.trim()
        expect(backPage).toBe('1')
        console.log(`  After clicking page 1: page ${backPage}`)
      }
    } else {
      console.log('\n  File table has only 1 page — pagination not shown')
    }
  })

  // ── 6. Category Tabs Show Correct Totals ────────────────────────

  test('category tabs show correct file counts matching API', async ({ page, request }) => {
    const categories = [
      { tab: 'All Files', apiCat: 'all' },
      { tab: 'Graphics', apiCat: 'images' },
      { tab: 'Media', apiCat: 'videos' },
    ]

    for (const { tab, apiCat } of categories) {
      // Click the tab
      const tabBtn = page.getByRole('button', { name: new RegExp(tab) }).first()
      await tabBtn.click()
      await page.waitForTimeout(1500)

      // Read the file count from the table footer "N files"
      const filesLabel = page.locator('span.text-muted.flex-shrink-0', { hasText: /files$/ })
      await expect(filesLabel).toBeVisible({ timeout: 5000 })
      const text = (await filesLabel.textContent())?.trim() || ''
      const match = text.match(/([\d,]+)\s*files/)
      const uiCount = match ? parseInt(match[1].replace(/,/g, ''), 10) : 0

      // Get count from API
      const apiRes = await request.get(
        `${BASE_URL}/api/triage/files/${jobId}?category=${apiCat}&page=1&page_size=1`,
      )
      const apiBody = await apiRes.json()
      const apiCount = apiBody.total || 0

      console.log(`  ${tab.padEnd(12)}: UI=${uiCount.toLocaleString().padStart(10)}, API=${apiCount.toLocaleString().padStart(10)}`)
      expect(uiCount).toBe(apiCount)
    }
  })

  // ── 7. Folder Counts Match API Per Category ─────────────────────

  test('sidebar folder counts match API for each category', async ({ page, request }) => {
    const categories = ['all', 'images', 'videos']

    for (const cat of categories) {
      // Switch to the right tab
      const tabMap: Record<string, string> = { all: 'All Files', images: 'Graphics', videos: 'Media' }
      await page.getByRole('button', { name: new RegExp(tabMap[cat]) }).first().click()
      await page.waitForTimeout(2000)

      // Get folders from API
      const apiRes = await request.get(
        `${BASE_URL}/api/triage/folders/${jobId}?category=${cat}&sort=count-desc&page=1&limit=5`,
      )
      if (!apiRes.ok()) continue
      const apiBody = await apiRes.json()
      const apiFolders = apiBody.folders || []

      console.log(`\n  [${cat}] API returned ${apiBody.total} folders, checking top ${apiFolders.length}:`)

      // For each API folder, verify clicking it produces the correct file count
      for (const af of apiFolders.slice(0, 3)) {
        const fileRes = await request.get(
          `${BASE_URL}/api/triage/files/${jobId}?category=${cat}&page=1&page_size=1&folder=${encodeURIComponent(af.folder)}`,
        )
        if (!fileRes.ok()) continue
        const fileBody = await fileRes.json()
        const fileCount = fileBody.total || 0

        const folderName = af.folder.split('/').pop() || af.folder
        console.log(`    ${folderName.substring(0, 40).padEnd(42)}: sidebar=${af.count}, files=${fileCount}`)

        // Folder count from sidebar should be <= file count from files API
        // (files API does prefix match including sub-folders, sidebar counts exact folder)
        expect(af.count).toBeLessThanOrEqual(fileCount)
      }
    }
  })

  // ── 8. Multiple Folder Selection ────────────────────────────────

  test('selecting multiple folders combines their file counts', async ({ page, request }) => {
    await page.waitForTimeout(2000)

    const folderRows = page.locator('.overflow-y-auto .group.cursor-pointer')
    const rowCount = await folderRows.count()

    if (rowCount >= 2) {
      // Get counts for first two folders
      const folder1 = folderRows.nth(0)
      const folder2 = folderRows.nth(1)

      const count1Text = (await folder1.locator('span.font-semibold').last().textContent())?.trim().replace(/,/g, '') || '0'
      const count2Text = (await folder2.locator('span.font-semibold').last().textContent())?.trim().replace(/,/g, '') || '0'
      const count1 = parseInt(count1Text, 10)
      const count2 = parseInt(count2Text, 10)

      console.log(`\n  Folder 1 count: ${count1}`)
      console.log(`  Folder 2 count: ${count2}`)

      // Click both folders
      await folder1.click()
      await page.waitForTimeout(500)
      await folder2.click()
      await page.waitForTimeout(1000)

      // Read combined file count
      const filesLabel = page.locator('span.text-muted.flex-shrink-0', { hasText: /files$/ })
      const text = (await filesLabel.textContent())?.trim() || ''
      const match = text.match(/([\d,]+)\s*files/)
      const combinedCount = match ? parseInt(match[1].replace(/,/g, ''), 10) : 0

      console.log(`  Combined file count: ${combinedCount}`)

      // Combined count includes sub-folder files via prefix match,
      // so it can exceed the sum of exact-folder sidebar counts.
      // Just verify it's a positive number and both folders are selected.
      expect(combinedCount).toBeGreaterThan(0)
      console.log(`  Sum of sidebar counts: ${count1 + count2} (combined may exceed due to sub-folder prefix match)`)

      // Badge should show "2 folders"
      const folderBadge = page.locator('span.badge', { hasText: '2 folders' })
      await expect(folderBadge).toBeVisible()

      // Clear all
      const clearBtn = page.locator('button', { hasText: /Clear all/ }).first()
      if (await clearBtn.isVisible()) {
        await clearBtn.click()
        await page.waitForTimeout(500)
      }
    } else {
      console.log('\n  Only 1 folder visible — skipping multi-select test')
    }
  })

  // ── 9. Sidebar Search Filters Folders ───────────────────────────

  test('sidebar search filters folder list', async ({ page }) => {
    await page.waitForTimeout(1500)

    // The sidebar search input has placeholder "Filter folders..."
    const sidebarSearch = page.locator('input[placeholder="Filter folders..."]')
    await expect(sidebarSearch).toBeVisible()

    // Count folders before search
    const foldersBefore = await page.locator('.overflow-y-auto .group.cursor-pointer').count()
    console.log(`\n  Folders before search: ${foldersBefore}`)

    // Type a search term
    await sidebarSearch.fill('Windows')
    await page.waitForTimeout(1000)

    const foldersAfter = await page.locator('.overflow-y-auto .group.cursor-pointer').count()
    console.log(`  Folders after "Windows" search: ${foldersAfter}`)

    // Should have fewer (or equal) folders
    expect(foldersAfter).toBeLessThanOrEqual(foldersBefore)

    // Clear search
    const clearSearchBtn = sidebarSearch.locator('..').locator('button')
    if (await clearSearchBtn.count() > 0) {
      await clearSearchBtn.click()
    } else {
      await sidebarSearch.fill('')
    }
    await page.waitForTimeout(500)

    const foldersRestored = await page.locator('.overflow-y-auto .group.cursor-pointer').count()
    console.log(`  Folders after clear: ${foldersRestored}`)
    expect(foldersRestored).toBe(foldersBefore)
  })

  // ── 10. File Table Row Count Matches Page Size ──────────────────

  test('file table shows correct number of rows per page', async ({ page, request }) => {
    const PAGE_SIZE = 200

    // Get total from API
    const apiRes = await request.get(
      `${BASE_URL}/api/triage/files/${jobId}?category=all&page=1&page_size=${PAGE_SIZE}`,
    )
    const apiBody = await apiRes.json()
    const apiTotal = apiBody.total || 0
    const apiPageFiles = (apiBody.files || []).length

    // Count visible rows in the table (tr elements with data-path attribute)
    await page.waitForTimeout(1500)
    const tableRows = page.locator('tbody tr[data-path]')
    const visibleRows = await tableRows.count()

    console.log(`\n  API total: ${apiTotal}`)
    console.log(`  API page files: ${apiPageFiles}`)
    console.log(`  Visible table rows: ${visibleRows}`)

    // Visible rows should match API page files
    const expectedRows = Math.min(apiTotal, PAGE_SIZE)
    expect(visibleRows).toBe(expectedRows)
    expect(visibleRows).toBe(apiPageFiles)
  })
})
