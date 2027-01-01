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
    const remove = window.originalRemove = clip.midi.deleteNotes.bind(clip.midi);
    clip.midi.deleteNotes = async notes => {
      window.initiallyDisabled = document.querySelector('#transforms').disabled;
      window.initialOpacity = getComputedStyle(document.querySelector('[role=slider][aria-label="Humanize Vel"]')).opacity;
      await new Promise(resolve => { window.resumeWrite = resolve; });
      return remove(notes);
    };
  });
  await step('Down');
  await step('Down');
  await step('Down');
  await page.waitForFunction(() => !!window.resumeWrite);
  assert.deepEqual(await page.evaluate(() => [initiallyDisabled, initialOpacity]), [true, '1']);
  assert.equal(await key('d', { metaKey: true }), true);
  // Cancel the queued duplicate to keep the original selection for the remaining checks.
  assert.equal(await key('Escape', {}), true);
  await page.waitForFunction(() => getComputedStyle(document.querySelector('[role=slider][aria-label="Humanize Vel"]')).opacity === '0.45');
  await page.evaluate(() => resumeWrite());
  await page.waitForFunction(() => !document.querySelector('#transforms').disabled);
  assert.deepEqual(await page.evaluate(() => mock.transactions), ['begin', 'commit']);
  assert.deepEqual(await page.evaluate(() => previews), [38, 38, 36]);
  assert.deepEqual(await page.evaluate(() => clip.midi.notes.items.map(n => n.pitch).sort()), [36, 36, 38]);
  // Commands and view changes must preserve a pending articulation step.
  await page.evaluate(() => {
    clip.midi.deleteNotes = window.originalRemove;
    localStorage.removeItem('drum-programmer.hit-clipboard');
  });
  const settle = async () => {
    await page.waitForTimeout(300);
    await page.evaluate(() => mock.settled());
    await page.waitForFunction(() => !document.querySelector('#transforms').disabled);
  };
  const pitchesNow = () => page.evaluate(() =>
    [...clip.midi.notes.items].map(n => n.pitch).sort((a, b) => a - b));
  const atRow = async (pitch, x) => {
    const row = await page.locator('#labels [data-pitch]').evaluateAll(
      (elements, pitch) => elements.findIndex(el => Number(el.getAttribute('data-pitch')) === pitch), pitch);
    assert.notEqual(row, -1);
    return { x, y: row * 26 + 13 };
  };
  const immediate = actions => page.evaluate(actions => {
    for (const [kind, value] of actions) {
      if (kind === 'key') {
        const [key, modifiers] = value;
        const code = key.length === 1 ? 'Key' + key.toUpperCase() : key;
        window.dispatchEvent(new KeyboardEvent('keydown', { key, code, cancelable: true, ...modifiers }));
      } else if (kind === 'click') document.querySelector(value).click();
      else if (kind === 'pointer') {
        const canvas = document.querySelector('canvas[aria-label="Drum hits"]');
        const rect = canvas.getBoundingClientRect();
        canvas.dispatchEvent(new PointerEvent('pointerdown', {
          pointerId: 7, button: 0, bubbles: true, clientX: rect.left + value.x, clientY: rect.top + value.y,
        }));
        window.dispatchEvent(new PointerEvent('pointerup', {
          pointerId: 7, button: 0, bubbles: true, clientX: rect.left + value.x, clientY: rect.top + value.y,
        }));
      }
    }
  }, actions);
  const down = ['key', ['ArrowDown', { altKey: true }]];
  const up = ['key', ['ArrowUp', { altKey: true }]];

  await canvas.click({ position: await atRow(38, 200) });
  await immediate([down, ['key', ['c', { ctrlKey: true }]]]);
  await settle();
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('drum-programmer.hit-clipboard') || 'null')?.[0]?.pitch), 36);
  assert.deepEqual(await pitchesNow(), [36, 36, 36]);

  await page.locator('#unused').uncheck();
  await immediate([up, ['click', '#draw-tool']]);
  await settle();
  assert.deepEqual(await pitchesNow(), [36, 36, 37]);
  await page.locator('#select-tool').click();

  await immediate([up, ['click', '#unmapped']]);
  await settle();
  assert.deepEqual(await pitchesNow(), [36, 36, 38]);
  await page.locator('#unmapped').check();
  await page.locator('#unused').check();

  // Select the other kick on the third beat and verify which hit was copied.
  await immediate([down, ['pointer', await atRow(36, 296)]]);
  await settle();
  await key('c');
  assert.deepEqual(await page.evaluate(() => {
    const [hit] = JSON.parse(localStorage.getItem('drum-programmer.hit-clipboard'));
    return [hit.pitch, hit.barOffset / Luna.TICKS_PER_BEAT];
  }), [36, 3]);
  // Hold the first Humanize Vel write so the second click occurs before dimming.
  const velocity = page.getByRole('slider', { name: 'Humanize Vel' });
  await velocity.focus();
  await page.evaluate(() => {
    const set = clip.midi.setVelocities.bind(clip.midi);
    clip.midi.setVelocities = async values => {
      const slider = document.querySelector('[role=slider][aria-label="Humanize Vel"]');
      window.velocityInitial = {
        disabled: document.querySelector('#transforms').disabled,
        opacity: getComputedStyle(slider).opacity,
        focused: document.activeElement === slider,
      };
      clip.midi.setVelocities = set;
      await new Promise(resolve => { window.releaseVelocity = resolve; });
      return set(values);
    };
    mock.transactions.length = 0;
  });
  await velocity.press('End');
  await page.waitForFunction(() => !!window.releaseVelocity);
  assert.deepEqual(await page.evaluate(() => window.velocityInitial), { disabled: true, opacity: '1', focused: true });
  await velocity.dispatchEvent('dblclick');
  await page.evaluate(() => window.releaseVelocity());
  await page.waitForFunction(() => mock.transactions.filter(t => t === 'commit').length === 2);
  await settle();
  assert.equal(await velocity.getAttribute('aria-valuenow'), '0');

  // Layout changes save a pending articulation step before changing the rows.
  await page.locator('#select-tool').click();
  await page.evaluate(async () => {
    await clip.addNotes([38, 37].map((pitch, i) => ({
      pitch, tick: (i === 0 ? 0 : 0.5) * Luna.TICKS_PER_BEAT, lengthTicks: 1000, velocity: 83, channel: 9,
    })));
    await mock.settled();
  });
  await page.getByRole('button', { name: 'Rows ▾' }).click();
  await page.getByLabel('Group by Instrument').check();
  await page.locator('#labels .group').first().waitFor();
  await page.getByRole('button', { name: 'Rows ▾' }).click();
  await settle();
  await page.locator('#labels [data-pitch="38"]').locator('xpath=..').locator('.instrument-name').click();
  await immediate([down, ['click', '#labels [aria-label="Collapse Kick"]']]);
  const collapsedKick = page.locator('#labels [aria-label="Expand Kick"]');
  await collapsedKick.waitFor();
  await settle();
  assert.deepEqual(await pitchesNow(), [36, 36, 36, 37, 37]);

  // Draw mode copies collapsed summary hits with Option/Alt-drag.
  await page.locator('#draw-tool').click();
  await settle();
  const groupY = () => collapsedKick.evaluate(el => {
    const row = el.closest('.instrument');
    const main = document.querySelector('main');
    main.scrollTop = main.scrollHeight;
    return [...row.parentElement.children].indexOf(row) * 26 + 13 - main.scrollTop;
  });
  const box = await canvas.boundingBox();
  let y = await groupY();
  await page.keyboard.down('Alt');
  await page.mouse.move(box.x + 104, box.y + y);
  await page.mouse.down();
  await page.mouse.move(box.x + 152, box.y + y, { steps: 5 });
  await page.mouse.up();
  await page.keyboard.up('Alt');
  await settle();
  assert.equal(await collapsedKick.count(), 1);
  assert.deepEqual(await pitchesNow(), [36, 36, 36, 36, 37, 37]);

  // A queued Option/Alt-click selects the summary hit without expanding its group.
  await page.locator('#labels [data-pitch="37"]').locator('xpath=..').locator('.instrument-name').click();
  y = await groupY();
  await page.evaluate(y => {
    window.dispatchEvent(new KeyboardEvent('keydown', {
      key: 'ArrowUp', code: 'ArrowUp', altKey: true, cancelable: true,
    }));
    const canvas = document.querySelector('canvas[aria-label="Drum hits"]');
    const rect = canvas.getBoundingClientRect();
    const event = {
      pointerId: 7, button: 0, bubbles: true, altKey: true,
      clientX: rect.left + 104, clientY: rect.top + y,
    };
    canvas.dispatchEvent(new PointerEvent('pointerdown', event));
    window.dispatchEvent(new PointerEvent('pointerup', event));
  }, y);
  await settle();
  assert.equal(await collapsedKick.count(), 1);
  assert.deepEqual(await pitchesNow(), [36, 36, 36, 36, 38, 38]);

  await canvas.click({ position: { x: 500, y: await groupY() } });
  await page.locator('#labels [aria-label="Collapse Kick"]').waitFor();

}

chromium.launch({ executablePath: process.env.CHROME_PATH }).then(async browser => {
  try { await check(browser); } finally { await browser.close(); }
});
