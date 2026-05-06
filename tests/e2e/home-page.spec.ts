import { expect, test } from '@playwright/test'

// ────────────────────────────────────────────────────────────────────
// Home Page (DrivesPage) — validates the landing page UI elements,
// header, navigation, settings panel, path input, drive grid,
// recent jobs table, and CAID Lookup Builder link.
//
// Assumes the server is running on PW_BASE_URL (default 127.0.0.1:8000).
// ────────────────────────────────────────────────────────────────────

const BASE_URL = process.env.PW_BASE_URL || 'http://127.0.0.1:8000'

test.describe('Home Page — DrivesPage UI Validation', () => {

  test.beforeEach(async ({ page }) => {
    await page.goto(BASE_URL)
    await page.waitForLoadState('networkidle')
  })

  // ── Header ──────────────────────────────────────────────────────

  test('header displays Exterro Forensic Triage branding', async ({ page }) => {
    const header = page.locator('header')
    await expect(header).toBeVisible()
    await expect(header.locator('text=Exterro Forensic Triage')).toBeVisible()
  })

  test('header shows app version', async ({ page }) => {
    // Version is fetched from /api/version and rendered as "vX.Y.Z"
    const versionSpan = page.locator('header span.font-mono').first()
    await expect(versionSpan).toBeVisible({ timeout: 5000 })
    const text = await versionSpan.textContent()
    expect(text).toMatch(/^v/)
  })

  test('CAID Lookup Builder button is visible and navigates', async ({ page }) => {
    const caidBtn = page.getByRole('button', { name: /CAID Lookup Builder/ })
    await expect(caidBtn).toBeVisible()
    await caidBtn.click()
    await expect(page).toHaveURL(/\/createcaidlookup/)
    // Navigate back
    await page.goBack()
    await expect(page).toHaveURL(/\/$/)
  })

  test('Settings button is visible and toggles settings panel', async ({ page }) => {
    const settingsBtn = page.getByRole('button', { name: /^Settings/ })
    await expect(settingsBtn).toBeVisible()

    // Open settings
    await settingsBtn.click()
    await expect(page.getByText('AI Settings')).toBeVisible()

    // Close settings via Done button
    const doneBtn = page.getByRole('button', { name: /^Done$/ })
    await expect(doneBtn).toBeVisible()
    await doneBtn.click()
    await expect(page.getByText('AI Settings')).not.toBeVisible()
  })

  test('Refresh button is visible and clickable', async ({ page }) => {
    const refreshBtn = page.getByRole('button', { name: /Refresh/ })
    await expect(refreshBtn).toBeVisible()
    await refreshBtn.click()
    // Should not error — page reloads drives and jobs
    await page.waitForTimeout(1000)
    await expect(page.locator('header')).toBeVisible()
  })

  // ── Path / Image Input ──────────────────────────────────────────

  test('manual path input field is visible with correct placeholder', async ({ page }) => {
    const input = page.locator('input[placeholder*="server"]')
    await expect(input).toBeVisible()
    const placeholder = await input.getAttribute('placeholder')
    expect(placeholder).toContain('server')
    expect(placeholder).toContain('.e01')
  })

  test('Triage button is disabled when path input is empty', async ({ page }) => {
    const triageBtn = page.getByRole('button', { name: /^Triage/ })
    await expect(triageBtn).toBeVisible()
    await expect(triageBtn).toBeDisabled()
  })

  test('Triage button enables when path is entered', async ({ page }) => {
    const input = page.locator('input[placeholder*="server"]')
    await input.fill('C:\\test\\path')
    const triageBtn = page.getByRole('button', { name: /^Triage/ })
    await expect(triageBtn).toBeEnabled()
  })

  test('helper text for path input is visible', async ({ page }) => {
    await expect(page.getByText(/Folder, network share, raw device path/)).toBeVisible()
  })

  // ── Drive Selection Divider ─────────────────────────────────────

  test('drive selection divider text is visible', async ({ page }) => {
    await expect(page.getByText('or select a detected drive')).toBeVisible()
  })

  // ── Settings Panel Navigation ───────────────────────────────────

  test('settings panel renders all navigation sections', async ({ page }) => {
    await page.getByRole('button', { name: /^Settings/ }).click()
    await expect(page.getByText('AI Settings')).toBeVisible()

    const navItems = [
      'License', 'General', 'Video Frames', 'Captions',
      'Transcribe', 'Faces', 'Media Scan', 'Search', 'FTK/FTKC',
    ]

    for (const label of navItems) {
      const navBtn = page.getByRole('button', { name: new RegExp(`^${label}$`) })
      await expect(navBtn).toBeVisible()
      await navBtn.click()
      await page.waitForTimeout(150)
    }

    // Verify Media Scan section heading renders
    await page.getByRole('button', { name: /^Media Scan$/ }).click()
    await expect(page.getByRole('heading', { name: /Quick Media Scan/ })).toBeVisible()

    // Close
    await page.getByRole('button', { name: /^Done$/ }).click()
    await expect(page.getByText('AI Settings')).not.toBeVisible()
  })

  test('License section shows license status', async ({ page }) => {
    await page.getByRole('button', { name: /^Settings/ }).click()
    await page.getByRole('button', { name: /^License$/ }).click()
    // Should show either "Active" or "No license activated"
    await expect(page.getByRole('heading', { name: 'License' })).toBeVisible()
  })

  test('General section shows Ollama and CPU settings', async ({ page }) => {
    await page.getByRole('button', { name: /^Settings/ }).click()
    await page.getByRole('button', { name: /^General$/ }).click()
    await expect(page.getByText('Ollama', { exact: true })).toBeVisible()
    await expect(page.getByText(/CPU Threads/)).toBeVisible()
    await expect(page.getByText(/AI Models/)).toBeVisible()
    await page.getByRole('button', { name: /^Done$/ }).click()
  })

  // ── Recent Jobs Table ───────────────────────────────────────────

  test('recent jobs section renders when jobs exist', async ({ page }) => {
    // Check if "Recent Jobs" heading exists (only if there are jobs)
    const jobsHeading = page.getByText('Recent Jobs')
    const hasJobs = await jobsHeading.count() > 0

    if (hasJobs) {
      await expect(jobsHeading).toBeVisible()

      // Validate table headers
      const table = page.locator('table')
      await expect(table).toBeVisible()
      await expect(table.locator('th', { hasText: 'Drive' })).toBeVisible()
      await expect(table.locator('th', { hasText: 'Status' })).toBeVisible()
      await expect(table.locator('th', { hasText: 'Progress' })).toBeVisible()
      await expect(table.locator('th', { hasText: 'Started' })).toBeVisible()

      // Validate at least one job row exists
      const rows = table.locator('tbody tr')
      expect(await rows.count()).toBeGreaterThan(0)

      // Check that done jobs have a "View" button
      const doneRows = rows.filter({ hasText: 'done' })
      if (await doneRows.count() > 0) {
        const viewBtn = doneRows.first().getByRole('button', { name: /View/ })
        await expect(viewBtn).toBeVisible()
      }
    }
  })

  // ── API Health Checks ───────────────────────────────────────────

  test('API /api/version returns valid version', async ({ request }) => {
    const res = await request.get(`${BASE_URL}/api/version`)
    expect(res.ok()).toBeTruthy()
    const body = await res.json()
    expect(body).toHaveProperty('version')
  })

  test('API /api/drives returns drive list', async ({ request }) => {
    const res = await request.get(`${BASE_URL}/api/drives`)
    expect(res.ok()).toBeTruthy()
    const body = await res.json()
    expect(body).toHaveProperty('ok')
  })

  test('API /api/jobs returns job list', async ({ request }) => {
    const res = await request.get(`${BASE_URL}/api/jobs`)
    expect(res.ok()).toBeTruthy()
    const body = await res.json()
    expect(body).toHaveProperty('jobs')
    expect(Array.isArray(body.jobs)).toBe(true)
  })
})
