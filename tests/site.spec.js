const { test, expect } = require('@playwright/test');

const GRID_IDS = ['aiGrid', 'socialGrid', 'videoGrid', 'messagingGrid'];

test('page has no uncaught JavaScript errors and links use valid URLs', async ({ page }) => {
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.message));

  const response = await page.goto('/', { waitUntil: 'domcontentloaded' });
  expect(response && response.ok()).toBeTruthy();
  await expect(page.locator('.platform-card').first()).toBeVisible();
  await page.waitForTimeout(700);

  const linkProblems = await page.locator('a[href]').evaluateAll(links => {
    const allowed = new Set(['http:', 'https:', 'mailto:', 'tel:', 'sms:']);
    return links.flatMap(link => {
      const raw = (link.getAttribute('href') || '').trim();
      if (!raw) return [{ href: raw, reason: 'empty href' }];
      try {
        const parsed = new URL(raw, document.baseURI);
        return allowed.has(parsed.protocol) ? [] : [{ href: raw, reason: 'unsupported protocol ' + parsed.protocol }];
      } catch (error) {
        return [{ href: raw, reason: 'invalid URL' }];
      }
    });
  });
  expect(linkProblems).toEqual([]);
  expect(pageErrors).toEqual([]);
});

test('local images and Arabic web fonts load', async ({ page, request }) => {
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => document.fonts.ready);

  const localImages = await page.locator('img').evaluateAll(images => images
    .map(image => image.currentSrc || image.src)
    .filter(src => {
      if (!src || src.startsWith('data:')) return false;
      try { return new URL(src, document.baseURI).origin === location.origin; }
      catch (_) { return false; }
    }));
  expect(localImages.length).toBeGreaterThan(0);
  for (const src of localImages) {
    const asset = await request.get(src);
    expect(asset.ok(), `local image should return HTTP 200: ${src}`).toBeTruthy();
  }

  const fontStatus = await page.evaluate(() => ({
    family: getComputedStyle(document.body).fontFamily,
    cairoAvailable: document.fonts.check('16px Cairo'),
    loadedFace: Array.from(document.fonts).some(face => /Cairo/i.test(face.family) && face.status === 'loaded')
  }));
  expect(fontStatus.family).toMatch(/Cairo/i);
  expect(fontStatus.cairoAvailable).toBeTruthy();
  expect(fontStatus.loadedFace).toBeTruthy();
});

test('no horizontal overflow at common phone widths', async ({ page }) => {
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  for (const width of [320, 360, 390, 430]) {
    await page.setViewportSize({ width, height: 844 });
    await page.waitForTimeout(80);
    const dimensions = await page.evaluate(() => ({
      viewport: document.documentElement.clientWidth,
      document: document.documentElement.scrollWidth,
      body: document.body.scrollWidth
    }));
    expect(dimensions.document, `document overflow at ${width}px: ${JSON.stringify(dimensions)}`)
      .toBeLessThanOrEqual(dimensions.viewport + 1);
    expect(dimensions.body, `body overflow at ${width}px: ${JSON.stringify(dimensions)}`)
      .toBeLessThanOrEqual(dimensions.viewport + 1);
  }
});

test('card order can be changed, survives filtering and reload, and remains local', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.removeItem('jameel_card_order_v1'));
  await page.reload({ waitUntil: 'domcontentloaded' });

  const grid = page.locator('#aiGrid');
  await expect(grid.locator('.platform-card')).toHaveCount(10);
  const before = await grid.locator('.platform-card').evaluateAll(cards => cards.map(card => card.dataset.id));
  await page.locator('#reorderCardsBtn').click();
  await grid.locator('.platform-card').nth(0).evaluate(element => element.scrollIntoView({ block: 'center', inline: 'center' }));
  await page.evaluate(() => document.fonts.ready);
  let source = await grid.locator('.platform-card').nth(0).boundingBox();
  expect(source).toBeTruthy();

  await page.mouse.click(source.x + source.width / 2, source.y + source.height / 2);
  await expect.poll(() => grid.locator('.platform-card').evaluateAll(cards => cards.map(card => card.dataset.id)))
    .toEqual(before);

  await grid.locator('.platform-card').nth(0).evaluate(element => element.scrollIntoView({ block: 'center', inline: 'center' }));
  source = await grid.locator('.platform-card').nth(0).boundingBox();
  const target = await grid.locator('.platform-card').nth(1).boundingBox();
  expect(source).toBeTruthy();
  expect(target).toBeTruthy();
  const direction = await grid.evaluate(element => getComputedStyle(element).direction);
  const dropX = target.x + target.width * (direction === 'rtl' ? 0.2 : 0.8);
  const dropY = target.y + target.height / 2;
  const scrollBeforeDrag = await page.evaluate(() => window.scrollY);
  await page.mouse.move(source.x + source.width / 2, source.y + source.height / 2);
  await page.mouse.down();
  await page.mouse.move(dropX, dropY, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(100);
  expect(await page.evaluate(() => window.scrollY)).toBe(scrollBeforeDrag);

  await expect.poll(() => grid.locator('.platform-card').evaluateAll(cards => cards.map(card => card.dataset.id)))
    .toEqual([before[1], before[0], ...before.slice(2)]);
  const changed = await grid.locator('.platform-card').evaluateAll(cards => cards.map(card => card.dataset.id));
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('jameel_card_order_v1')));
  expect(saved.aiGrid).toHaveLength(before.length);
  expect(new Set(saved.aiGrid)).toEqual(new Set(before));

  await page.locator('#searchInput').fill('Gemini');
  await expect(grid.locator('.platform-card')).toHaveCount(1);
  await page.locator('#searchInput').fill('');
  await expect(grid.locator('.platform-card')).toHaveCount(before.length);
  await expect.poll(() => grid.locator('.platform-card').evaluateAll(cards => cards.map(card => card.dataset.id)))
    .toEqual(changed);

  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect.poll(() => grid.locator('.platform-card').evaluateAll(cards => cards.map(card => card.dataset.id)))
    .toEqual(changed);
  expect(await page.evaluate(() => localStorage.getItem('jameel_card_order_v1'))).toBeTruthy();
});
