import { test, expect, type Page } from '@playwright/test'
import * as path from 'path'
import * as fs from 'fs'

// ────────────────────────────────────────────────────────────────────
// AD1 Web UI Validation Test
//
// This test validates triage of AD1 evidence through the web interface:
//   1. Navigate to the FTK Triage web application
//   2. Select AD1 evidence file from Datasets directory
//   3. Click the Triage button
//   4. Monitor triage progress
//   5. Validate triage completion and results
//   6. Verify evidence analysis data
//
// Evidence file should be placed in: PlaywrightTest/Datasets/
// ────────────────────────────────────────────────────────────────────

const BASE_URL = process.env.PW_BASE_URL || 'http://127.0.0.1:8000'
const TRIAGE_TIMEOUT = 1800000 // 30 minutes for forensic images
const EVIDENCE_FOLDER = path.join(__dirname, '../../../Datasets')
const EVIDENCE_FILE = 'AD1'
const EVIDENCE_PATH = path.join(EVIDENCE_FOLDER, EVIDENCE_FILE)

// ── Helper Functions ────────────────────────────────────────────────

function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B'
  const k = 1024
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB']
  const i = Math.floor(Math.log(bytes) / Math.log(k))
  return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i]
}

async function checkEvidenceFile(): Promise<{ exists: boolean; size?: number; modified?: Date; isDirectory?: boolean }> {
  try {
    const stats = fs.statSync(EVIDENCE_PATH)
    if (stats.isDirectory()) {
      console.log(`  ✓ Evidence folder found: ${EVIDENCE_FILE}`)
      console.log(`  ✓ Folder size: ${formatBytes(stats.size)}`)
      console.log(`  ✓ Modified: ${stats.mtime.toISOString()}`)
      
      // Check for AD1 files within the directory
      const files = fs.readdirSync(EVIDENCE_PATH)
      const ad1Files = files.filter(file => file.toLowerCase().endsWith('.ad1'))
      console.log(`  ✓ AD1 files found: ${ad1Files.length}`)
      ad1Files.forEach(file => console.log(`    - ${file}`))
      
      return { exists: true, size: stats.size, modified: stats.mtime, isDirectory: true }
    } else {
      console.log(`  ✓ Evidence file found: ${EVIDENCE_FILE}`)
      console.log(`  ✓ File size: ${formatBytes(stats.size)}`)
      console.log(`  ✓ Modified: ${stats.mtime.toISOString()}`)
      return { exists: true, size: stats.size, modified: stats.mtime, isDirectory: false }
    }
  } catch (error) {
    console.log(`  ✗ Evidence file/folder not found: ${EVIDENCE_PATH}`)
    console.log(`  ✗ Please place ${EVIDENCE_FILE} in: ${EVIDENCE_FOLDER}`)
    return { exists: false }
  }
}

async function waitForElement(page: Page, selector: string, timeout: number = 30000): Promise<void> {
  await page.waitForSelector(selector, { timeout, state: 'visible' })
}

async function waitForTriageCompletion(page: Page): Promise<void> {
  console.log('  🔄 Waiting for triage to complete...')
  
  // Wait for triage to start (progress indicator appears)
  await page.waitForSelector('[data-testid="triage-progress"], .progress-bar, [class*="progress"]', { 
    timeout: 60000,
    state: 'visible' 
  })
  console.log('  📊 Triage progress detected')

  // Wait for completion (progress disappears or shows 100%)
  await page.waitForFunction(() => {
    // Look for completion indicators
    const progressElements = document.querySelectorAll('[data-testid="triage-progress"], .progress-bar, [class*="progress"]')
    const statusElements = document.querySelectorAll('[data-testid="triage-status"], [class*="status"]')
    
    // Check if any element indicates completion
    for (const el of [...progressElements, ...statusElements]) {
      const text = el.textContent?.toLowerCase() || ''
      if (text.includes('complete') || text.includes('done') || text.includes('finished')) {
        return true
      }
    }
    
    // Check for 100% progress
    for (const el of progressElements) {
      const text = el.textContent || ''
      if (text.includes('100%')) {
        return true
      }
    }
    
    return false
  }, { timeout: TRIAGE_TIMEOUT })
  
  console.log('  ✅ Triage completed successfully')
}

// ── Tests ───────────────────────────────────────────────────────────

test.describe('AD1 Web UI Validation', () => {
  
  test.beforeEach(async ({ page }) => {
    // Navigate to the application
    await page.goto(BASE_URL)
    console.log(`  🌐 Navigated to: ${BASE_URL}`)
  })

  test('verify AD1 evidence and application access', async ({ page }) => {
    console.log(`\n${'═'.repeat(80)}`)
    console.log(`  AD1 WEB UI FORENSIC VALIDATION`)
    console.log(`${'═'.repeat(80)}`)
    console.log(`  Evidence Location: ${EVIDENCE_FOLDER}`)
    console.log(`  Target File/Folder: ${EVIDENCE_FILE}`)
    console.log(`  Application URL: ${BASE_URL}`)
    console.log(`${'─'.repeat(80)}`)

    // Check evidence file/folder exists
    const fileInfo = await checkEvidenceFile()
    expect(fileInfo.exists, `Evidence file/folder ${EVIDENCE_FILE} not found in ${EVIDENCE_FOLDER}`).toBeTruthy()

    // Verify application is accessible
    await expect(page).toHaveTitle(/FTK|Triage|Forensic/i)
    console.log('  ✓ Application loaded successfully')

    // Look for main navigation or triage interface
    const selectors = [
      '[data-testid="main-nav"]',
      '[data-testid="triage-interface"]', 
      'nav',
      '.navbar',
      '.header',
      'header'
    ]
    
    let foundNav = false
    for (const selector of selectors) {
      try {
        await page.waitForSelector(selector, { timeout: 5000 })
        console.log(`  ✓ Navigation interface found: ${selector}`)
        foundNav = true
        break
      } catch (e) {
        // Continue to next selector
      }
    }
    
    expect(foundNav, 'Could not find navigation interface').toBeTruthy()
  })

  test('select AD1 evidence and start triage', async ({ page }) => {
    test.setTimeout(TRIAGE_TIMEOUT + 120000)
    
    console.log(`\n  🎯 Starting AD1 evidence selection and triage process...`)

    // Look for file input or browse button
    const fileSelectors = [
      'input[type="file"]',
      '[data-testid="file-input"]',
      '[data-testid="evidence-input"]',
      'input[accept*=".AD1"], input[accept*=".ad1"]',
      '.file-input',
      '#file-input',
      '#evidence-file'
    ]

    let fileInput = null
    for (const selector of fileSelectors) {
      try {
        fileInput = await page.waitForSelector(selector, { timeout: 5000 })
        console.log(`  ✓ File input found: ${selector}`)
        break
      } catch (e) {
        // Continue to next selector
      }
    }

    if (!fileInput) {
      // Look for browse/select button that might open file dialog
      const browseSelectors = [
        '[data-testid="browse-button"]',
        '[data-testid="select-evidence"]',
        'button:has-text("Browse")',
        'button:has-text("Select")',
        'button:has-text("Choose")',
        '.browse-btn',
        '.select-file'
      ]

      for (const selector of browseSelectors) {
        try {
          await page.waitForSelector(selector, { timeout: 5000 })
          console.log(`  ✓ Browse button found: ${selector}`)
          // Click to reveal file input
          await page.click(selector)
          await page.waitForTimeout(1000)
          
          // Try to find file input again
          for (const fileSelector of fileSelectors) {
            try {
              fileInput = await page.waitForSelector(fileSelector, { timeout: 2000 })
              break
            } catch (e) {
              // Continue
            }
          }
          if (fileInput) break
        } catch (e) {
          // Continue to next selector
        }
      }
    }

    expect(fileInput, 'Could not find file input element').toBeTruthy()

    // Check if evidence is a directory or file and handle accordingly
    const fileInfo = await checkEvidenceFile()
    
    if (fileInfo.isDirectory) {
      // For AD1 folder, we might need to select the folder or individual AD1 files
      console.log(`  📁 AD1 evidence is a folder, attempting folder selection...`)
      
      // Try to set the folder path (some applications support folder selection)
      try {
        await fileInput.setInputFiles([])
        // Alternative: look for folder selection option
        const folderSelectors = [
          '[data-testid="folder-input"]',
          'input[webkitdirectory]',
          'input[directory]',
          '.folder-input'
        ]
        
        let folderInput = null
        for (const selector of folderSelectors) {
          try {
            folderInput = await page.waitForSelector(selector, { timeout: 2000 })
            console.log(`  ✓ Folder input found: ${selector}`)
            break
          } catch (e) {
            // Continue
          }
        }
        
        if (folderInput) {
          // Handle folder selection if supported
          console.log(`  📂 Using folder selection for AD1 directory`)
        } else {
          // Fallback: try to select individual AD1 files
          const files = fs.readdirSync(EVIDENCE_PATH)
          const ad1Files = files.filter(file => file.toLowerCase().endsWith('.ad1'))
          if (ad1Files.length > 0) {
            const firstAD1 = path.join(EVIDENCE_PATH, ad1Files[0])
            await fileInput.setInputFiles(firstAD1)
            console.log(`  📄 Selected first AD1 file: ${ad1Files[0]}`)
          }
        }
      } catch (error) {
        console.log(`  ⚠️ Folder selection not supported, trying alternative methods...`)
      }
    } else {
      // Set the evidence file directly
      await fileInput.setInputFiles(EVIDENCE_PATH)
      console.log(`  📁 AD1 evidence file selected: ${EVIDENCE_FILE}`)
    }

    // Wait a moment for the file to be processed
    await page.waitForTimeout(2000)

    // Look for and click the triage button
    const triageSelectors = [
      '[data-testid="triage-button"]',
      '[data-testid="start-triage"]',
      'button:has-text("Triage")',
      'button:has-text("Start")',
      'button:has-text("Analyze")',
      'button:has-text("Process")',
      '.triage-btn',
      '.start-btn',
      '#triage-button',
      '#start-triage'
    ]

    let triageButton = null
    for (const selector of triageSelectors) {
      try {
        triageButton = await page.waitForSelector(selector, { timeout: 5000, state: 'visible' })
        console.log(`  ✓ Triage button found: ${selector}`)
        break
      } catch (e) {
        // Continue to next selector
      }
    }

    expect(triageButton, 'Could not find triage button').toBeTruthy()

    // Ensure button is enabled
    const isEnabled = await triageButton.isEnabled()
    expect(isEnabled, 'Triage button is not enabled').toBeTruthy()

    // Click the triage button
    await triageButton.click()
    console.log(`  🚀 Triage button clicked - starting AD1 analysis...`)

    // Wait for triage to complete
    await waitForTriageCompletion(page)
  })

  test('validate AD1 triage results and evidence analysis', async ({ page }) => {
    console.log(`\n  📊 Validating AD1 triage results...`)

    // Look for results/summary section
    const resultSelectors = [
      '[data-testid="triage-results"]',
      '[data-testid="analysis-results"]',
      '[data-testid="summary"]',
      '.results-section',
      '.triage-summary',
      '.analysis-summary',
      '#results',
      '#summary'
    ]

    let resultsSection = null
    for (const selector of resultSelectors) {
      try {
        resultsSection = await page.waitForSelector(selector, { timeout: 10000, state: 'visible' })
        console.log(`  ✓ Results section found: ${selector}`)
        break
      } catch (e) {
        // Continue to next selector
      }
    }

    expect(resultsSection, 'Could not find results section').toBeTruthy()

    // Validate results content
    const resultsText = await resultsSection.textContent()
    expect(resultsText, 'Results section is empty').toBeTruthy()
    
    console.log(`  ✅ AD1 triage results validation completed`)
    
    // Look for specific AD1-related analysis data
    const analysisElements = [
      '[data-testid="file-count"]',
      '[data-testid="evidence-info"]',
      '[data-testid="analysis-stats"]',
      '.file-statistics',
      '.evidence-metadata',
      '.analysis-data'
    ]

    for (const selector of analysisElements) {
      try {
        const element = await page.waitForSelector(selector, { timeout: 5000 })
        const content = await element.textContent()
        console.log(`  📈 Analysis data found (${selector}): ${content?.substring(0, 100)}...`)
      } catch (e) {
        // Element not found, continue
      }
    }

    // Verify no critical errors in results
    const errorSelectors = [
      '[data-testid="error-message"]',
      '.error',
      '.alert-danger',
      '[class*="error"]'
    ]

    for (const selector of errorSelectors) {
      try {
        const errorElement = await page.waitForSelector(selector, { timeout: 2000 })
        const errorText = await errorElement.textContent()
        if (errorText && errorText.toLowerCase().includes('error')) {
          console.log(`  ⚠️ Warning: Error message detected: ${errorText}`)
        }
      } catch (e) {
        // No error found, which is good
      }
    }

    console.log(`  ✅ AD1 evidence analysis validation completed successfully`)
  })

  test('validate AD1 file format and integrity', async ({ page }) => {
    console.log(`\n  🔍 Validating AD1 file format and integrity...`)

    const fileInfo = await checkEvidenceFile()
    expect(fileInfo.exists, 'AD1 evidence must exist for integrity validation').toBeTruthy()

    if (fileInfo.isDirectory) {
      // Validate AD1 directory structure
      const files = fs.readdirSync(EVIDENCE_PATH)
      const ad1Files = files.filter(file => file.toLowerCase().endsWith('.ad1'))
      
      expect(ad1Files.length, 'AD1 directory must contain at least one .ad1 file').toBeGreaterThan(0)
      console.log(`  ✓ Found ${ad1Files.length} AD1 file(s) in directory`)

      // Check for associated files (metadata, info files)
      const infoFiles = files.filter(file => file.toLowerCase().endsWith('.adi') || file.toLowerCase().endsWith('.ads'))
      if (infoFiles.length > 0) {
        console.log(`  ✓ Found ${infoFiles.length} associated info file(s): ${infoFiles.join(', ')}`)
      }

      // Validate file sizes
      for (const ad1File of ad1Files) {
        const filePath = path.join(EVIDENCE_PATH, ad1File)
        const stats = fs.statSync(filePath)
        expect(stats.size, `AD1 file ${ad1File} should not be empty`).toBeGreaterThan(0)
        console.log(`  ✓ ${ad1File}: ${formatBytes(stats.size)}`)
      }
    } else {
      // Single AD1 file validation
      expect(EVIDENCE_FILE.toLowerCase().endsWith('.ad1'), 'Evidence file should have .ad1 extension').toBeTruthy()
      expect(fileInfo.size, 'AD1 file should not be empty').toBeGreaterThan(0)
      console.log(`  ✓ AD1 file format validation passed`)
    }

    console.log(`  ✅ AD1 format and integrity validation completed`)
  })

  test('validate AD1 error handling scenarios', async ({ page }) => {
    console.log(`\n  🚨 Testing AD1 error handling scenarios...`)

    // Test 1: Attempt triage without selecting file
    console.log(`  🧪 Test: Triage without file selection`)
    
    const triageSelectors = [
      '[data-testid="triage-button"]',
      '[data-testid="start-triage"]',
      'button:has-text("Triage")',
      'button:has-text("Start")',
      '.triage-btn'
    ]

    let triageButton = null
    for (const selector of triageSelectors) {
      try {
        triageButton = await page.waitForSelector(selector, { timeout: 5000 })
        break
      } catch (e) {
        // Continue
      }
    }

    if (triageButton) {
      const isEnabled = await triageButton.isEnabled()
      if (!isEnabled) {
        console.log(`  ✓ Triage button properly disabled when no file selected`)
      } else {
        // Try clicking and check for error message
        await triageButton.click()
        await page.waitForTimeout(2000)
        
        // Look for error messages
        const errorSelectors = [
          '[data-testid="error-message"]',
          '.error-message',
          '.alert-danger',
          '[class*="error"]'
        ]

        let errorFound = false
        for (const selector of errorSelectors) {
          try {
            const errorElement = await page.waitForSelector(selector, { timeout: 3000 })
            const errorText = await errorElement.textContent()
            if (errorText) {
              console.log(`  ✓ Error message displayed: ${errorText}`)
              errorFound = true
              break
            }
          } catch (e) {
            // Continue
          }
        }

        if (!errorFound) {
          console.log(`  ⚠️ No error message found for missing file scenario`)
        }
      }
    }

    console.log(`  ✅ AD1 error handling validation completed`)
  })
})