// Run after npm run build with Playwright on NODE_PATH and CHROME_PATH set for system Chrome.
const { chromium } = require('playwright');
const { readFileSync } = require('node:fs');
const assert = require('node:assert/strict');

async function check(browser) {
  const page = await browser.newPage({ viewport: { width: 320, height: 480 } });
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
    await mock.settled();
    const client = await Luna.connect({ port_: mock.port() });
    window.notes = [];
    Luna.SendMidi.prototype.sendMidiNote = async (_, track, pitch, velocity, on) => notes.push([pitch, on]);
    window.Luna = { ...Luna, connect: async () => client };
  });
  await page.addScriptTag({ path: 'dist/main.js' });
  await page.locator('#maps').waitFor();
  await page.locator('#unused').uncheck();
  const kick = page.locator('.instrument').filter({ has: page.locator('[data-pitch="36"]') });
  const name = kick.locator('.instrument-name');
  const field = page.getByRole('textbox', { name: 'Instrument name' });
  await name.dblclick();
  assert.equal(await field.evaluate(el => el.value.slice(el.selectionStart, el.selectionEnd)), 'Kick');
  await field.fill('Main <kick>');
  // Insert unmapped pitches above the draft without moving keyboard focus.
  await page.locator('#unmapped').evaluate(el => el.click());
  assert.equal(await field.evaluate(el => el === document.activeElement && el.value), 'Main <kick>');
  await field.press('Enter');
  await kick.getByText('Main <kick>').waitFor();
  assert.equal(await page.locator('[data-pitch="35"]').getAttribute('title'), 'Audition Kick Alternative');
  await name.dblclick();
  await field.fill('Discard');
  await field.press('Escape');
  assert.equal(await name.textContent(), 'Main <kick>');
  await name.dblclick();
  await field.fill('Discard');
  const reset = page.locator('.name-editor button');
  assert.ok(await reset.evaluate(el => el.scrollWidth <= el.clientWidth));
  await field.press('Tab');
  assert.ok(await reset.evaluate(el => el === document.activeElement));
  await page.keyboard.press('Tab');
  await kick.getByText('Discard').waitFor();
  await name.dblclick();
  await field.press('Tab');
  await page.keyboard.press('Enter');
  await kick.getByText('Kick', { exact: true }).waitFor();
  await name.dblclick();
  await field.fill('Bass');
  await field.press('Enter');
  await kick.getByText('Bass').waitFor();
  await name.dblclick();
  await reset.click();
  await kick.getByText('Kick', { exact: true }).waitFor();
  await name.dblclick();
  await field.fill('Bass');
  await field.blur();
  await kick.getByTitle('Reset to default').click();
  await kick.getByText('Kick', { exact: true }).waitFor();
  assert.deepEqual(await page.evaluate(() => notes), []);
  await kick.locator('.speaker svg').hover();
  await page.mouse.down();
  assert.deepEqual(await page.evaluate(() => notes), [[36, true]]);
  await page.mouse.move(280, 10);
  await page.mouse.up();
  await kick.locator('.speaker').press('Space');
  assert.deepEqual(await page.evaluate(() => notes), [[36, true], [36, false], [36, true], [36, false]]);
}

chromium.launch({ executablePath: process.env.CHROME_PATH }).then(async browser => {
  try { await check(browser); } finally { await browser.close(); }
});
