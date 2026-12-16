// Run only on an isolated upstream dev Desktop with the documented synthetic fixtures.
const assert = require('node:assert/strict')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
async function test() {
  assert.equal(process.env.ACTIVITY_TEST_PROFILE, 'disposable')
  const endpoint = new URL(process.env.DESKTOP_CDP)
  assert.equal(endpoint.hostname, '127.0.0.1')
  const browser = await chromium.connectOverCDP(endpoint.href)
  const page = browser
    .contexts()[0]
    .pages()
    .find((p) => p.url().startsWith(process.env.DESKTOP_TEST_ORIGIN))
  assert.ok(page)
  page.setDefaultTimeout(7500)
  const pane = page.locator('[data-hermes-activity]:visible')
  async function show() {
    await page.keyboard.press('Control+k')
    await page.waitForTimeout(430)
    await page.keyboard.type('Show Hermes Activity')
    await page.waitForTimeout(400)
    await page.keyboard.press('Enter')
    await pane.waitFor()
  }
  if (!(await pane.count())) await show()
  // Check outside the plugin root: Desktop creates the strip as a sibling of the pane.
  const noDuplicateHeader = async () => {
    const tabs = page.getByRole('tab', { name: /^(Chats|Activity)$/ })
    assert.deepEqual(await tabs.allTextContents(), [])
  }
  await noDuplicateHeader()
  const button = (name) => pane.getByRole('button', { name, exact: true })
  await button('Search chats').waitFor()
  // Compare both views in the same window and theme. Read and filter counts can
  // differ between views, but the right-aligned controls should never move.
  const chrome = (root, native) => root.evaluate((el, native) => {
    const box = el.getBoundingClientRect()
    function surface(node) {
      const style = getComputedStyle(node)
      return [style.backgroundColor, style.backgroundImage, style.borderRadius]
    }
    function control(node) {
      const rect = node.getBoundingClientRect()
      return [rect.x - box.x, rect.y - box.y, rect.width, rect.height, ...surface(node)]
    }
    const row = el.querySelector(native ? '.portal-new-session' : '.ha-start')
    const tools = el.querySelectorAll(native ? '[data-slot="portal-sidebar-head-actions"] button' : '.ha-head button:not(.ha-title)')
    return {
      panel: surface(el),
      row: control(row),
      actions: [...tools].reverse().map((button) => [
        ...control(button), button.querySelector('svg')?.getBoundingClientRect().width,
      ]),
    }
  }, native)
  await page.mouse.move(0, 0)
  const activity = await chrome(pane, false)
  await button('Switch sidebar view').click()
  await page.getByRole('menuitem', { name: 'Chats', exact: true }).click()
  const chats = page.locator('.portal-sidebar[data-tour="sessions-sidebar"]:visible')
  await chats.locator('.portal-new-session:visible').waitFor()
  const native = await chrome(chats, true)
  assert.deepEqual(activity.panel, native.panel, 'Match the native sidebar surface')
  assert.deepEqual(activity.row, native.row, 'Match the native New chat row')
  const shared = Math.min(activity.actions.length, native.actions.length)
  assert.ok(shared >= 2, 'Expected search and filters at desktop width')
  assert.deepEqual(activity.actions.slice(0, shared), native.actions.slice(0, shared))
  await show()
  await button('Filters').click()
  await page.getByText('Show branch', { exact: true }).first().click()
  await page.getByRole('menu').waitFor({ state: 'hidden' })
  await button('Search chats').click()
  const search = pane.getByPlaceholder('Search chats')
  await search.waitFor()
  console.log('Search opened')
  await search.fill('Inspect the build cache')
  await pane.getByText('Inspect the build cache', { exact: true }).first().waitFor()
  const row = pane.getByText('Inspect the build cache', { exact: true }).first()
  for (const colorScheme of ['dark', 'light']) {
    await page.emulateMedia({ colorScheme })
    await page.mouse.move(0, 0)
    // Hover may auto-scroll long lists; measure only after the row is in view.
    await row.scrollIntoViewIfNeeded()
    const before = await row.boundingBox()
    await row.hover()
    const tip = page.locator('[data-slot="tooltip-content"]:visible').filter({ hasText: 'Studio' }).first()
    await tip.waitFor()
    assert.deepEqual(await row.boundingBox(), before)
    const contrast = await tip.evaluate((el) => {
      // The portal is outside the pane. Measure composed colors, including alpha,
      // instead of accepting invisible text from the accessibility tree.
      const ctx = document.createElement('canvas').getContext('2d')
      function paint(color) {
        ctx.fillStyle = color
        ctx.fillRect(0, 0, 1, 1)
        const [r, g, b] = Array.from(ctx.getImageData(0, 0, 1, 1).data, (v) => {
          const x = v / 255
          return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4
        })
        return 0.2126 * r + 0.7152 * g + 0.0722 * b
      }
      const fields = el.querySelectorAll('[data-slot="tooltip-label"] :is(strong, .ha-line)')
      return Array.from(fields, (line) => {
        const bg = paint(getComputedStyle(el).backgroundColor)
        const fg = paint(getComputedStyle(line).color)
        return (Math.max(bg, fg) + 0.05) / (Math.min(bg, fg) + 0.05)
      })
    })
    assert.ok(contrast.length >= 3 && contrast.every((n) => n >= 4.5), `${colorScheme}: ${contrast}`)
    await page.keyboard.press('Escape')
    await tip.waitFor({ state: 'hidden' })
  }
  await page.emulateMedia({ colorScheme: null })
  await pane.getByText('Inspect the build cache', { exact: true }).first().click()
  await page.getByText('Where is the cache growing?', { exact: true }).first().waitFor()
  await button('Search chats').click()
  await search.fill('Map the plugin API')
  const add = button('Add to Activity: Map the plugin API')
  if (await add.count()) await add.click()
  const restore = button('Unsettle: Map the plugin API')
  if (await restore.count()) await restore.click()
  await button('Settle: Map the plugin API').click()
  await restore.waitFor()
  await restore.click()
  await button('Close search').click()
  await button('New chat').click()
  const picker = pane.getByPlaceholder('Find an agent')
  await picker.fill('Hermes')
  // The local and remote default profiles have the same display name.
  assert.ok(await pane.locator('.ha-open').count() >= 2)
  for (const key of ['Enter', 'Shift+Enter']) {
    await picker.press(key)
    await pane.getByText('Select an available agent and machine, or narrow the search.').waitFor()
    assert.ok(await picker.isVisible())
  }
  await picker.fill('Studio')
  await pane.getByText('Studio', { exact: true }).first().waitFor()
  await page.keyboard.press('Escape')
  await button('Switch sidebar view').click()
  await page.getByRole('menuitem', { name: 'Chats', exact: true }).click()
  await page.locator('.portal-sidebar-wordmark:visible').waitFor()
  await noDuplicateHeader()
  await show()
  await button('Filters').waitFor()
  await noDuplicateHeader()
  console.log(
    'PASS: filter, search, hover, routed open, review controls, picker, native Chats, palette return',
  )
}
test()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e.message.slice(0, 800))
    process.exit(1)
  })
