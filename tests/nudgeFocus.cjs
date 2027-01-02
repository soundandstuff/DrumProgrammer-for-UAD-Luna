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
    const mock = window.mock = new Luna.MockEngine();
    mock.addSession('s', { name: 'Demo', tracks: [] });
    mock.addTrack('s', 'kit', { trackType: 'instrument' });
    mock.addMidiClip('s', 'kit');
    await mock.settled();
    const client = await Luna.connect({ port_: mock.port() });
    const session = window.session = await client.session();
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
  await expanded.click();
  await collapsed.waitFor();
  await collapsed.click();
  await expanded.waitFor();

  // Synthetic events leave focus alone, as a pointer click can in WebKit.
  const canvas = page.locator('canvas[aria-label="Drum hits"]');
  await canvas.evaluate(grid => {
    const rect = grid.getBoundingClientRect();
    const row = document.querySelector('#labels [data-pitch="42"]').closest('.instrument').getBoundingClientRect();
    const init = { pointerId: 1, bubbles: true, clientX: rect.left + 32, clientY: row.top + row.height / 2 };
    grid.dispatchEvent(new PointerEvent('pointerdown', init));
    window.dispatchEvent(new PointerEvent('pointerup', init));
  });
  assert.ok(await canvas.evaluate(grid => document.activeElement === grid));
  // Move a second clip on the track, as in the live repro, then simulate the host
  // restoring keyboard focus to the triangle that was clicked before the move.
  await page.evaluate(async () => {
    const beat = Luna.TICKS_PER_BEAT;
    mock.addMidiClip('s', 'kit', { startTick: 16 * beat, stopTick: 20 * beat });
    await mock.settled();
    const lane = session.playlistFor(session.tracks.byId('kit'));
    await lane.clips.load();
    const other = lane.clips.items.find(c => c !== clip);
    mock.setValue(other.path, 'stop', 40 * beat);
    mock.setValue(other.path, 'start', 36 * beat);
    await mock.settled();
  });
  await page.waitForTimeout(300);
  await expanded.focus();
  for (const [key, beat] of [['ArrowRight', 0.5], ['Shift+ArrowRight', 0.75]]) {
    await page.keyboard.press(key);
    await page.waitForFunction(beat =>
      clip.midi.notes.items.find(n => n.pitch === 42)?.startTick === beat * Luna.TICKS_PER_BEAT &&
      !document.querySelector('#transforms').disabled, beat);
    assert.ok(await expanded.isVisible());
  }
  await expanded.click();
  await collapsed.waitFor();
  await page.keyboard.press('ArrowRight');
  await expanded.waitFor();
  await page.keyboard.press('ArrowLeft');
  await collapsed.waitFor();
  await page.locator('#select-tool').dispatchEvent('click');
  assert.ok(await canvas.evaluate(grid => document.activeElement === grid));
}

chromium.launch({ executablePath: process.env.CHROME_PATH }).then(async browser => {
  try { await check(browser); } finally { await browser.close(); }
});
