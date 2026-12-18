import { expect, test, type Page } from '@playwright/test';

const LOADER_URL = 'https://ihtfy.com/ads/v1.js';
const REMOVE_ADS_URL = 'https://ihtfy.com/ad-free';

// Keep the service worker out of this test so Playwright's route stub intercepts v1.js reliably.
test.use({ serviceWorkers: 'block' });

// Stands in for the shared loader. Like the real one, adding "Remove ads" replaces the Privacy link
// with a span holding both links. The test calls __addRemoveAds() itself so it can measure the screen
// before and after the link joins.
function standInLoader(adFree: boolean) {
	return `(() => {
	window.__addRemoveAds = () => {
		const privacy = document.querySelector('.results aside a[href$="/privacy/"]');
		const row = document.createElement('span');
		const style = getComputedStyle(privacy);
		for (const property of ['fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'color']) {
			row.style[property] = style[property];
		}
		row.style.whiteSpace = 'nowrap';
		const link = privacy.cloneNode(false);
		link.href = '${REMOVE_ADS_URL}';
		link.textContent = 'Remove ads';
		privacy.replaceWith(row);
		row.append(privacy, ' · ', link);
	};
	window.ihtfyAds = {
		show() { window.__shown = true; },
		adFree: () => Promise.resolve(${String(adFree)}),
		prepareBreaks() {},
		breakReady: () => false,
		adBreak: () => Promise.resolve(false)
	};
})();`;
}

async function stubAds(page: Page, adFree = false) {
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

function measure(page: Page) {
	return page.evaluate(() => {
		const top = (selector: string) => document.querySelector(selector)!.getBoundingClientRect().top;
		return {
			again: top('.results .again'),
			controls: top('.results .controls'),
			links: document.querySelector('.results .links')!.getBoundingClientRect().height,
			box: top('.results .box')
		};
	});
}

for (const [width, height] of [
	[390, 844],
	[360, 640],
	[1366, 768]
] as const) {
	test(`adding Remove ads to the results links moves nothing at ${String(width)}x${String(height)}`, async ({
		page
	}) => {
		await stubAds(page);
		await page.setViewportSize({ width, height });
		await page.goto('/?adtest=on');
		await winGame(page);
		await expect(page.locator('.results .links')).toBeVisible();
		// The loader is asked to fill the box once the results ad has mounted for good.
		await expect.poll(() => page.evaluate(() => '__shown' in window)).toBe(true);

		const before = await measure(page);
		await page.evaluate(() => {
			(window as unknown as { __addRemoveAds: () => void }).__addRemoveAds();
		});
		await expect(page.getByRole('link', { name: 'Remove ads' })).toBeVisible();
		const after = await measure(page);

		// Chromium lays out in 1/64 px steps, so the same row can differ by a hair; 8 px is the bug.
		for (const key of Object.keys(before) as (keyof typeof before)[]) {
			expect(Math.abs(after[key] - before[key]), key).toBeLessThan(0.05);
		}
	});
}

test('a buyer of ad-free gets no results block, links row, box, or empty gap', async ({ page }) => {
	await stubAds(page, true);
	await page.addInitScript(() => {
		localStorage.setItem('ihtfy-ad-free', 'token');
	});
	await page.goto('/?adtest=on');
	await winGame(page);
	await expect(page.locator('.results')).toHaveCount(0);
	await expect(page.locator('[data-ad-slot]').first()).toBeHidden();
	await expect(page.getByText('Advertisements').first()).toBeHidden();
	await expect(page.getByRole('link', { name: 'Privacy' })).toBeVisible();
});
