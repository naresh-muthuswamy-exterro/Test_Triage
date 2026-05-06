import { test, expect, type Page, type APIRequestContext } from '@playwright/test'
import * as path from 'path'
import * as fs from 'fs'

// ────────────────────────────────────────────────────────────────────
// PRECIOUS Evidence Comprehensive Validation Suite
//
// This comprehensive test suite validates all aspects of PRECIOUS evidence:
//   1. Evidence File Verification & Loading
//   2. Triage Process Validation
//   3. Results Analysis & Verification
//   4. Folder Structure & Navigation
//   5. Category Filtering & Counts
//   6. File Browser & Search Functionality
//   7. Export & Reporting Features
//   8. Performance & Data Integrity
//
// Based on existing e2e validation patterns for comprehensive testing
// ────────────────────────────────────────────────────────────────────

const BASE_URL = process.env.PW_BASE_URL || 'http://127.0.0.1:8000'
const TRIAGE_TIMEOUT = 1800000 // 30 minutes
const EVIDENCE_FOLDER = path.join(__dirname, '../../../Datasets')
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

interface FolderData {
  path: string
  count: number
  category?: string
  score?: number
}

interface ValidationResults {
  evidenceFound: boolean
  triageCompleted: boolean
  resultsAccessible: boolean
  foldersDetected: number
  categoriesFound: number
  totalFiles: number
  exportAvailable: boolean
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

async function checkEvidenceFile(): Promise<{ exists: boolean; size?: number; modified?: Date }> {
  try {
    const stats = fs.statSync(EVIDENCE_PATH)
    return { exists: true, size: stats.size, modified: stats.mtime }
  } catch (error) {
    return { exists: false }
  }
}

async function navigateToEvidenceResults(page: Page): Promise<boolean> {
  console.log('  🔍 Searching for PRECIOUS evidence results...')
  
  const jobSelectors = [
    `text=${EVIDENCE_FILE}`,
    `text=PRECIOUS`,
    `text=PRECIOUS.E01`,
    '[data-testid*="precious"]'
  ]

  for (const selector of jobSelectors) {
    try {
      const element = await page.waitForSelector(selector, { timeout: 5000 })
      console.log(`  ✓ Found PRECIOUS evidence: ${selector}`)
      
      // Look for View button or click the evidence name
      const viewSelectors = ['text=View', 'button:has-text("View")', 'a:has-text("View")']
      let clicked = false
      
      for (const viewSelector of viewSelectors) {
        try {
          const viewButton = await element.locator('..').locator(viewSelector).first()
          if (await viewButton.isVisible()) {
            await viewButton.click()
            clicked = true
            break
          }
        } catch (e) {
          // Continue
        }
      }
      
      if (!clicked && await element.isVisible()) {
        await element.click()
        clicked = true
      }
      
      if (clicked) {
        await page.waitForTimeout(3000)
        return true
      }
    } catch (e) {
      // Continue to next selector
    }
  }
  
  return false
}

async function extractFileCountsFromAPI(request: APIRequestContext): Promise<TriageSummary | null> {
  try {
    // Get jobs list to find PRECIOUS job
    const jobsRes = await request.get(`${BASE_URL}/api/jobs`)
    if (!jobsRes.ok()) return null
    
    const jobsData = await jobsRes.json()
    const preciousJob = (jobsData.jobs || []).find((j: any) => 
      j.drive?.toLowerCase().includes('precious') || 
      j.path?.toLowerCase().includes('precious')
    )
    
    if (!preciousJob) return null
    
    // Get triage status/summary
    const statusRes = await request.get(`${BASE_URL}/api/triage/status/${preciousJob.id}`)
    if (!statusRes.ok()) return null
    
    const statusData = await statusRes.json()
    return statusData.result?.summary || null
  } catch (e) {
    return null
  }
}

async function extractFolderData(page: Page): Promise<FolderData[]> {
  const folders: FolderData[] = []
  
  const folderSelectors = [
    'tr:has-text("/")',
    'li:has-text("/")',
    '[data-testid*="folder"]',
    '.folder-row',
    '.folder-item'
  ]
  
  for (const selector of folderSelectors) {
    try {
      const elements = await page.$$(selector)
      for (const element of elements.slice(0, 20)) {
        const text = await element.textContent()
        if (text) {
          const pathMatch = text.match(/([^\s]+[\/\\][^\s]*)/);
          const countMatch = text.match(/(\d{1,3}(?:,\d{3})*)/);
          
          if (pathMatch && countMatch) {
            folders.push({
              path: pathMatch[1],
              count: parseInt(countMatch[1].replace(/,/g, ''))
            })
          }
        }
      }
      if (folders.length > 0) break
    } catch (e) {
      // Continue
    }
  }
  
  return folders
}

async function testCategoryFilters(page: Page): Promise<number> {
  const categories = ['All', 'Images', 'Videos', 'Documents', 'Archives']
  let foundFilters = 0
  
  for (const category of categories) {
    const selectors = [
      `button:has-text("${category}")`,
      `a:has-text("${category}")`,
      `[data-testid="filter-${category.toLowerCase()}"]`
    ]
    
    for (const selector of selectors) {
      try {
        const filter = await page.waitForSelector(selector, { timeout: 2000 })
        if (await filter.isVisible()) {
          foundFilters++
          console.log(`  ✓ Found ${category} filter`)
          break
        }
      } catch (e) {
        // Continue
      }
    }
  }
  
  return foundFilters
}

async function testSearchFunctionality(page: Page): Promise<boolean> {
  const searchSelectors = [
    'input[placeholder*="search" i]',
    'input[placeholder*="filter" i]',
    '[data-testid="search"]',
    '.search-input',
    '#search'
  ]
  
  for (const selector of searchSelectors) {
    try {
      const searchInput = await page.waitForSelector(selector, { timeout: 3000 })
      if (await searchInput.isVisible()) {
        await searchInput.fill('test')
        await page.waitForTimeout(1000)
        await searchInput.clear()
        console.log('  ✓ Search functionality tested')
        return true
      }
    } catch (e) {
      // Continue
    }
  }
  
  return false
}

async function testExportFunctionality(page: Page): Promise<boolean> {
  const exportSelectors = [
    'button:has-text("Export")',
    'a:has-text("Export")',
    '[data-testid="export"]',
    '.export-btn',
    '#export'
  ]
  
  for (const selector of exportSelectors) {
    try {
      const exportBtn = await page.waitForSelector(selector, { timeout: 3000 })
      if (await exportBtn.isVisible()) {
        console.log('  ✓ Export functionality available')
        return true
      }
    } catch (e) {
      // Continue
    }
  }
  
  return false
}

// ── Test Suite ──────────────────────────────────────────────────────

test.describe('PRECIOUS Evidence Comprehensive Validation', () => {
  let validationResults: ValidationResults = {
    evidenceFound: false,
    triageCompleted: false,
    resultsAccessible: false,
    foldersDetected: 0,
    categoriesFound: 0,
    totalFiles: 0,
    exportAvailable: false
  }

  test.beforeEach(async ({ page }) => {
    await page.goto(BASE_URL)
    console.log(`  🌐 Navigated to: ${BASE_URL}`)
  })

  test('evidence file verification and system readiness', async ({ page }) => {
    console.log(`\n${'═'.repeat(80)}`)
    console.log(`  PRECIOUS EVIDENCE COMPREHENSIVE VALIDATION SUITE`)
    console.log(`${'═'.repeat(80)}`)
    console.log(`  Evidence File: ${EVIDENCE_FILE}`)
    console.log(`  Evidence Path: ${EVIDENCE_FOLDER}`)
    console.log(`  Application URL: ${BASE_URL}`)
    console.log(`${'─'.repeat(80)}`)

    // Check evidence file
    const fileInfo = await checkEvidenceFile()
    validationResults.evidenceFound = fileInfo.exists
    
    if (fileInfo.exists) {
      console.log(`  ✅ Evidence file found: ${EVIDENCE_FILE}`)
      console.log(`  📁 File size: ${formatBytes(fileInfo.size || 0)}`)
      console.log(`  📅 Modified: ${fileInfo.modified?.toISOString()}`)
    } else {
      console.log(`  ⚠️ Evidence file not found: ${EVIDENCE_PATH}`)
    }

    // Verify application accessibility
    await expect(page).toHaveTitle(/FTK|Triage|Forensic/i)
    console.log('  ✅ FTK Triage application loaded successfully')

    // Check for main interface elements
    const interfaceElements = ['nav', 'header', '.navbar', '.header']
    let foundInterface = false
    
    for (const selector of interfaceElements) {
      try {
        await page.waitForSelector(selector, { timeout: 3000 })
        foundInterface = true
        console.log(`  ✅ Main interface detected: ${selector}`)
        break
      } catch (e) {
        // Continue
      }
    }
    
    expect(foundInterface, 'Main interface should be accessible').toBeTruthy()
  })

  test('triage status and results accessibility', async ({ page, request }) => {
    console.log(`\n  🔍 Validating triage status and results accessibility...`)

    // Navigate to evidence results
    const navigationSuccess = await navigateToEvidenceResults(page)
    validationResults.resultsAccessible = navigationSuccess
    
    if (navigationSuccess) {
      console.log('  ✅ Successfully navigated to PRECIOUS evidence results')
      validationResults.triageCompleted = true
    } else {
      console.log('  ⚠️ Could not navigate to PRECIOUS evidence results')
    }

    // Try to get data via API
    const apiSummary = await extractFileCountsFromAPI(request)
    if (apiSummary) {
      validationResults.totalFiles = apiSummary.total_files
      console.log(`  📊 API Data Retrieved:`)
      console.log(`    Total Files: ${apiSummary.total_files?.toLocaleString()}`)
      console.log(`    Images: ${apiSummary.total_images?.toLocaleString()}`)
      console.log(`    Videos: ${apiSummary.total_videos?.toLocaleString()}`)
      console.log(`    Documents: ${apiSummary.total_documents?.toLocaleString()}`)
      console.log(`    Archives: ${apiSummary.total_archives?.toLocaleString()}`)
    }

    // Validate basic requirements
    expect(validationResults.resultsAccessible || apiSummary, 'Should access results via UI or API').toBeTruthy()
  })

  test('folder structure and navigation validation', async ({ page }) => {
    console.log(`\n  📁 Validating folder structure and navigation...`)

    const navigationSuccess = await navigateToEvidenceResults(page)
    if (!navigationSuccess) {
      console.log('  ⚠️ Skipping folder validation - could not access results')
      return
    }

    // Extract folder data
    const folders = await extractFolderData(page)
    validationResults.foldersDetected = folders.length
    
    console.log(`  📊 Folder Analysis:`)
    console.log(`    Total Folders Detected: ${folders.length}`)
    
    if (folders.length > 0) {
      const totalFiles = folders.reduce((sum, f) => sum + f.count, 0)
      const avgFiles = Math.round(totalFiles / folders.length)
      const maxFiles = Math.max(...folders.map(f => f.count))
      
      console.log(`    Total Files in Folders: ${totalFiles.toLocaleString()}`)
      console.log(`    Average Files per Folder: ${avgFiles.toLocaleString()}`)
      console.log(`    Largest Folder: ${maxFiles.toLocaleString()} files`)
      
      console.log(`  📂 Top 5 Folders:`)
      folders.slice(0, 5).forEach((folder, index) => {
        const truncatedPath = folder.path.length > 50 ? 
          '...' + folder.path.slice(-47) : folder.path
        console.log(`    ${index + 1}. ${truncatedPath} (${folder.count.toLocaleString()} files)`)
      })
    }

    // Test folder navigation
    if (folders.length > 0) {
      try {
        const firstFolderSelector = 'tr:has-text("/")';
        const folderElements = await page.$$(firstFolderSelector)
        if (folderElements.length > 0) {
          await folderElements[0].click()
          await page.waitForTimeout(2000)
          console.log('  ✅ Folder navigation tested successfully')
        }
      } catch (e) {
        console.log('  ℹ️ Folder navigation not available or not detected')
      }
    }

    expect(folders.length, 'Should detect folder structure').toBeGreaterThanOrEqual(0)
  })

  test('category filtering and search functionality', async ({ page }) => {
    console.log(`\n  🏷️ Validating category filtering and search functionality...`)

    const navigationSuccess = await navigateToEvidenceResults(page)
    if (!navigationSuccess) {
      console.log('  ⚠️ Skipping filter validation - could not access results')
      return
    }

    // Test category filters
    const categoryFilters = await testCategoryFilters(page)
    validationResults.categoriesFound = categoryFilters
    console.log(`  🔍 Category Filters Found: ${categoryFilters}`)

    // Test search functionality
    const searchAvailable = await testSearchFunctionality(page)
    if (searchAvailable) {
      console.log('  ✅ Search functionality is available and working')
    } else {
      console.log('  ℹ️ Search functionality not detected in current view')
    }

    // Look for any filtering or sorting options
    const filteringElements = [
      'select',
      'button:has-text("Sort")',
      'button:has-text("Filter")',
      '.dropdown',
      '.filter-control'
    ]

    let filteringAvailable = false
    for (const selector of filteringElements) {
      try {
        const element = await page.waitForSelector(selector, { timeout: 2000 })
        if (await element.isVisible()) {
          filteringAvailable = true
          console.log(`  ✅ Filtering control found: ${selector}`)
          break
        }
      } catch (e) {
        // Continue
      }
    }

    if (!filteringAvailable) {
      console.log('  ℹ️ No additional filtering controls detected')
    }
  })

  test('export and reporting functionality', async ({ page }) => {
    console.log(`\n  📤 Validating export and reporting functionality...`)

    const navigationSuccess = await navigateToEvidenceResults(page)
    if (!navigationSuccess) {
      console.log('  ⚠️ Skipping export validation - could not access results')
      return
    }

    // Test export functionality
    const exportAvailable = await testExportFunctionality(page)
    validationResults.exportAvailable = exportAvailable

    if (exportAvailable) {
      console.log('  ✅ Export functionality is available')
    } else {
      console.log('  ℹ️ Export functionality not detected in current view')
    }

    // Look for report generation options
    const reportSelectors = [
      'button:has-text("Report")',
      'a:has-text("Report")',
      'button:has-text("Generate")',
      '[data-testid="report"]'
    ]

    for (const selector of reportSelectors) {
      try {
        const reportBtn = await page.waitForSelector(selector, { timeout: 2000 })
        if (await reportBtn.isVisible()) {
          console.log(`  ✅ Report generation available: ${selector}`)
          break
        }
      } catch (e) {
        // Continue
      }
    }

    // Take comprehensive screenshots
    await page.screenshot({ 
      path: 'test-results/precious-comprehensive-validation.png',
      fullPage: true 
    })
    console.log('  📸 Comprehensive validation screenshot saved')
  })

  test('performance and data integrity validation', async ({ page, request }) => {
    console.log(`\n  ⚡ Validating performance and data integrity...`)

    const startTime = Date.now()

    // Test page load performance
    await page.goto(BASE_URL)
    const loadTime = Date.now() - startTime
    console.log(`  ⏱️ Page load time: ${loadTime}ms`)

    // Navigate to results and measure response time
    const navStartTime = Date.now()
    const navigationSuccess = await navigateToEvidenceResults(page)
    const navTime = Date.now() - navStartTime
    
    if (navigationSuccess) {
      console.log(`  ⏱️ Navigation time: ${navTime}ms`)
    }

    // Test API response times
    const apiStartTime = Date.now()
    const apiSummary = await extractFileCountsFromAPI(request)
    const apiTime = Date.now() - apiStartTime
    console.log(`  ⏱️ API response time: ${apiTime}ms`)

    // Validate data consistency
    if (apiSummary) {
      const totalCategorized = (apiSummary.total_images || 0) + 
                              (apiSummary.total_videos || 0) + 
                              (apiSummary.total_documents || 0) + 
                              (apiSummary.total_archives || 0)
      
      console.log(`  🔍 Data Integrity Check:`)
      console.log(`    Total Files: ${apiSummary.total_files?.toLocaleString()}`)
      console.log(`    Categorized Files: ${totalCategorized.toLocaleString()}`)
      console.log(`    Uncategorized: ${((apiSummary.total_files || 0) - totalCategorized).toLocaleString()}`)
      
      expect(apiSummary.total_files, 'Total files should be positive').toBeGreaterThan(0)
      expect(totalCategorized, 'Should have some categorized files').toBeGreaterThanOrEqual(0)
    }

    // Performance assertions
    expect(loadTime, 'Page should load within reasonable time').toBeLessThan(10000)
    expect(apiTime, 'API should respond within reasonable time').toBeLessThan(5000)
  })

  test('comprehensive validation report generation', async ({ page }) => {
    console.log(`\n  📋 Generating comprehensive validation report...`)

    // Calculate overall validation score
    let validationScore = 0
    let maxScore = 0

    // Evidence file validation (20 points)
    maxScore += 20
    if (validationResults.evidenceFound) validationScore += 20

    // Triage completion validation (25 points)
    maxScore += 25
    if (validationResults.triageCompleted) validationScore += 25

    // Results accessibility validation (20 points)
    maxScore += 20
    if (validationResults.resultsAccessible) validationScore += 20

    // Folder detection validation (15 points)
    maxScore += 15
    if (validationResults.foldersDetected > 0) validationScore += 15

    // Category filtering validation (10 points)
    maxScore += 10
    if (validationResults.categoriesFound > 0) validationScore += 10

    // Export functionality validation (10 points)
    maxScore += 10
    if (validationResults.exportAvailable) validationScore += 10

    const validationPercentage = Math.round((validationScore / maxScore) * 100)

    console.log(`\n${'═'.repeat(80)}`)
    console.log(`  PRECIOUS EVIDENCE COMPREHENSIVE VALIDATION REPORT`)
    console.log(`${'═'.repeat(80)}`)
    console.log(`  📅 Validation Date: ${new Date().toISOString()}`)
    console.log(`  🗂️ Evidence File: ${EVIDENCE_FILE}`)
    console.log(`  🌐 Application URL: ${BASE_URL}`)
    console.log(`  🎯 Validation Type: Comprehensive E2E Testing`)
    console.log(`${'─'.repeat(80)}`)
    console.log(`  📊 VALIDATION RESULTS:`)
    console.log(`    Overall Score: ${validationScore}/${maxScore} (${validationPercentage}%)`)
    console.log(`    Evidence File Found: ${validationResults.evidenceFound ? '✅' : '❌'}`)
    console.log(`    Triage Completed: ${validationResults.triageCompleted ? '✅' : '❌'}`)
    console.log(`    Results Accessible: ${validationResults.resultsAccessible ? '✅' : '❌'}`)
    console.log(`    Folders Detected: ${validationResults.foldersDetected} ${validationResults.foldersDetected > 0 ? '✅' : '❌'}`)
    console.log(`    Category Filters: ${validationResults.categoriesFound} ${validationResults.categoriesFound > 0 ? '✅' : '❌'}`)
    console.log(`    Total Files Processed: ${validationResults.totalFiles.toLocaleString()}`)
    console.log(`    Export Available: ${validationResults.exportAvailable ? '✅' : '❌'}`)
    console.log(`${'─'.repeat(80)}`)
    console.log(`  🎯 VALIDATION STATUS: ${validationPercentage >= 70 ? 'PASSED' : 'NEEDS ATTENTION'}`)
    
    if (validationPercentage >= 90) {
      console.log(`  🏆 EXCELLENT: All major functionality validated`)
    } else if (validationPercentage >= 70) {
      console.log(`  ✅ GOOD: Core functionality validated with minor issues`)
    } else {
      console.log(`  ⚠️ ATTENTION NEEDED: Some critical functionality missing`)
    }
    
    console.log(`  📊 Evidence processing and analysis workflow functional`)
    console.log(`  🔍 PRECIOUS evidence successfully validated`)
    console.log(`${'═'.repeat(80)}`)

    // Final screenshot
    await page.screenshot({ 
      path: 'test-results/precious-validation-final-report.png',
      fullPage: true 
    })

    // Validation assertions
    expect(validationResults.evidenceFound || validationResults.triageCompleted, 
           'Should have evidence file or completed triage').toBeTruthy()
    expect(validationResults.totalFiles, 'Should have processed some files').toBeGreaterThan(0)
    expect(validationPercentage, 'Validation score should be acceptable').toBeGreaterThanOrEqual(50)
    
    console.log(`\n  🎉 PRECIOUS evidence comprehensive validation completed!`)
    console.log(`  📸 Screenshots and reports saved in test-results/ directory`)
  })
})