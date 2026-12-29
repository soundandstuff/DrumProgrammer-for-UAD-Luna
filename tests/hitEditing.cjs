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
    const session = await client.session();
    const lane = session.playlistFor(session.tracks.byId('kit'));
    await lane.clips.load();
    const clip = window.clip = lane.clips.items[0];
    await clip.addNotes([42, 38, 36].map((pitch, i) => ({
      pitch, tick: (i + 1) * Luna.TICKS_PER_BEAT, lengthTicks: 1000, velocity: 83, channel: 9,
    })));
    await clip.midi.ready();
    await mock.settled();
    window.previews = [];
    Luna.SendMidi.prototype.sendMidiNote = async (_, track, pitch, velocity, on) => {
      if (on) previews.push(pitch);
    };
    window.Luna = { ...Luna, connect: async () => client };
  });
  await page.addScriptTag({ path: 'dist/main.js' });
  await page.locator('.instrument').first().waitFor();

  const boxes = await page.evaluate(() => {
    const elements = document.querySelectorAll('header, #transforms, #ruler, .marker-lane, main');
    return ['', 'short', 'one\ntwo\n' + 'abc '.repeat(200), ''].map(message => {
      document.querySelector('[role=status]').textContent = message;
      return Array.from(elements, el => el.getBoundingClientRect().toJSON());
    });
  });
  assert.equal(boxes[0].length, 6);
  for (const box of boxes) assert.deepEqual(box, boxes[0]);

  const key = (key, modifiers = { ctrlKey: true }) => page.evaluate(([key, modifiers]) => {
    const code = key.length === 1 ? 'Key' + key.toUpperCase() : key;
    return !window.dispatchEvent(new KeyboardEvent('keydown', { key, code, cancelable: true, ...modifiers }));
  }, [key, modifiers]);
  for (const k of 'cxvd') assert.equal(await key(k), true);

  const canvas = page.locator('canvas[aria-label="Drum hits"]');
  const status = page.locator('[role=status]');
  await canvas.click({ position: { x: 104, y: 13 } });
  await key('c');
  assert.equal(await status.textContent(), 'Copied hits: 1');
  // Just before the beat but inside the diamond. The hit wins over the pointer.
  await canvas.click({ position: { x: 101, y: 13 }, button: 'right' });
  await page.getByText('Paste at Next Beat (1|3)').waitFor();
  await page.keyboard.press('Escape');
  await canvas.click({ position: { x: 513, y: 13 }, button: 'right' });
  await page.getByText('Paste at Playhead (1|1)').waitFor();
  await page.getByText('Paste at Next Bar (3|1)').waitFor();
  await page.keyboard.press('Escape');
  await status.waitFor({ state: 'hidden' });

  const step = direction => key('Arrow' + direction, { altKey: true });
  assert.equal(await step('Up'), true);
  assert.equal(await status.textContent(), '');
  await step('Down');
  await key('Escape', {});
  await page.evaluate(() => {
    mock.transactions.length = 0;
    // Hold the write open so both the immediate lock and delayed dimming can be observed.
    const remove = clip.midi.deleteNotes.bind(clip.midi);
    clip.midi.deleteNotes = async notes => {
      window.initiallyDisabled = document.querySelector('#transforms').disabled;
      await new Promise(resolve => { window.resumeWrite = resolve; });
      return remove(notes);
    };
  });
  await step('Down');
  await step('Down');
  await step('Down');
  await page.waitForFunction(() => !!window.resumeWrite);
  assert.equal(await page.evaluate(() => initiallyDisabled), false);
  assert.equal(await key('d', { metaKey: true }), true);
  await page.waitForFunction(() => document.querySelector('#transforms').disabled);
  await page.evaluate(() => resumeWrite());
  await page.waitForFunction(() => !document.querySelector('#transforms').disabled);
  assert.deepEqual(await page.evaluate(() => mock.transactions), ['begin', 'commit']);
  assert.deepEqual(await page.evaluate(() => previews), [38, 38, 36]);
  assert.deepEqual(await page.evaluate(() => clip.midi.notes.items.map(n => n.pitch).sort()), [36, 36, 38]);
}

chromium.launch({ executablePath: process.env.CHROME_PATH }).then(async browser => {
  try { await check(browser); } finally { await browser.close(); }
});
