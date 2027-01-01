// Windows integration smoke test. Requires Node and Playwright only on the test machine.
const { chromium } = require('playwright')
const { spawn } = require('node:child_process')
const assert = require('node:assert/strict')
const path = require('node:path')
const { once } = require('node:events')
const { setTimeout: sleep } = require('node:timers/promises')

const servers = []
const errors = []
async function client(browser) {
  const server = spawn(path.resolve(__dirname, '../server.exe'), [], { windowsHide: true })
  servers.push(server)
  const [output] = await once(server.stdout, 'data')
  const url = output.toString().match(/http:\/\/127\.0\.0\.1:\d+\/demo.html/)[0]
  const page = await browser.newPage({ viewport: { width: 960, height: 640 } })
  page.on('pageerror', (e) => errors.push(e))
  page.setDefaultTimeout(20000)
  // Override only the test browser's GET response, never save to the user's settings.
  await page.route('**/settings', async (route) => {
    const response = await route.fetch()
    const json = await response.json()
    json.global.slow = 5
    json.global.aimAssist = 1
    json.dungeon.waveCount = 1
    json.dungeon.map = 0
    json.dungeon.timeLimit = 8
    await route.fulfill({ response, json })
  })
  await page.goto(url)
  return page
}

async function clickGame(p) {
  await p.locator('body > canvas').click({ position: { x: 420, y: 310 } })
  // Pointer lock is asynchronous. Wait for the game's own change handler too.
  await p.waitForFunction(() => document.pointerLockElement && document.querySelector('#roster').hidden)
}
async function match(pages, mode) {
  const [host, ...guests] = pages
  for (const page of pages) await page.click('#lanOpen')
  await host.selectOption('#lanBind', '127.0.0.1')
  await host.click('#lanCreate')
  await host.selectOption('#lanMode', mode)
  if (mode !== 'dungeon') await host.selectOption('#lanMap', 'roof')
  for (const page of guests) {
    await page.fill('#lanInvite', await host.inputValue('#lanAddress'))
    await page.click('#lanJoin')
    await page.click('#lanAction')
  }
  await host.click('#lanAction')
  await Promise.all(pages.map(async (p) => {
    await p.waitForFunction(() => document.querySelector('#msg').textContent.startsWith('点击准备'))
    await clickGame(p)
  }))
  for (const p of pages) {
    await p.waitForFunction(() => !document.querySelector('#msg').textContent)
    assert.equal(await p.locator('#standings div').count() >= pages.length, true)
  }
}

async function test() {
  const browser = await chromium.launch({
    channel: 'msedge', headless: true,
    args: ['--enable-unsafe-swiftshader', '--disable-renderer-backgrounding', '--disable-background-timer-throttling'],
  })
  try {
    const a = await client(browser), b = await client(browser)
    await match([a, b], 'ffa')
    await b.mouse.down({ button: 'right' })
    await sleep(550)
    await b.mouse.down()
    await a.waitForFunction(() => document.querySelector('#hpBar').value < 1)
    await b.mouse.up()
    await b.mouse.up({ button: 'right' })
    await b.waitForFunction(() => Number(document.querySelector('#hits').textContent) > 0)
    for (const p of [a, b]) {
      await p.keyboard.down('KeyQ')
      await p.waitForFunction(() => document.querySelector('#status').textContent.includes('100% 速度'))
      await p.mouse.click(420, 310, { button: p === a ? 'left' : 'right' })
      await p.keyboard.up('KeyQ')
      await p.waitForFunction(() => /EX　[\d.]+s/.test(document.querySelector('#ex').textContent))
    }
    await b.keyboard.press('Escape')
    await a.waitForFunction(() => document.querySelector('#msg').textContent.includes('等待全员'))
    await clickGame(b)
    await a.waitForFunction(() => !document.querySelector('#msg').textContent)
    await b.reload()
    await a.waitForSelector('#lan[open]')
    await a.reload()
    console.log('PASS  双人 PVP、命中、原速瞄准、左右键 EX、暂停和断线')

    const c = await client(browser)
    await match([a, b, c], 'dungeon')
    for (const p of [a, b, c]) {
      await p.waitForSelector('body.finished')
      assert.match(await p.innerText('#result strong'), /挑战超时/)
    }
    console.log('PASS  三人 PVE 同步超时结算')

    await a.goto(new URL('/demo.html?play=1', a.url()).href)
    await a.waitForFunction(() => document.querySelector('#msg').textContent.startsWith('点击'))
    await clickGame(a)
    await a.keyboard.press('Space')
    await a.waitForSelector('body:not(.entering)')
    await a.keyboard.down('KeyQ')
    await a.waitForFunction(() => document.querySelector('#status').textContent.includes('5% 速度'))
    assert.deepEqual(errors, [])
    console.log('PASS  单机慢动作')
  } finally {
    await browser.close()
    for (const server of servers) server.kill()
  }
}
test().catch((e) => { console.error(e); process.exitCode = 1 })
