import { expect, test, type Page } from '@playwright/test';

const RESULTS_BOX = '[data-ad-slot="6470163205"]';

interface StubBreak {
	start: () => boolean | undefined;
	end: () => void;
	none: () => void;
	vignette: () => void;
	closeVignette: (backFirst: boolean) => Promise<void>;
}

interface StubWindow extends Window {
	__ready?: boolean;
	__adFree?: boolean;
	__asked?: number;
	__lastType?: string;
	__prepared?: ({ sound?: boolean } | undefined)[];
	__shown?: string[];
	__break?: StubBreak;
	__main?: Element | null;
}

const LOADER_URL = 'https://ihtfy.com/ads/v1.js';

// Keep the service worker out of browser ad tests so Playwright's route stub intercepts v1.js
// reliably across Chromium, Firefox, and WebKit.
test.use({ serviceWorkers: 'block' });

function standInLoader(adFree: boolean) {
	return `(() => {
	window.__adFree = ${String(adFree)};
	window.__prepared = [];
	window.__shown = [];
	window.__asked = 0;
	window.ihtfyAds = {
		show(_box, key) { window.__shown.push(key); },
		adFree: () => Promise.resolve(Boolean(window.__adFree)),
		prepareBreaks(options) { window.__prepared.push(options); },
		breakReady: () => Boolean(window.__ready),
		adBreak(options) {
			if (window.__adFree) return Promise.resolve(false);
			window.__ready = false;
			window.__asked += 1;
			window.__lastType = options.type;
			return new Promise((resolve) => {
				window.__break = {
					start: () => options.beforeAd?.(),
					end() { options.afterAd?.(); resolve(true); },
					none: () => resolve(false),
					// A real full-screen ad adds #google_vignette as it shows and calls
					// history.back() when it closes. Back can land before or after afterAd.
					vignette() { location.hash = 'google_vignette'; },
					async closeVignette(backFirst) {
						const landed = new Promise((done) =>
							addEventListener('popstate', done, { once: true })
						);
						history.back();
						if (backFirst) await landed;
						options.afterAd?.();
						resolve(true);
						await landed;
					}
				};
			});
		}
	};
})();`;
}

async function withBreaks(page: Page, { adFree = false } = {}) {
	await page.route(LOADER_URL, (route) =>
		route.fulfill({ contentType: 'text/javascript', body: standInLoader(adFree) })
	);
	await page.route(
		/googlesyndication\.com|doubleclick\.net|adtrafficquality\.google|fundingchoicesmessages\.google\.com/,
		(route) => route.abort()
	);
}

async function winGame(page: Page) {
	for (const cell of [1, 4, 2, 5, 3]) {
		await page.getByRole('button', { name: `Cell ${String(cell)}: empty` }).click();
	}
	await expect(page.locator('.status')).toContainText('X wins!');
}

async function setBreakReady(page: Page, ready = true) {
	await page.evaluate((value) => {
		(window as StubWindow).__ready = value;
	}, ready);
}

async function resetWithKeyboard(page: Page) {
	// Keyboard click has detail === 0, so the next test move can land immediately without waiting
	// out the 500ms pointer double-tap guard.
	await page.getByRole('button', { name: 'Play again' }).press('Enter');
	await expect(page.locator('.status')).toContainText('X to move');
}

for (const backFirst of [false, true]) {
	const order = backFirst ? 'Back lands first' : 'Back lands last';
	test(`full-screen break never stacks on a results ad and survives #google_vignette (${order})`, async ({
		page
	}) => {
		await withBreaks(page);
		await page.goto('/');

		// Game 1: results screen shows its own display ad; a break becoming due while it is up waits.
		await winGame(page);
		await expect(page.locator(RESULTS_BOX)).toHaveCount(1);
		await expect
			.poll(() => page.evaluate(() => (window as StubWindow).__prepared))
			.toEqual([{ sound: false }]);
		await setBreakReady(page, true);
		await resetWithKeyboard(page);
		expect(await page.evaluate(() => (window as StubWindow).__asked)).toBe(0);

		// Game 2: break is due as the win appears, so the results screen skips its display ad.
		await winGame(page);
		await expect(page.locator(RESULTS_BOX)).toHaveCount(0);
		await expect(page.locator('.results aside')).toHaveCount(0);
		await expect(page.getByRole('link', { name: 'More games' })).toHaveCount(0);
		await expect(page.getByRole('link', { name: 'Privacy' })).toBeVisible();

		// Record the mounted <main> element to prove SvelteKit never remounts or navigates away.
		await page.evaluate(() => {
			(window as StubWindow).__main = document.querySelector('main');
		});

		const again = page.getByRole('button', { name: 'Play again' });
		await again.click();
		await page.evaluate(() => {
			(window as StubWindow).__break!.start();
			(window as StubWindow).__break!.vignette();
		});
		await expect(page).toHaveURL(/#google_vignette$/);
		await expect(again).not.toBeFocused();
		await expect(page.locator('.status')).toContainText('X wins!');
		expect(
			await page.evaluate(() => document.querySelector('main') === (window as StubWindow).__main)
		).toBe(true);

		await page.evaluate((first) => (window as StubWindow).__break!.closeVignette(first), backFirst);
		await expect(page.locator('.status')).toContainText('X to move');
		await expect(page.getByRole('button', { name: 'Play again' })).toHaveCount(0);
		await expect(page).not.toHaveURL(/#/);
		await expect(page.locator('[aria-label$=": empty"]')).toHaveCount(9);
		expect(
			await page.evaluate(() => document.querySelector('main') === (window as StubWindow).__main)
		).toBe(true);
		expect(await page.evaluate(() => (window as StubWindow).__asked)).toBe(1);
		expect(await page.evaluate(() => (window as StubWindow).__lastType)).toBe('next');

		// The new game takes moves right away.
		await page.getByRole('button', { name: 'Cell 1: empty' }).click();
		await expect(page.getByRole('button', { name: 'Cell 1: x' })).toBeVisible();
	});
}

test('pressing Back while a #google_vignette ad is up stays on the game and starts the new one', async ({
	page
}) => {
	await withBreaks(page);
	await page.goto('/');
	await winGame(page);
	await expect.poll(() => page.evaluate(() => (window as StubWindow).__prepared?.length)).toBe(1);
	await resetWithKeyboard(page);

	await setBreakReady(page, true);
	await winGame(page);
	await page.getByRole('button', { name: 'Play again' }).click();
	await page.evaluate(() => {
		(window as StubWindow).__break!.start();
		(window as StubWindow).__break!.vignette();
	});
	await expect(page).toHaveURL(/#google_vignette$/);

	// Simulates the phone's Back button popping #google_vignette while the ad closes.
	await page.goBack();
	await expect(page).not.toHaveURL(/#/);
	await expect(page.locator('.status')).toContainText('X wins!');
	await page.evaluate(() => {
		(window as StubWindow).__break!.end();
	});
	await expect(page.locator('.status')).toContainText('X to move');
	await expect(page.locator('[aria-label$=": empty"]')).toHaveCount(9);
});

test('leaving the win screen before the ad starts refuses the ad and keeps the new board', async ({
	page
}) => {
	await withBreaks(page);
	await page.goto('/');
	await winGame(page);
	await expect.poll(() => page.evaluate(() => (window as StubWindow).__prepared?.length)).toBe(1);
	await resetWithKeyboard(page);

	await setBreakReady(page, true);
	await winGame(page);
	await page.getByRole('button', { name: 'Play again' }).click();

	// Another tab starts a new game and plays X in cell 1 before Google answers.
	await page.evaluate(() => {
		localStorage.setItem(
			'gameState',
			JSON.stringify({ x: [null, null, 0], o: [null, null, null], turn: 'o', winner: null })
		);
		window.dispatchEvent(new StorageEvent('storage', { key: 'gameState' }));
	});
	const beforeResult = await page.evaluate(() => (window as StubWindow).__break!.start());
	expect(beforeResult).toBe(false);
	await page.evaluate(() => {
		(window as StubWindow).__break!.none();
	});
	await expect(page.getByRole('button', { name: 'Cell 1: x' })).toBeVisible();
});

test('a newer game another tab won while the ad is up stays when the ad closes', async ({
	page
}) => {
	await withBreaks(page);
	await page.goto('/');
	await winGame(page);
	await expect.poll(() => page.evaluate(() => (window as StubWindow).__prepared?.length)).toBe(1);
	await resetWithKeyboard(page);

	await setBreakReady(page, true);
	await winGame(page);
	await page.getByRole('button', { name: 'Play again' }).click();
	await page.evaluate(() => {
		(window as StubWindow).__break!.start();
	});

	// Another tab resets and X wins again on the bottom row. Its reset and its moves arrive here only
	// after its last save, so each one reads the finished game and X is still the winner.
	await page.evaluate(() => {
		localStorage.setItem(
			'gameState',
			JSON.stringify({ x: [6, 7, 8], o: [null, 0, 1], turn: 'o', winner: 'x' })
		);
		window.dispatchEvent(new StorageEvent('storage', { key: 'gameState' }));
		window.dispatchEvent(new StorageEvent('storage', { key: 'gameState' }));
	});
	await expect(page.getByRole('button', { name: 'Cell 7: x' })).toBeVisible();

	await page.evaluate(() => {
		(window as StubWindow).__break!.end();
	});
	await expect(page.locator('.status')).toContainText('X wins!');
	await expect(page.getByRole('button', { name: 'Cell 9: x' })).toBeVisible();
	expect(await page.evaluate(() => localStorage.getItem('gameState'))).toContain('[6,7,8]');
});

test('the board New game button asks for a due break and is held back while it starts', async ({
	page
}) => {
	await withBreaks(page);
	await page.goto('/');
	await winGame(page);
	await expect.poll(() => page.evaluate(() => (window as StubWindow).__prepared?.length)).toBe(1);
	await resetWithKeyboard(page);

	await setBreakReady(page, true);
	await winGame(page);
	const reset = page.getByRole('button', { name: 'New game' });
	await reset.click();
	expect(await page.evaluate(() => (window as StubWindow).__asked)).toBe(1);
	await expect(page.locator('.status')).toContainText('X wins!');

	// Enter on New game before the ad covers the page does nothing, as a click would.
	await reset.press('Enter');
	await expect(page.locator('.status')).toContainText('X wins!');
	await expect(page.getByRole('button', { name: 'Play again' })).toBeVisible();

	await page.evaluate(() => {
		(window as StubWindow).__break!.start();
		(window as StubWindow).__break!.end();
	});
	await expect(page.locator('.status')).toContainText('X to move');
	await expect(page.locator('[aria-label$=": empty"]')).toHaveCount(9);
	expect(await page.evaluate(() => (window as StubWindow).__asked)).toBe(1);

	// With no break due, Enter on New game starts a new game at once.
	await page.getByRole('button', { name: 'Cell 1: empty' }).click();
	await reset.press('Enter');
	await expect(page.locator('[aria-label$=": empty"]')).toHaveCount(9);
});

test('a reload with a leftover #google_vignette strips it and keeps later breaks working', async ({
	page
}) => {
	await withBreaks(page);
	await page.goto('/');
	await page.evaluate(() => {
		location.hash = 'google_vignette';
	});
	await page.reload();
	await expect(page).not.toHaveURL(/#/);

	await winGame(page);
	await expect.poll(() => page.evaluate(() => (window as StubWindow).__prepared?.length)).toBe(1);
	await resetWithKeyboard(page);

	await setBreakReady(page, true);
	await winGame(page);
	await page.getByRole('button', { name: 'Play again' }).click();
	await page.evaluate(() => {
		(window as StubWindow).__break!.start();
		(window as StubWindow).__break!.vignette();
	});
	await expect(page).toHaveURL(/#google_vignette$/);
	await page.evaluate(() => (window as StubWindow).__break!.closeVignette(true));
	await expect(page).not.toHaveURL(/#/);
	await expect(page.locator('.status')).toContainText('X to move');
});

test('an ad-free buyer gets no results ad, no prepareBreaks, and no break request', async ({
	page
}) => {
	await withBreaks(page, { adFree: true });
	await page.addInitScript(() => {
		localStorage.setItem('ihtfy-ad-free', 'token');
	});
	await page.goto('/');
	await setBreakReady(page, true);
	await winGame(page);
	await expect(page.locator(RESULTS_BOX)).toHaveCount(0);
	await expect(page.getByRole('button', { name: 'Play again' })).toHaveCount(0);
	expect(await page.evaluate(() => (window as StubWindow).__prepared)).toEqual([]);
	expect(await page.evaluate(() => (window as StubWindow).__asked)).toBe(0);
});

test('buying ad-free mid-game prevents both the results ad and any break request', async ({
	page
}) => {
	await withBreaks(page, { adFree: false });
	await page.goto('/');
	await winGame(page);
	await expect(page.locator(RESULTS_BOX)).toHaveCount(1);
	await expect.poll(() => page.evaluate(() => (window as StubWindow).__prepared?.length)).toBe(1);
	await resetWithKeyboard(page);

	// Player buys ad-free mid-game while a break is otherwise due.
	await page.evaluate(() => {
		localStorage.setItem('ihtfy-ad-free', 'bought');
		(window as StubWindow).__adFree = true;
		(window as StubWindow).__ready = true;
		document.dispatchEvent(new Event('visibilitychange'));
	});
	await winGame(page);
	await expect(page.locator(RESULTS_BOX)).toHaveCount(0);
	await expect(page.getByRole('button', { name: 'Play again' })).toHaveCount(0);
	expect(await page.evaluate(() => (window as StubWindow).__asked)).toBe(0);
});

async function expectNoResultsOverlap(page: Page) {
	const device = (await page.locator('.device').boundingBox())!;
	const reset = (await page.getByRole('button', { name: 'New game' }).boundingBox())!;
	const again = (await page.getByRole('button', { name: 'Play again' }).boundingBox())!;
	expect(device.y + device.height).toBeLessThanOrEqual(again.y);
	expect(reset.y + reset.height).toBeLessThanOrEqual(again.y);
}

test('wide desktop break-due win screen hides the side rail and keeps Play again clear of the board', async ({
	page
}) => {
	await page.setViewportSize({ width: 1390, height: 700 });
	await withBreaks(page);
	await page.goto('/');

	const rail = page.locator('.frame aside');
	await expect(rail).toBeVisible();

	await winGame(page);
	await expect(rail).toBeHidden();
	await expect
		.poll(() => page.evaluate(() => (window as StubWindow).__prepared?.length ?? 0))
		.toBeGreaterThan(0);
	await resetWithKeyboard(page);
	await expect(rail).toBeVisible();

	await setBreakReady(page, true);
	await winGame(page);
	await expect(page.locator(RESULTS_BOX)).toHaveCount(0);
	await expect(rail).toBeHidden();
	await expect(page.getByRole('link', { name: 'Privacy' })).toBeVisible();
	await expectNoResultsOverlap(page);

	// The center of New game stays unobstructed at 1390×700.
	const reset = page.getByRole('button', { name: 'New game' });
	await expect(reset).toBeVisible();
	const resetBox = (await reset.boundingBox())!;
	const hit = await page.evaluate(
		({ x, y }) => Boolean(document.elementFromPoint(x, y)?.closest('[aria-label="New game"]')),
		{ x: resetBox.x + resetBox.width / 2, y: resetBox.y + resetBox.height / 2 }
	);
	expect(hit).toBe(true);

	// The wider 300×600 rail breakpoint stays clear as well.
	await page.setViewportSize({ width: 1536, height: 768 });
	await expect(rail).toBeHidden();
	await expectNoResultsOverlap(page);

	// Clicking New game asks for the due break like Play again; the next game and the side rail come
	// back when it ends.
	await reset.click();
	expect(await page.evaluate(() => (window as StubWindow).__asked)).toBe(1);
	await page.evaluate(() => {
		(window as StubWindow).__break!.end();
	});
	await expect(page.locator('.status')).toContainText('X to move');
	await expect(rail).toBeVisible();
});
