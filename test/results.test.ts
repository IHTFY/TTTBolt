// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';

const RESULTS_BOX = '[data-ad-slot="6470163205"]';
const tick = () => new Promise((resolve) => setTimeout(resolve));

let added: HTMLScriptElement[];
let unmountPage: (() => void) | undefined;

function cleanUp() {
	unmountPage?.();
	unmountPage = undefined;
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	delete window.ihtfyAds;
	localStorage.clear();
	document.documentElement.classList.remove('ad-free');
	document.body.innerHTML = '';
}

afterEach(cleanUp);

// Mounts the page as the layout does, with a saved ad-free token that the stubbed loader will
// judge when the test lets it answer.
async function openPage({ token, online = true }: { token: boolean; online?: boolean }) {
	vi.resetModules();
	added = [];
	// Record the loader's script tag instead of fetching it; other elements are added as usual.
	const appendChild = document.head.appendChild.bind(document.head);
	vi.spyOn(document.head, 'appendChild').mockImplementation((el) => {
		if (!(el instanceof HTMLScriptElement)) return appendChild(el);
		added.push(el);
		return el;
	});
	const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(online);
	if (token) localStorage.setItem('ihtfy-ad-free', 'saved');
	// Every check waiting on the loader, answered together by `verdict`.
	const waiting: ((free: boolean) => void)[] = [];
	const show = vi.fn();
	const prepareBreaks = vi.fn();
	const breaks: {
		ready: boolean;
		ask?: AdBreakOptions;
		finish?: (showed: boolean) => void;
	} = { ready: false };
	const adBreak = vi.fn((options: AdBreakOptions) => {
		breaks.ready = false;
		breaks.ask = options;
		return new Promise<boolean>((resolve) => {
			breaks.finish = resolve;
		});
	});
	window.ihtfyAds = {
		show,
		adFree: () => new Promise<boolean>((resolve) => waiting.push(resolve)),
		prepareBreaks,
		breakReady: () => breaks.ready,
		adBreak
	};
	// Svelte is imported after the module reset so the page and `mount` share one runtime.
	const { flushSync, mount, unmount } = await import('svelte');
	const store = await import('../src/lib/game');
	const { default: Page } = await import('../src/routes/+page.svelte');
	const app = mount(Page, { target: document.body });
	flushSync();
	unmountPage = () => {
		void unmount(app);
	};
	return {
		show,
		prepareBreaks,
		adBreak,
		breaks,
		goOnline: () => onLine.mockReturnValue(true),
		goOffline: () => onLine.mockReturnValue(false),
		// X takes the top row.
		win: () => {
			for (const cell of [0, 3, 1, 4, 2]) store.handleClick(cell);
			flushSync();
		},
		// The loader's script arrives (the latest one asked for) and judges the token.
		verdict: async (free: boolean) => {
			added.at(-1)!.dispatchEvent(new Event('load'));
			await tick();
			for (const answer of waiting.splice(0)) answer(free);
			await tick();
			flushSync();
		}
	};
}

describe('results screen ad', () => {
	it('never shows a results box during play, to a buyer, or offline, at any size', async () => {
		const sizes = [
			[360, 640],
			[390, 750],
			[412, 800],
			[1280, 800],
			[2560, 1440]
		] as const;
		for (const [width, height] of sizes) {
			vi.stubGlobal('innerWidth', width);
			vi.stubGlobal('innerHeight', height);
			const playing = await openPage({ token: false });
			expect(document.querySelector(RESULTS_BOX)).toBeNull();
			playing.win();
			expect(document.querySelector(RESULTS_BOX)).not.toBeNull();
			cleanUp();
			const buyer = await openPage({ token: true });
			await buyer.verdict(true);
			expect(document.querySelector(RESULTS_BOX)).toBeNull();
			buyer.win();
			expect(document.querySelector(RESULTS_BOX)).toBeNull();
			cleanUp();
			const offline = await openPage({ token: false, online: false });
			offline.win();
			expect(document.querySelector(RESULTS_BOX)).toBeNull();
			cleanUp();
		}
		vi.unstubAllGlobals();
	});

	it('keeps the box when another tab saves the same win, even after going offline', async () => {
		const page = await openPage({ token: false });
		// After openPage, which resets the modules, so this is the page's own runtime.
		const { flushSync } = await import('svelte');
		page.win();
		const box = document.querySelector(RESULTS_BOX);
		expect(box).not.toBeNull();
		page.goOffline();
		window.dispatchEvent(new StorageEvent('storage', { key: 'gameState' }));
		flushSync();
		expect(document.querySelector(RESULTS_BOX)).toBe(box);
	});

	it('drops the box when another tab saves a win by the other side while offline', async () => {
		const page = await openPage({ token: false });
		const { flushSync } = await import('svelte');
		page.win();
		expect(document.querySelector(RESULTS_BOX)).not.toBeNull();
		page.goOffline();
		localStorage.setItem(
			'gameState',
			JSON.stringify({ x: [0, 1, 7], o: [3, 4, 5], turn: 'x', winner: 'o' })
		);
		window.dispatchEvent(new StorageEvent('storage', { key: 'gameState' }));
		flushSync();
		expect(document.querySelector('.status .o')).not.toBeNull();
		expect(document.querySelector(RESULTS_BOX)).toBeNull();
	});

	it('shows the box to a visitor with no saved token', async () => {
		const page = await openPage({ token: false });
		page.win();
		expect(document.querySelector('.results')).not.toBeNull();
		expect(document.querySelector(RESULTS_BOX)).not.toBeNull();
	});

	it('shows no box while a saved token is unchecked, and none once it is accepted', async () => {
		const page = await openPage({ token: true });
		page.win();
		expect(document.querySelector(RESULTS_BOX)).toBeNull();
		await page.verdict(true);
		expect(document.querySelector(RESULTS_BOX)).toBeNull();
	});

	it('adds the box to a win already on screen when the loader rejects the token', async () => {
		const page = await openPage({ token: true });
		page.win();
		expect(document.querySelector(RESULTS_BOX)).toBeNull();
		await page.verdict(false);
		expect(document.querySelector('.results')).not.toBeNull();
		expect(document.querySelector(RESULTS_BOX)).not.toBeNull();
	});

	it('shows the box to a win after the loader has rejected the token', async () => {
		const page = await openPage({ token: true });
		await page.verdict(false);
		page.win();
		expect(document.querySelector(RESULTS_BOX)).not.toBeNull();
	});

	it('shows the plain screen, with no reserved box, for a win made offline', async () => {
		const page = await openPage({ token: false, online: false });
		page.win();
		expect(document.querySelector(RESULTS_BOX)).toBeNull();
		expect(document.querySelector('.results')).toBeNull();
		expect(document.querySelector('.pinned')).not.toBeNull();
	});

	it('adds no box to a win made offline when the browser reconnects before the verdict', async () => {
		const page = await openPage({ token: true, online: false });
		page.win();
		page.goOnline();
		await page.verdict(false);
		expect(document.querySelector(RESULTS_BOX)).toBeNull();
		expect(document.querySelector('.results')).toBeNull();
	});

	it('adds no box to a win made online when the browser drops offline before the verdict', async () => {
		const page = await openPage({ token: true });
		page.win();
		page.goOffline();
		await page.verdict(false);
		expect(document.querySelector(RESULTS_BOX)).toBeNull();
	});

	it('keeps the box chosen at the win when the window changes before the verdict', async () => {
		const page = await openPage({ token: true });
		page.win();
		// A phone turned on its side before the loader answered.
		vi.stubGlobal('innerHeight', 300);
		window.dispatchEvent(new Event('resize'));
		await page.verdict(false);
		vi.unstubAllGlobals();
		expect(document.querySelector(RESULTS_BOX)).not.toBeNull();
	});

	it('follows a purchase made in another tab when the page comes back into view', async () => {
		const page = await openPage({ token: false });
		page.win();
		expect(document.querySelector('.results')).not.toBeNull();
		expect(document.querySelector(RESULTS_BOX)).not.toBeNull();
		localStorage.setItem('ihtfy-ad-free', 'bought');
		document.dispatchEvent(new Event('visibilitychange'));
		await page.verdict(true);
		expect(document.querySelector(RESULTS_BOX)).toBeNull();
		expect(document.querySelector('.results')).toBeNull();
		// The links leave the box's column with it, so the loader hiding that column can't take them.
		expect(document.querySelector('.pinned .links')).not.toBeNull();
		expect(document.documentElement.classList.contains('ad-free')).toBe(true);
	});

	it('follows a purchase made in another tab at the next win when the page never left view', async () => {
		const page = await openPage({ token: false });
		page.win();
		await page.verdict(false);
		document.querySelector<HTMLButtonElement>('.again')!.click();
		await tick();
		localStorage.setItem('ihtfy-ad-free', 'bought');
		page.win();
		await page.verdict(true);
		expect(document.querySelector(RESULTS_BOX)).toBeNull();
		expect(document.querySelector('.results')).toBeNull();
		expect(document.querySelector('.pinned .links')).not.toBeNull();
	});

	it('asks again at the next win for a loader that failed to load, and takes its verdict then', async () => {
		const page = await openPage({ token: true });
		expect(added).toHaveLength(1);
		// The first request fails while the browser stays online, so no online event will retry it.
		added[0]!.dispatchEvent(new Event('error'));
		await tick();
		page.win();
		expect(added).toHaveLength(2);
		expect(document.querySelector(RESULTS_BOX)).toBeNull();
		await page.verdict(false);
		expect(document.querySelector('.results')).not.toBeNull();
		expect(document.querySelector(RESULTS_BOX)).not.toBeNull();
		expect(document.documentElement.classList.contains('ad-free')).toBe(false);
	});

	it('gives each win its own ad key and a box of the size chosen at that win', async () => {
		vi.stubGlobal('innerWidth', 390);
		vi.stubGlobal('innerHeight', 844);
		const page = await openPage({ token: false });
		page.win();
		const first = document.querySelector<HTMLElement>(RESULTS_BOX)!;
		expect(first.dataset.adSize).toBe('300x250');
		expect(first.style.height).toBe('250px');
		added[0]!.dispatchEvent(new Event('load'));
		await tick();
		document.querySelector<HTMLButtonElement>('.again')!.click();
		await tick();
		// The window shrinks between the two games, so the second win gets a smaller box.
		vi.stubGlobal('innerHeight', 500);
		window.dispatchEvent(new Event('resize'));
		page.win();
		await tick();
		const second = document.querySelector<HTMLElement>(RESULTS_BOX)!;
		expect(page.show.mock.calls).toEqual([
			[first, 'win-1'],
			[second, 'win-2']
		]);
		expect(second).not.toBe(first);
		expect(second.dataset.adSize).toBe('320x50');
		expect(second.style.width).toBe('320px');
		expect(second.style.height).toBe('50px');
	});

	it('keeps the More games link off the win screen, with and without a results ad', async () => {
		const linkNames = (within: string) =>
			[...document.querySelectorAll(`${within} .links a`)].map((a) => a.textContent);
		const page = await openPage({ token: false });
		expect(linkNames('.pinned')).toEqual(['More games', 'Privacy']);
		page.win();
		expect(document.querySelector(RESULTS_BOX)).not.toBeNull();
		expect(linkNames('main')).toEqual(['Privacy']);
		document.querySelector<HTMLButtonElement>('.again')!.click();
		await tick();
		expect(linkNames('.pinned')).toEqual(['More games', 'Privacy']);
		page.goOffline();
		page.win();
		expect(document.querySelector(RESULTS_BOX)).toBeNull();
		expect(linkNames('main')).toEqual(['Privacy']);
	});

	it('moves keyboard focus to the first cell of the new board after Play again', async () => {
		const page = await openPage({ token: false });
		page.win();
		const again = document.querySelector<HTMLButtonElement>('.again')!;
		again.focus();
		expect(document.activeElement).toBe(again);
		again.click();
		await tick();
		expect(document.querySelector('.again')).toBeNull();
		expect(document.activeElement?.getAttribute('aria-label')).toBe('Cell 1: empty');
	});

	describe('a double-tap on Play again', () => {
		// A tap that ends in a click with a press count, as a finger or mouse gives. The event's own
		// timestamp is what the page reads, so a test sets it instead of waiting.
		const tapAt = (target: Element, at: number) => {
			const click = new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 });
			Object.defineProperty(click, 'timeStamp', { value: at });
			target.dispatchEvent(click);
		};
		const cell = (n: number) => document.querySelector(`[aria-label^="Cell ${String(n)}:"]`)!;

		it('leaves the new board empty, and a deliberate tap after it places a mark', async () => {
			const page = await openPage({ token: false });
			for (const gap of [150, 300, 450]) {
				page.win();
				tapAt(document.querySelector('.again')!, 10_000);
				await tick();
				// The second tap lands on the cell that took the button's place.
				tapAt(cell(8), 10_000 + gap);
				await tick();
				expect(document.querySelectorAll('[aria-label$=": empty"]')).toHaveLength(9);
				tapAt(cell(8), 10_000 + 700);
				await tick();
				expect(cell(8).getAttribute('aria-label')).toBe('Cell 8: x');
				document
					.querySelector<SVGElement>('[aria-label="New game"]')!
					.dispatchEvent(new MouseEvent('click', { bubbles: true }));
				await tick();
			}
		});

		it('still lets Play again by keyboard be followed at once by a mark', async () => {
			const page = await openPage({ token: false });
			page.win();
			const again = document.querySelector<HTMLButtonElement>('.again')!;
			// Enter on a focused button clicks with no press count.
			again.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }));
			await tick();
			tapAt(cell(1), performance.now() + 1);
			await tick();
			expect(cell(1).getAttribute('aria-label')).toBe('Cell 1: x');
		});
	});

	it('does not place a mark from a held Enter key that moved focus to a cell', async () => {
		const page = await openPage({ token: false });
		page.win();
		document.querySelector<HTMLButtonElement>('.again')!.click();
		await tick();
		const cell = document.activeElement!;
		cell.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true }));
		await tick();
		expect(cell.getAttribute('aria-label')).toBe('Cell 1: empty');
		cell.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
		await tick();
		expect(cell.getAttribute('aria-label')).toBe('Cell 1: x');
	});

	it('folds the side rail away while the results box shows, and brings it back with the next game', async () => {
		vi.stubGlobal('innerWidth', 1536);
		vi.stubGlobal('innerHeight', 768);
		const page = await openPage({ token: false });
		const rail = document.querySelector('.frame aside')!;
		expect(rail.classList.contains('hidden')).toBe(false);
		page.win();
		expect(document.querySelector(RESULTS_BOX)).not.toBeNull();
		expect(rail.classList.contains('hidden')).toBe(true);
		document.querySelector<HTMLButtonElement>('.again')!.click();
		await tick();
		expect(rail.classList.contains('hidden')).toBe(false);
		vi.unstubAllGlobals();
	});

	it('keeps the folded rail box as it is when the window resizes, and sizes it again with the next game', async () => {
		let slotWidth = 300;
		const notify: (() => void)[] = [];
		vi.stubGlobal(
			'ResizeObserver',
			class {
				callback: (entries: unknown[]) => void;
				constructor(callback: (entries: unknown[]) => void) {
					this.callback = callback;
				}
				observe(target: Element) {
					notify.push(() => {
						this.callback([{ target }]);
					});
				}
				unobserve() {}
				disconnect() {}
			}
		);
		vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (
			this: HTMLElement
		) {
			return this.classList.contains('slot') ? slotWidth : 0;
		});
		const resize = async (width: number) => {
			slotWidth = width;
			for (const fire of notify) fire();
			await tick();
		};
		const page = await openPage({ token: false });
		await tick();
		const railBox = () => document.querySelector('.frame aside .box');
		const first = railBox();
		expect(first?.getAttribute('data-ad-size')).toBe('300x600');
		page.win();
		await resize(160);
		expect(railBox()).toBe(first);
		document.querySelector<HTMLButtonElement>('.again')!.click();
		await tick();
		expect(railBox()?.getAttribute('data-ad-size')).toBe('160x600');
		vi.unstubAllGlobals();
	});
});

describe('full-screen ad breaks on results', () => {
	it('skips the results display box when a break is due and starts the new game after the break', async () => {
		vi.stubGlobal('innerWidth', 1536);
		vi.stubGlobal('innerHeight', 768);
		const page = await openPage({ token: false });
		page.breaks.ready = true;
		page.win();
		expect(document.querySelector(RESULTS_BOX)).toBeNull();
		expect(document.querySelector('.results aside')).toBeNull();
		expect(document.querySelector('.frame aside')!.classList.contains('hidden')).toBe(true);
		expect([...document.querySelectorAll('main .links a')].map((a) => a.textContent)).toEqual([
			'Privacy'
		]);
		const again = document.querySelector<HTMLButtonElement>('.again')!;
		again.focus();
		again.click();
		expect(page.adBreak).toHaveBeenCalledTimes(1);
		expect(page.breaks.ask!.type).toBe('next');
		expect(page.breaks.ask!.beforeAd!()).toBeUndefined();
		expect(document.activeElement).not.toBe(again);
		expect(document.querySelector('.again')).not.toBeNull();
		page.breaks.ask!.afterAd!();
		page.breaks.finish!(true);
		await tick();
		expect(document.querySelector('.again')).toBeNull();
		expect(document.querySelector('.frame aside')!.classList.contains('hidden')).toBe(false);
		expect(document.querySelectorAll('[aria-label$=": empty"]')).toHaveLength(9);
		expect(document.activeElement?.getAttribute('aria-label')).toBe('Cell 1: empty');
		vi.unstubAllGlobals();
	});

	it('never stacks a full-screen break after a results screen that already showed a display box', async () => {
		const page = await openPage({ token: false });
		page.win();
		expect(document.querySelector(RESULTS_BOX)).not.toBeNull();
		page.breaks.ready = true;
		document.querySelector<HTMLButtonElement>('.again')!.click();
		await tick();
		expect(page.adBreak).not.toHaveBeenCalled();
		expect(document.querySelectorAll('[aria-label$=": empty"]')).toHaveLength(9);
	});

	it('refuses the break and skips reset if another tab starts a new game before the ad starts', async () => {
		const page = await openPage({ token: false });
		const { flushSync } = await import('svelte');
		page.breaks.ready = true;
		page.win();
		document.querySelector<HTMLButtonElement>('.again')!.click();
		expect(page.adBreak).toHaveBeenCalledTimes(1);
		localStorage.setItem(
			'gameState',
			JSON.stringify({ x: [null, null, 0], o: [null, null, null], turn: 'o', winner: null })
		);
		window.dispatchEvent(new StorageEvent('storage', { key: 'gameState' }));
		flushSync();
		expect(page.breaks.ask?.beforeAd?.()).toBe(false);
		page.breaks.finish?.(false);
		await tick();
		expect(document.querySelector('[aria-label^="Cell 1:"]')?.getAttribute('aria-label')).toBe(
			'Cell 1: x'
		);
	});

	it('drops a pending break screen when the player buys ad-free in another tab', async () => {
		const page = await openPage({ token: false });
		page.breaks.ready = true;
		page.win();
		expect(document.querySelector('.again')).not.toBeNull();
		localStorage.setItem('ihtfy-ad-free', 'bought');
		document.dispatchEvent(new Event('visibilitychange'));
		await page.verdict(true);
		expect(document.querySelector('.again')).toBeNull();
		expect(document.querySelector(RESULTS_BOX)).toBeNull();
		expect(page.adBreak).not.toHaveBeenCalled();
	});
});
