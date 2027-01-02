// Run after npm run build with Playwright on NODE_PATH and CHROME_PATH set for system Chrome.
const { chromium } = require('playwright');
const { readFileSync } = require('node:fs');
const assert = require('node:assert/strict');

async function check(browser) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 820 } });
  page.setDefaultTimeout(4000);
  const body = readFileSync('index.html', 'utf8').replace(/<script.*<\/script>|<link.*>/g, '');
  await page.route('http://localhost/', route => route.fulfill({ contentType: 'text/html', body }));
  await page.goto('http://localhost/');
  await page.addStyleTag({ path: 'dist/main.css' });
  await page.addScriptTag({ path: 'vendor/luna.global.js' });
  await page.evaluate(async () => {
    const mock = new Luna.MockEngine();
    mock.addSession('s', { name: 'Demo', tracks: [] });
    mock.addTrack('s', 'kit', { trackType: 'instrument' });
    mock.addMidiClip('s', 'kit');
    await mock.settled();
    const client = await Luna.connect({ port_: mock.port() });
    const session = await client.session();
    const lane = session.playlistFor(session.tracks.byId('kit'));
    await lane.clips.load();
    const clip = window.clip = lane.clips.items[0];
    const beat = Luna.TICKS_PER_BEAT;
    await clip.addNotes([42, 46].map((pitch, i) => ({
      pitch, tick: i ? beat : beat / 4, lengthTicks: beat / 8, velocity: 100, channel: 9,
    })));
    await clip.midi.ready();
    await mock.settled();
    window.Luna = { ...Luna, connect: async () => client };
  });
  await page.addScriptTag({ path: 'dist/main.js' });
  await page.locator('.instrument').first().waitFor();
  await page.getByRole('button', { name: 'Rows ▾' }).click();
  await page.getByLabel('Group by Instrument').check();
  const expanded = page.locator('#labels [aria-label="Collapse Hi-Hat"]');
  const collapsed = page.locator('#labels [aria-label="Expand Hi-Hat"]');
  await expanded.waitFor();
  await page.keyboard.press('Escape');
  const canvas = page.locator('canvas[aria-label="Drum hits"]');
  const row = page.locator('#labels [data-pitch="42"]').locator('..');
  const { x } = await canvas.boundingBox();
  const { y, height } = await row.boundingBox();
  await page.mouse.click(x + 32, y + height / 2);
  assert.ok(await canvas.evaluate(grid => document.activeElement === grid));

  const expectBeat = beat => page.waitForFunction(beat =>
    clip.midi.notes.items.find(n => n.pitch === 42)?.startTick === beat * Luna.TICKS_PER_BEAT &&
    !document.querySelector('#transforms').disabled, beat);

  // After a clip move LUNA can deliver only the release, even with Shift held.
  await page.keyboard.up('ArrowRight');
  await expectBeat(0.5);
  await page.keyboard.down('Shift');
  await page.keyboard.up('ArrowRight');
  await page.keyboard.up('Shift');
  await expectBeat(0.75);

  // Wait for the edit to finish before releasing so a duplicate cannot hide behind the busy guard.
  await page.keyboard.down('ArrowLeft');
  await expectBeat(0.5);
  await page.keyboard.up('ArrowLeft');
  await page.waitForTimeout(150);
  assert.equal(await page.evaluate(() => clip.midi.notes.items.find(n => n.pitch === 42)?.startTick / Luna.TICKS_PER_BEAT), 0.5);

  await expanded.focus();
  await page.keyboard.up('ArrowLeft');
  await collapsed.waitFor();
  await collapsed.focus();
  await page.keyboard.up('ArrowRight');
  await expanded.waitFor();
  await expectBeat(0.5);

  // A lone release on a slider belongs to the slider, not the selected hits.
  await page.locator('#zoom').focus();
  await page.keyboard.up('ArrowRight');
  await page.waitForTimeout(150);
  assert.equal(await page.evaluate(() => clip.midi.notes.items.find(n => n.pitch === 42)?.startTick / Luna.TICKS_PER_BEAT), 0.5);

  // A press whose release was lost while the window was unfocused must not swallow the next lone release.
  await canvas.focus();
  await page.keyboard.down('ArrowRight');
  await expectBeat(0.75);
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await page.keyboard.up('ArrowRight');
  await expectBeat(1);

  // Buttons, checkboxes and instrument names must not nudge the selected hit either.
  for (const selector of ['#select-tool', '#snap', '#labels .instrument-name']) {
    await page.locator(selector).first().focus();
    assert.ok(await page.locator(selector).first().evaluate(el => document.activeElement === el), selector);
    await page.keyboard.up('ArrowRight');
    await page.waitForTimeout(150);
    assert.equal(await page.evaluate(() => clip.midi.notes.items.find(n => n.pitch === 42)?.startTick / Luna.TICKS_PER_BEAT), 1, selector);
  }

  // Hiding the page also forgets a press whose release never reached the add-on.
  await canvas.focus();
  await page.keyboard.down('ArrowLeft');
  await expectBeat(0.75);
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    document.dispatchEvent(new Event('visibilitychange'));
    delete document.hidden;
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.keyboard.up('ArrowLeft');
  await page.waitForTimeout(150);
  assert.equal(await page.evaluate(() => clip.midi.notes.items.find(n => n.pitch === 42)?.startTick / Luna.TICKS_PER_BEAT), 0.5, 'visibilitychange');
}

chromium.launch({ executablePath: process.env.CHROME_PATH }).then(async browser => {
  try { await check(browser); } finally { await browser.close(); }
});
