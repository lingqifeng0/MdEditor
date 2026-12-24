import { expect, test } from '@playwright/test'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import {
  closeElectronWithoutSaving,
  expectNoRendererErrors,
  getMarkdownContent,
  launchElectron,
  waitForEditor,
  waitForMenuReady
} from './helpers'

const WIDE_SVG_1920X1080 = '<svg xmlns="http://www.w3.org/2000/svg" width="1920" height="1080"><rect width="1920" height="1080" fill="#2563eb"/></svg>'

const SAMPLE_DOC = [
  '# Collapsible Details & Code Block Smoke',
  '',
  'Intro paragraph for caret parking.',
  '',
  '- **第 16～21 行**：这是上一行说明文字。',
  '- **第 22～23 行**：这是下一行说明文字。',
  '',
  '```java',
  'public void configureLogin(String btnText) {',
  '    loginBtn.setText(btnText);',
  '}',
  '```',
  '',
  '<details class="code-fold">',
  '<summary>查看本文件完整结构与代码（LoginForm.java）</summary>',
  '',
  '```java',
  'package app.ui;',
  '',
  'public class LoginForm {',
  '    public void show() {}',
  '}',
  '```',
  '',
  '</details>',
  '',
  '<details class="help-fold">',
  '<summary>展开查看 1920×1080 大图示例</summary>',
  '',
  '![1920x1080 full screenshot](images/wide-1920x1080.svg)',
  '',
  '- 第一条说明',
  '- 参考 [官方说明](https://example.com/help-docs)',
  '',
  '</details>',
  '',
  '<details class="code-fold bat-fold">',
  '<summary>查看批处理脚本（reset.bat）</summary>',
  '',
  '```bat',
  '@echo off',
  'set "DB=campus.db"',
  '```',
  '',
  '</details>',
  '',
  'Trailing paragraph.',
  ''
].join('\n')

const EXPECTED_DETAILS_CODE = [
  'package app.ui;',
  '',
  'public class LoginForm {',
  '    public void show() {}',
  '}'
].join('\n')

const EXPECTED_NORMAL_CODE = [
  'public void configureLogin(String btnText) {',
  '    loginBtn.setText(btnText);',
  '}'
].join('\n')

const readClipboardText = async(app: ElectronApplication): Promise<string> => {
  return await app.evaluate(({ clipboard }) => clipboard.readText())
}

const isActiveTabDirty = async(page: Page): Promise<boolean> => {
  return await page.evaluate(() => {
    const activeTab = document.querySelector('.tabs-container li.active')
    return !!activeTab && activeTab.classList.contains('unsaved')
  })
}

test.describe('Collapsible <details> blocks and code block header/line numbers', () => {
  let app: ElectronApplication
  let page: Page
  let tempDir: string
  let filePath: string

  test.beforeAll(async() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mt-e2e-details-'))
    const imagesDir = path.join(tempDir, 'images')
    fs.mkdirSync(imagesDir, { recursive: true })
    fs.writeFileSync(path.join(imagesDir, 'wide-1920x1080.svg'), WIDE_SVG_1920X1080, 'utf-8')
    filePath = path.join(tempDir, 'doc.md')
    fs.writeFileSync(filePath, SAMPLE_DOC, 'utf-8')

    const launched = await launchElectron([filePath], {
      suppressErrorDialog: true,
      preferences: {
        theme: 'dark',
        language: 'zh-CN'
      }
    })
    app = launched.app
    page = launched.page
    await waitForEditor(page)
    await waitForMenuReady(app)
    await page.waitForSelector('details.mu-details-block', { state: 'attached', timeout: 15000 })
  })

  test.afterAll(async() => {
    if (app) await closeElectronWithoutSaving(app)
    if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true })
  })

  test('normal fenced code block shows line numbers by default plus always-visible language and copy controls', async() => {
    // Park caret on the intro paragraph so the code block is inactive.
    await page.locator('.mu-paragraph').first().click()

    const pre = page.locator('pre.mu-code-block.mu-fenced-code').first()
    await expect(pre).toBeVisible()
    await expect(pre).toHaveClass(/mu-line-numbers/)

    // Line-number gutter has 3 rows for the 3-line Java snippet.
    await expect
      .poll(() => pre.locator('.mu-line-numbers-rows > span').count(), { timeout: 10000 })
      .toBe(3)

    // Language badge and copy button stay visible even when inactive.
    const langBadge = pre.locator('.mu-language-input')
    const copyBtn = pre.locator('a.mu-code-copy')
    await expect(langBadge).toHaveText('java')
    const styles = await pre.evaluate((el) => {
      const lang = el.querySelector<HTMLElement>('.mu-language-input')
      const copy = el.querySelector<HTMLElement>('a.mu-code-copy')
      const code = el.querySelector<HTMLElement>('.mu-codeblock-content')
      if (!lang || !copy || !code) throw new Error('Missing code block chrome elements')
      const langStyle = getComputedStyle(lang)
      const copyStyle = getComputedStyle(copy)
      const langRect = lang.getBoundingClientRect()
      const copyRect = copy.getBoundingClientRect()
      const codeRect = code.getBoundingClientRect()
      return {
        langOpacity: Number.parseFloat(langStyle.opacity),
        copyOpacity: Number.parseFloat(copyStyle.opacity),
        langBottom: langRect.bottom,
        copyBottom: copyRect.bottom,
        codeTop: codeRect.top,
        langRight: langRect.right,
        copyLeft: copyRect.left
      }
    })
    expect(styles.langOpacity).toBeGreaterThan(0.5)
    expect(styles.copyOpacity).toBeGreaterThan(0.5)
    expect(styles.langRight).toBeLessThanOrEqual(styles.copyLeft - 4)
    expect(styles.codeTop).toBeGreaterThanOrEqual(styles.copyBottom - 4)

    // Clicking copy writes exact code to the system clipboard and flashes copied state.
    await copyBtn.click()
    await expect(copyBtn).toHaveClass(/mu-code-copy-copied/)
    await expect.poll(() => readClipboardText(app), { timeout: 5000 }).toBe(EXPECTED_NORMAL_CODE)
    await expectNoRendererErrors(app)
  })

  test('<details> starts collapsed, toggles open/closed without dirtying document, highlights Java, and copies code', async() => {
    const details = page.locator('details.mu-details-block').first()
    const summary = details.locator('> summary.mu-details-summary')
    const editBtn = summary.locator('.mu-details-edit-btn')

    await expect(details).toBeVisible()
    await expect(summary).toContainText('查看本文件完整结构与代码（LoginForm.java）')
    await expect(editBtn).toBeVisible()
    await expect(editBtn).toHaveText('编辑内容')
    expect(await details.evaluate((el) => (el as HTMLDetailsElement).open)).toBe(false)

    // Expand by clicking summary text.
    await summary.locator('.mu-details-summary-text').click()
    await expect
      .poll(() => details.evaluate((el) => (el as HTMLDetailsElement).open), { timeout: 5000 })
      .toBe(true)

    // Wait for async Prism Java grammar to highlight tokens inside the folded code block.
    const codeBlock = details.locator('pre.mu-details-code-block')
    await expect(codeBlock).toBeVisible()
    await expect(details.locator('> .mu-details-body')).toHaveClass(/mu-details-body-code-only/)
    const flushMetrics = await details.evaluate((el) => {
      const summaryEl = el.querySelector<HTMLElement>(':scope > summary.mu-details-summary')
      const preEl = el.querySelector<HTMLElement>('.mu-details-code-block')
      if (!summaryEl || !preEl) throw new Error('Missing details summary or code block')
      const cardRect = el.getBoundingClientRect()
      const summaryRect = summaryEl.getBoundingClientRect()
      const preRect = preEl.getBoundingClientRect()
      return {
        leftGap: Math.abs(preRect.left - cardRect.left),
        topGap: Math.abs(preRect.top - summaryRect.bottom)
      }
    })
    expect(flushMetrics.leftGap).toBeLessThanOrEqual(2)
    expect(flushMetrics.topGap).toBeLessThanOrEqual(2)
    await expect(codeBlock.locator('.mu-details-code-lang')).toHaveText('java')
    await expect(codeBlock.locator('.mu-line-numbers-rows > span')).toHaveCount(5)
    await expect
      .poll(() => codeBlock.locator('code .token').count(), { timeout: 10000 })
      .toBeGreaterThan(0)

    // Copy button inside expanded <details> copies raw code verbatim.
    const detailsCopyBtn = codeBlock.locator('.mu-details-code-copy')
    await detailsCopyBtn.click()
    await expect(detailsCopyBtn).toHaveClass(/mu-code-copy-copied/)
    await expect.poll(() => readClipboardText(app), { timeout: 5000 }).toBe(EXPECTED_DETAILS_CODE)

    // Collapse back by clicking summary text again.
    await summary.locator('.mu-details-summary-text').click()
    await expect
      .poll(() => details.evaluate((el) => (el as HTMLDetailsElement).open), { timeout: 5000 })
      .toBe(false)

    // Toggling open/closed must never mark the file dirty.
    expect(await isActiveTabDirty(page)).toBe(false)
    await expectNoRendererErrors(app)
  })

  test('wide 1920x1080 image inside <details class="help-fold"> scales proportionally without right/bottom clipping', async() => {
    const helpDetails = page.locator('details.mu-details-block.help-fold').first()
    await expect(helpDetails).toBeVisible()
    expect(await helpDetails.evaluate((el) => (el as HTMLDetailsElement).open)).toBe(false)

    await helpDetails.locator('> summary .mu-details-summary-text').click()
    await expect
      .poll(() => helpDetails.evaluate((el) => (el as HTMLDetailsElement).open), { timeout: 5000 })
      .toBe(true)

    const img = helpDetails.locator('.mu-details-body img').first()
    await expect(img).toBeVisible()
    await expect
      .poll(() => img.evaluate((el) => (el as HTMLImageElement).complete && (el as HTMLImageElement).naturalWidth), { timeout: 5000 })
      .toBe(1920)

    const metrics = await helpDetails.evaluate((el) => {
      const body = el.querySelector<HTMLElement>(':scope > .mu-details-body')
      const image = el.querySelector<HTMLImageElement>('.mu-details-body img')
      if (!body || !image) throw new Error('Missing details body or image')
      const cardRect = el.getBoundingClientRect()
      const bodyRect = body.getBoundingClientRect()
      const imgRect = image.getBoundingClientRect()
      return {
        imgWidth: imgRect.width,
        imgHeight: imgRect.height,
        bodyWidth: bodyRect.width,
        imgRight: imgRect.right,
        cardRight: cardRect.right,
        imgBottom: imgRect.bottom,
        cardBottom: cardRect.bottom
      }
    })

    expect(metrics.imgWidth).toBeGreaterThan(100)
    expect(metrics.imgWidth).toBeLessThanOrEqual(metrics.bodyWidth + 1)
    expect(metrics.imgRight).toBeLessThanOrEqual(metrics.cardRight + 1)
    expect(metrics.imgBottom).toBeLessThanOrEqual(metrics.cardBottom + 1)
    expect(Math.abs(metrics.imgWidth / metrics.imgHeight - 1920 / 1080)).toBeLessThan(0.05)

    // Collapse back so later tests see a clean state.
    await helpDetails.locator('> summary .mu-details-summary-text').click()
    await expect
      .poll(() => helpDetails.evaluate((el) => (el as HTMLDetailsElement).open), { timeout: 5000 })
      .toBe(false)
    expect(await isActiveTabDirty(page)).toBe(false)
    await expectNoRendererErrors(app)
  })

  test('highlights ```bat inside <details>, opens links on plain click, and hides the </> front button on <details> preview', async() => {
    // 1. `bat` alias resolves to Prism `batch` grammar and highlights tokens.
    const batDetails = page.locator('details.mu-details-block.bat-fold').first()
    await expect(batDetails).toBeVisible()
    await batDetails.locator('> summary .mu-details-summary-text').click()
    await expect
      .poll(() => batDetails.evaluate((el) => (el as HTMLDetailsElement).open), { timeout: 5000 })
      .toBe(true)
    const batCode = batDetails.locator('pre.mu-details-code-block')
    await expect(batCode.locator('.mu-details-code-lang')).toHaveText('bat')
    await expect
      .poll(() => batCode.locator('code .token').count(), { timeout: 10000 })
      .toBeGreaterThan(0)
    await batDetails.locator('> summary .mu-details-summary-text').click()

    // 2. Hovering a <details> card keeps the left </> ParagraphFrontButton hidden.
    await batDetails.locator('> summary .mu-details-summary-text').hover()
    await page.waitForTimeout(450)
    const frontButtonOpacity = await page.evaluate(() => {
      const wrapper = document.querySelector<HTMLElement>('.mu-front-button-wrapper')
      return wrapper ? Number.parseFloat(getComputedStyle(wrapper).opacity) : 0
    })
    expect(frontButtonOpacity).toBe(0)

    // 3. Plain-clicking a link inside <details> dispatches to shell.openExternal (stubbed).
    await app.evaluate(({ shell }) => {
      const g = global as unknown as {
        __mt_orig_openExternal__?: typeof shell.openExternal
        __mt_opened_urls__?: string[]
      }
      g.__mt_opened_urls__ = []
      g.__mt_orig_openExternal__ = shell.openExternal.bind(shell)
      shell.openExternal = async(url: string) => {
        g.__mt_opened_urls__?.push(url)
      }
    })
    try {
      const helpDetails = page.locator('details.mu-details-block.help-fold').first()
      await helpDetails.locator('> summary .mu-details-summary-text').click()
      await expect
        .poll(() => helpDetails.evaluate((el) => (el as HTMLDetailsElement).open), { timeout: 5000 })
        .toBe(true)

      const link = helpDetails.locator('.mu-details-body a[href="https://example.com/help-docs"]').first()
      await expect(link).toBeVisible()
      await link.click()

      await expect
        .poll(
          () => app.evaluate(() => (global as unknown as { __mt_opened_urls__?: string[] }).__mt_opened_urls__ ?? []),
          { timeout: 5000 }
        )
        .toEqual(['https://example.com/help-docs'])

      await helpDetails.locator('> summary .mu-details-summary-text').click()
      await expect
        .poll(() => helpDetails.evaluate((el) => (el as HTMLDetailsElement).open), { timeout: 5000 })
        .toBe(false)
    } finally {
      await app.evaluate(({ shell }) => {
        const g = global as unknown as { __mt_orig_openExternal__?: typeof shell.openExternal }
        if (g.__mt_orig_openExternal__) {
          shell.openExternal = g.__mt_orig_openExternal__
          delete g.__mt_orig_openExternal__
        }
      })
    }

    expect(await isActiveTabDirty(page)).toBe(false)
    await expectNoRendererErrors(app)
  })

  test('dragging across a lower bullet (even grazing the upper bullet) copies the lower bullet rather than the previous one', async() => {
    const items = page.locator('ul.mu-bullet-list > li.mu-list-item .mu-content')
    const upper = items.nth(0)
    const lower = items.nth(1)
    await expect(upper).toBeVisible()
    await expect(lower).toBeVisible()

    // Seed clipboard with upper bullet first so a silent copy failure would be caught.
    await app.evaluate(({ clipboard }) => clipboard.writeText('STALE_UPPER_LINE'))

    const upperBox = await upper.boundingBox()
    const lowerBox = await lower.boundingBox()
    if (!upperBox || !lowerBox) throw new Error('Missing bullet bounding boxes')

    // Drag right-to-left on lower bullet, deliberately graze upper bullet mid-drag,
    // then return to start of lower bullet before releasing.
    await page.mouse.move(lowerBox.x + lowerBox.width - 4, lowerBox.y + lowerBox.height / 2)
    await page.mouse.down()
    await page.mouse.move(upperBox.x + upperBox.width / 2, upperBox.y + upperBox.height / 2, { steps: 4 })
    await page.mouse.move(lowerBox.x + 2, lowerBox.y + lowerBox.height / 2, { steps: 4 })
    await page.mouse.up()

    await page.keyboard.press('Control+c')
    await expect
      .poll(() => readClipboardText(app), { timeout: 5000 })
      .toContain('第 22～23 行')
    const copied = await readClipboardText(app)
    expect(copied).not.toContain('第 16～21 行')
    expect(copied).not.toBe('STALE_UPPER_LINE')

    // Also verify selecting text inside an expanded <details> preview copies natively.
    const helpDetails = page.locator('details.mu-details-block.help-fold').first()
    await helpDetails.locator('> summary .mu-details-summary-text').click()
    await expect
      .poll(() => helpDetails.evaluate((el) => (el as HTMLDetailsElement).open), { timeout: 5000 })
      .toBe(true)

    await helpDetails.evaluate((el) => {
      const li = el.querySelector<HTMLElement>('.mu-details-body li')
      if (!li?.firstChild) throw new Error('Missing details list item')
      const range = document.createRange()
      range.selectNodeContents(li)
      const sel = window.getSelection()
      sel?.removeAllRanges()
      sel?.addRange(range)
    })
    await page.keyboard.press('Control+c')
    await expect
      .poll(() => readClipboardText(app), { timeout: 5000 })
      .toContain('第一条说明')

    await helpDetails.locator('> summary .mu-details-summary-text').click()
    await expect
      .poll(() => helpDetails.evaluate((el) => (el as HTMLDetailsElement).open), { timeout: 5000 })
      .toBe(false)
    expect(await isActiveTabDirty(page)).toBe(false)
    await expectNoRendererErrors(app)
  })

  test('clicking 编辑内容 enters inline source editing, preserves lossless round-trip on blur and save/reopen', async() => {
    const htmlBlock = page.locator('figure.mu-html-block').first()
    const details = htmlBlock.locator('details.mu-details-block')
    const editBtn = details.locator('> summary .mu-details-edit-btn')

    await editBtn.click()
    await expect(htmlBlock).toHaveClass(/mu-active/)
    // Clicking edit must not have toggled <details> open.
    expect(await details.evaluate((el) => (el as HTMLDetailsElement).open)).toBe(false)

    // Clicking back into a regular paragraph exits source mode cleanly without dirtying.
    await page.locator('.mu-paragraph').last().click()
    await expect(htmlBlock).not.toHaveClass(/mu-active/)
    expect(await isActiveTabDirty(page)).toBe(false)

    // Round-trip via source mode keeps <details class="code-fold"> verbatim.
    const markdown = await getMarkdownContent(page, app)
    expect(markdown).toContain('<details class="code-fold">')
    expect(markdown).toContain('<summary>查看本文件完整结构与代码（LoginForm.java）</summary>')
    expect(markdown).toContain('```java\npackage app.ui;')
    expect(markdown).toContain('</details>')

    // Make an actual edit inside inline source, save, and reopen in a fresh Electron instance.
    await editBtn.click()
    await expect(htmlBlock).toHaveClass(/mu-active/)
    await page.keyboard.press('End')
    await page.keyboard.type(' ')
    await page.keyboard.press('Backspace')
    // Append a harmless comment inside the <details> summary text via source edit.
    await htmlBlock.locator('.mu-codeblock-content').evaluate((el) => {
      const range = document.createRange()
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
      let node = walker.nextNode()
      while (node) {
        const idx = node.textContent?.indexOf('LoginForm.java') ?? -1
        if (idx >= 0) {
          range.setStart(node, idx + 'LoginForm.java'.length)
          range.collapse(true)
          const sel = window.getSelection()
          if (sel) {
            sel.removeAllRanges()
            sel.addRange(range)
          }
          break
        }
        node = walker.nextNode()
      }
    })
    await page.keyboard.type(' · verified')
    await page.locator('.mu-paragraph').last().click()
    await expect(htmlBlock).not.toHaveClass(/mu-active/)
    await expect(details.locator('> summary')).toContainText('LoginForm.java · verified')

    await app.evaluate(({ BrowserWindow, Menu }) => {
      const save = Menu.getApplicationMenu()
        ?.items.flatMap((item) => item.submenu?.items ?? [])
        .find((item) => /^(?:保存|Save)$/.test(item.label.replace(/&/g, '').trim()))
      if (!save) throw new Error('Save menu is unavailable')
      const win = BrowserWindow.getAllWindows()[0]
      save.click(save, win, win ? win.webContents : undefined)
    })
    await expect
      .poll(() => fs.readFileSync(filePath, 'utf-8'), { timeout: 10000 })
      .toContain('LoginForm.java · verified')

    const savedContent = fs.readFileSync(filePath, 'utf-8')
    expect(savedContent).toContain('<details class="code-fold">')
    expect(savedContent).toContain('```java\npackage app.ui;')
    expect(savedContent).toContain('</details>')

    // Reopen in a fresh disposable Electron instance and verify collapsed state persists.
    const reopened = await launchElectron([filePath], { suppressErrorDialog: true })
    try {
      await waitForEditor(reopened.page)
      await waitForMenuReady(reopened.app)
      const reopenedDetails = reopened.page.locator('details.mu-details-block').first()
      await expect(reopenedDetails).toBeVisible({ timeout: 15000 })
      expect(await reopenedDetails.evaluate((el) => (el as HTMLDetailsElement).open)).toBe(false)
      await expect(reopenedDetails.locator('> summary')).toContainText('LoginForm.java · verified')
      await expectNoRendererErrors(reopened.app)
    } finally {
      await closeElectronWithoutSaving(reopened.app)
    }
  })

  test('slash quick-insert /de inserts a collapsible <details> card and /布局 opens the HTML layout canvas to insert a table', async() => {
    // Click into the trailing paragraph, open a new empty line, and test /布局 cancel + apply.
    const trailing = page.locator('.mu-paragraph').last()
    await trailing.click()
    await page.keyboard.press('End')
    await page.keyboard.press('Enter')

    // 1. `/布局` -> open HTML Layout modal -> Cancel leaves a clean empty line (no stray `/布局`).
    await page.keyboard.type('/布局')
    const layoutItem = page.locator('.mu-quick-insert .item[data-label="html-layout"]')
    await expect(layoutItem).toBeVisible({ timeout: 5000 })
    await layoutItem.click()

    const layoutDialog = page.getByTestId('html-layout-editor')
    await expect(layoutDialog).toBeVisible({ timeout: 5000 })
    await page.keyboard.press('Escape')
    await expect(layoutDialog).not.toBeVisible({ timeout: 5000 })
    expect(await page.locator('.mu-paragraph').last().textContent()).toBe('')

    // 2. `/布局` -> open HTML Layout modal -> add table -> Apply inserts HTML block with table preview.
    await page.locator('.mu-paragraph').last().click()
    await page.keyboard.type('/布局')
    await expect(layoutItem).toBeVisible({ timeout: 5000 })
    await layoutItem.click()
    await expect(layoutDialog).toBeVisible({ timeout: 5000 })

    await page.getByTestId('html-layout-add-table').click()
    await expect(page.getByTestId('html-layout-stage').locator('table')).toBeVisible({ timeout: 5000 })
    // Confirm button in dialog footer applies the layout into the document.
    await layoutDialog.locator('.html-layout-footer button.primary').click()
    await expect(layoutDialog).not.toBeVisible({ timeout: 5000 })
    await expect(page.locator('figure.mu-html-block .mu-html-preview table')).toBeVisible({ timeout: 5000 })

    // 3. `/de` on the trailing empty paragraph -> inserts a collapsible <details> card.
    const countBefore = await page.locator('details.mu-details-block').count()
    await page.locator('.mu-paragraph').last().click()
    await page.keyboard.type('/de')
    const detailsItem = page.locator('.mu-quick-insert .item[data-label="details-block"]')
    await expect(detailsItem).toBeVisible({ timeout: 5000 })
    await detailsItem.click()

    // Overwrite the pre-selected placeholder summary title, then click outside to render card.
    await page.keyboard.type('新建折叠测试标题')
    await page.locator('.mu-paragraph').last().click()

    await expect
      .poll(() => page.locator('details.mu-details-block').count(), { timeout: 5000 })
      .toBe(countBefore + 1)
    await expect(page.locator('details.mu-details-block').last().locator('> summary')).toContainText('新建折叠测试标题')
    await expectNoRendererErrors(app)
  })
})
