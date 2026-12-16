// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let added: HTMLScriptElement[];
let show: ReturnType<typeof vi.fn>;

async function loadAds() {
	vi.resetModules();
	return import('../src/lib/ads');
}

beforeEach(() => {
	added = [];
	// Record script tags instead of fetching them.
	vi.spyOn(document.head, 'appendChild').mockImplementation((el) => {
		added.push(el as HTMLScriptElement);
		return el;
	});
	show = vi.fn();
	window.ihtfyAds = { show, adFree: vi.fn().mockResolvedValue(false) };
});

afterEach(() => {
	vi.restoreAllMocks();
	delete window.ihtfyAds;
	localStorage.clear();
	// An expiry in the past: happy-dom keeps a Max-Age=0 cookie until the clock ticks.
	document.cookie = 'ihtfy-ad-free=; Expires=Thu, 01 Jan 1970 00:00:00 GMT';
});

describe('showAd', () => {
	it('adds the loader once and asks it for the ad when it arrives', async () => {
		const calls: unknown[] = [];
		const prepareBreaks = vi.fn((options?: { sound?: boolean }) => {
			calls.push(['prepareBreaks', options]);
		});
		show = vi.fn((box: HTMLElement, key: string) => {
			calls.push(['show', box, key]);
		});
		window.ihtfyAds = { show, adFree: vi.fn().mockResolvedValue(false), prepareBreaks };
		const { showAd } = await loadAds();
		const box = document.createElement('div');
		document.body.append(box);
		showAd(box, 'a');
		showAd(box, 'b');
		expect(added).toHaveLength(1);
		added[0]!.dispatchEvent(new Event('load'));
		await new Promise((resolve) => setTimeout(resolve));
		expect(calls).toEqual([
			['prepareBreaks', { sound: false }],
			['show', box, 'a'],
			['prepareBreaks', { sound: false }],
			['show', box, 'b']
		]);
		box.remove();
	});

	it('prepares no full-screen ad when the box left the page before the loader arrived', async () => {
		const prepareBreaks = vi.fn();
		window.ihtfyAds = { show, adFree: vi.fn().mockResolvedValue(false), prepareBreaks };
		const { showAd } = await loadAds();
		const box = document.createElement('div');
		document.body.append(box);
		showAd(box, 'a');
		box.remove();
		added[0]!.dispatchEvent(new Event('load'));
		await new Promise((resolve) => setTimeout(resolve));
		expect(prepareBreaks).not.toHaveBeenCalled();
		expect(show).not.toHaveBeenCalled();
	});
});

describe('loadForBuyer', () => {
	it('loads nothing for a visitor without an ad-free token', async () => {
		const { loadForBuyer } = await loadAds();
		loadForBuyer();
		expect(added).toHaveLength(0);
	});

	it('loads the loader at startup when localStorage holds a token', async () => {
		localStorage.setItem('ihtfy-ad-free', 'token');
		const { loadForBuyer, showAd } = await loadAds();
		loadForBuyer();
		expect(added).toHaveLength(1);
		expect(added[0]!.src).toBe('https://ihtfy.com/ads/v1.js');
		showAd(document.createElement('div'), 'a');
		expect(added).toHaveLength(1);
	});

	it('loads the loader at startup when only the cookie holds a token', async () => {
		document.cookie = 'ihtfy-ad-free=token';
		const { loadForBuyer } = await loadAds();
		loadForBuyer();
		expect(added).toHaveLength(1);
	});

	it('starts quietly when storage and cookies both throw', async () => {
		vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
			throw new Error('denied');
		});
		Object.defineProperty(document, 'cookie', {
			configurable: true,
			get() {
				throw new Error('denied');
			}
		});
		try {
			const { loadForBuyer } = await loadAds();
			expect(() => {
				loadForBuyer();
			}).not.toThrow();
			expect(added).toHaveLength(0);
		} finally {
			// @ts-expect-error removes the own property added above
			delete document.cookie;
		}
	});

	it('prepares no full-screen ad on a buyer startup load', async () => {
		const prepareBreaks = vi.fn();
		window.ihtfyAds = { show, adFree: vi.fn().mockResolvedValue(true), prepareBreaks };
		localStorage.setItem('ihtfy-ad-free', 'token');
		const { loadForBuyer } = await loadAds();
		loadForBuyer();
		added[0]!.dispatchEvent(new Event('load'));
		await new Promise((resolve) => setTimeout(resolve));
		expect(prepareBreaks).not.toHaveBeenCalled();
	});
});

describe("the loader's verdict on a saved token", () => {
	const tick = () => new Promise((resolve) => setTimeout(resolve));

	async function startWithToken(adFree: () => Promise<boolean>) {
		localStorage.setItem('ihtfy-ad-free', 'token');
		window.ihtfyAds = { show: vi.fn(), adFree };
		document.documentElement.classList.add('ad-free');
		const ads = await loadAds();
		const { get } = await import('svelte/store');
		ads.loadForBuyer();
		return { ...ads, buyerNow: () => get(ads.buyer) };
	}

	afterEach(() => {
		document.documentElement.classList.remove('ad-free');
		// Lets a check still waiting for the browser to come back online fire now, so it can't leak into the next test.
		window.dispatchEvent(new Event('online'));
	});

	it('treats the token as a purchase until the loader has answered', async () => {
		const { buyerNow } = await startWithToken(() => new Promise(() => {}));
		added[0]!.dispatchEvent(new Event('load'));
		await tick();
		expect(buyerNow()).toBe(true);
		expect(document.documentElement.classList.contains('ad-free')).toBe(true);
	});

	it('keeps the buyer layout when the loader accepts the token', async () => {
		const { buyerNow } = await startWithToken(() => Promise.resolve(true));
		added[0]!.dispatchEvent(new Event('load'));
		await tick();
		expect(buyerNow()).toBe(true);
		expect(document.documentElement.classList.contains('ad-free')).toBe(true);
	});

	it('restores the ordinary layout when the loader rejects the token', async () => {
		const { buyerNow } = await startWithToken(() => Promise.resolve(false));
		added[0]!.dispatchEvent(new Event('load'));
		await tick();
		expect(buyerNow()).toBe(false);
		expect(document.documentElement.classList.contains('ad-free')).toBe(false);
	});

	it('keeps the buyer layout when the loader cannot be reached', async () => {
		const { buyerNow } = await startWithToken(() => Promise.resolve(false));
		added[0]!.dispatchEvent(new Event('error'));
		await tick();
		expect(buyerNow()).toBe(true);
		expect(document.documentElement.classList.contains('ad-free')).toBe(true);
	});

	it('tries the check again when the browser comes back online', async () => {
		const { buyerNow } = await startWithToken(() => Promise.resolve(false));
		added[0]!.dispatchEvent(new Event('error'));
		await tick();
		expect(buyerNow()).toBe(true);
		window.dispatchEvent(new Event('online'));
		expect(added).toHaveLength(2);
		added[1]!.dispatchEvent(new Event('load'));
		await tick();
		expect(buyerNow()).toBe(false);
		expect(document.documentElement.classList.contains('ad-free')).toBe(false);
	});

	it('drops the buyer layout when the token is gone by the time the check is tried again', async () => {
		const { buyerNow } = await startWithToken(() => Promise.resolve(true));
		added[0]!.dispatchEvent(new Event('error'));
		await tick();
		localStorage.clear();
		window.dispatchEvent(new Event('online'));
		expect(buyerNow()).toBe(false);
		expect(document.documentElement.classList.contains('ad-free')).toBe(false);
	});

	it('starts without the buyer layout when no token is saved', async () => {
		localStorage.clear();
		const { buyer, loadForBuyer } = await loadAds();
		const { get } = await import('svelte/store');
		loadForBuyer();
		expect(get(buyer)).toBe(false);
		expect(added).toHaveLength(0);
	});
});

describe('checking the token again during the visit', () => {
	const tick = () => new Promise((resolve) => setTimeout(resolve));
	let stopWatching: (() => void) | undefined;

	async function watch(adFree: () => Promise<boolean>) {
		window.ihtfyAds = { show: vi.fn(), adFree };
		const ads = await loadAds();
		const { get } = await import('svelte/store');
		stopWatching = ads.watchBuyer();
		return { ...ads, buyerNow: () => get(ads.buyer) };
	}

	afterEach(() => {
		stopWatching?.();
		stopWatching = undefined;
		document.documentElement.classList.remove('ad-free');
		// Lets a check still waiting for the browser to come back online fire now, so it can't leak into the next test.
		window.dispatchEvent(new Event('online'));
	});

	it('takes the verdict on a token saved during the visit when the page comes back into view', async () => {
		const { buyerNow } = await watch(() => Promise.resolve(true));
		expect(added).toHaveLength(0);
		document.cookie = 'ihtfy-ad-free=token';
		document.dispatchEvent(new Event('visibilitychange'));
		expect(added).toHaveLength(1);
		// The new token is no purchase until the loader has judged it.
		expect(buyerNow()).toBe(false);
		expect(document.documentElement.classList.contains('ad-free')).toBe(false);
		added[0]!.dispatchEvent(new Event('load'));
		await tick();
		expect(buyerNow()).toBe(true);
		expect(document.documentElement.classList.contains('ad-free')).toBe(true);
	});

	it('keeps the ordinary layout when the loader rejects a token saved during the visit', async () => {
		const { buyerNow } = await watch(() => Promise.resolve(false));
		localStorage.setItem('ihtfy-ad-free', 'token');
		document.dispatchEvent(new Event('visibilitychange'));
		added[0]!.dispatchEvent(new Event('load'));
		await tick();
		expect(buyerNow()).toBe(false);
		expect(document.documentElement.classList.contains('ad-free')).toBe(false);
	});

	it('does not check when the page goes out of view', async () => {
		await watch(() => Promise.resolve(true));
		localStorage.setItem('ihtfy-ad-free', 'token');
		vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
		document.dispatchEvent(new Event('visibilitychange'));
		expect(added).toHaveLength(0);
	});

	it('stops checking once told to stop watching', async () => {
		await watch(() => Promise.resolve(true));
		stopWatching!();
		localStorage.setItem('ihtfy-ad-free', 'token');
		document.dispatchEvent(new Event('visibilitychange'));
		expect(added).toHaveLength(0);
	});

	it('drops the buyer layout when an unchecked token is gone as the page comes back into view', async () => {
		localStorage.setItem('ihtfy-ad-free', 'token');
		const { buyerNow } = await watch(() => new Promise(() => {}));
		document.documentElement.classList.add('ad-free');
		expect(buyerNow()).toBe(true);
		localStorage.clear();
		document.dispatchEvent(new Event('visibilitychange'));
		expect(buyerNow()).toBe(false);
		expect(document.documentElement.classList.contains('ad-free')).toBe(false);
	});

	it('keeps the buyer layout for the rest of the visit once the loader has accepted a token', async () => {
		localStorage.setItem('ihtfy-ad-free', 'token');
		const adFree = vi.fn().mockResolvedValue(true);
		const { buyerNow, recheckBuyer } = await watch(adFree);
		added[0]!.dispatchEvent(new Event('load'));
		await tick();
		expect(buyerNow()).toBe(true);
		// The loader goes on hiding every ad box even if the token is cleared, so the layout must not ask for one.
		localStorage.clear();
		document.dispatchEvent(new Event('visibilitychange'));
		recheckBuyer();
		await tick();
		expect(buyerNow()).toBe(true);
		expect(document.documentElement.classList.contains('ad-free')).toBe(true);
		expect(adFree).toHaveBeenCalledTimes(1);
	});

	it('asks for a loader that failed to load again, without waiting for an online event', async () => {
		localStorage.setItem('ihtfy-ad-free', 'token');
		const { buyerNow, recheckBuyer } = await watch(() => Promise.resolve(false));
		added[0]!.dispatchEvent(new Event('error'));
		await tick();
		expect(buyerNow()).toBe(true);
		recheckBuyer();
		expect(added).toHaveLength(2);
		added[1]!.dispatchEvent(new Event('load'));
		await tick();
		expect(buyerNow()).toBe(false);
	});

	it('takes the verdict from a loader that an ad asked for after the limit was reached', async () => {
		const { buyerNow, recheckBuyer, showAd } = await watch(() => Promise.resolve(true));
		// Bought during the visit, with the loader blocked at each of the three tries.
		localStorage.setItem('ihtfy-ad-free', 'token');
		for (let tries = 1; tries <= 3; tries++) {
			recheckBuyer();
			added.at(-1)!.dispatchEvent(new Event('error'));
			await tick();
		}
		recheckBuyer();
		expect(added).toHaveLength(3);
		const box = document.createElement('div');
		document.body.append(box);
		showAd(box, 'win-1');
		expect(added).toHaveLength(4);
		added[3]!.dispatchEvent(new Event('load'));
		await tick();
		expect(buyerNow()).toBe(true);
		expect(document.documentElement.classList.contains('ad-free')).toBe(true);
		box.remove();
	});

	it('takes the verdict on a token saved while the loader for an ad was on its way', async () => {
		const { buyerNow, showAd } = await watch(() => Promise.resolve(true));
		const box = document.createElement('div');
		document.body.append(box);
		showAd(box, 'win-1');
		localStorage.setItem('ihtfy-ad-free', 'token');
		added[0]!.dispatchEvent(new Event('load'));
		await tick();
		expect(buyerNow()).toBe(true);
		box.remove();
	});

	it('stops waiting for the browser to come back online once told to stop watching', async () => {
		localStorage.setItem('ihtfy-ad-free', 'token');
		await watch(() => Promise.resolve(false));
		added[0]!.dispatchEvent(new Event('error'));
		await tick();
		stopWatching!();
		window.dispatchEvent(new Event('online'));
		expect(added).toHaveLength(1);
	});

	it('keeps an accepted purchase when a slower check of an older token answers after it', async () => {
		localStorage.setItem('ihtfy-ad-free', 'old');
		const answers: ((free: boolean) => void)[] = [];
		const { buyerNow, recheckBuyer } = await watch(
			() => new Promise<boolean>((resolve) => answers.push(resolve))
		);
		added[0]!.dispatchEvent(new Event('load'));
		await tick();
		recheckBuyer();
		await tick();
		expect(answers).toHaveLength(2);
		answers[1]!(true);
		await tick();
		answers[0]!(false);
		await tick();
		expect(buyerNow()).toBe(true);
		expect(document.documentElement.classList.contains('ad-free')).toBe(true);
	});

	it('asks a loader that is still on its way only once', async () => {
		localStorage.setItem('ihtfy-ad-free', 'token');
		const { recheckBuyer } = await watch(() => Promise.resolve(true));
		recheckBuyer();
		recheckBuyer();
		expect(added).toHaveLength(1);
	});

	it('stops asking for a loader that stays blocked after three more tries, until the browser is back online', async () => {
		localStorage.setItem('ihtfy-ad-free', 'token');
		const { buyerNow, recheckBuyer } = await watch(() => Promise.resolve(false));
		for (let tries = 1; tries <= 3; tries++) {
			added.at(-1)!.dispatchEvent(new Event('error'));
			await tick();
			recheckBuyer();
			expect(added).toHaveLength(1 + tries);
		}
		added.at(-1)!.dispatchEvent(new Event('error'));
		await tick();
		recheckBuyer();
		document.dispatchEvent(new Event('visibilitychange'));
		expect(added).toHaveLength(4);
		expect(buyerNow()).toBe(true);
		window.dispatchEvent(new Event('online'));
		expect(added).toHaveLength(5);
		added[4]!.dispatchEvent(new Event('load'));
		await tick();
		expect(buyerNow()).toBe(false);
	});
});

describe('mayBeAdFree', () => {
	it('is false without a token and true with one in localStorage or the cookie', async () => {
		const { mayBeAdFree } = await loadAds();
		expect(mayBeAdFree()).toBe(false);
		localStorage.setItem('ihtfy-ad-free', 'token');
		expect(mayBeAdFree()).toBe(true);
		localStorage.clear();
		document.cookie = 'ihtfy-ad-free=token';
		expect(mayBeAdFree()).toBe(true);
	});
});

describe('showPlayAd', () => {
	const tick = () => new Promise((resolve) => setTimeout(resolve));

	it('loads nothing until the first tap, then asks for the ad', async () => {
		const { showPlayAd } = await loadAds();
		const box = document.createElement('div');
		document.body.append(box);
		showPlayAd(box, 'play/1');
		await tick();
		expect(added).toHaveLength(0);
		window.dispatchEvent(new Event('pointerdown'));
		await tick();
		expect(added).toHaveLength(1);
		added[0]!.dispatchEvent(new Event('load'));
		await tick();
		expect(show).toHaveBeenCalledWith(box, 'play/1');
		box.remove();
	});

	it('skips a box that left the page before the first key press', async () => {
		const { showPlayAd } = await loadAds();
		const box = document.createElement('div');
		document.body.append(box);
		showPlayAd(box, 'play/1');
		box.remove();
		window.dispatchEvent(new Event('keydown'));
		await tick();
		expect(added).toHaveLength(0);
	});

	it('counts a minute from the request before a new game may get a new ad', async () => {
		const now = vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
		const { showPlayAd, playAdIsStale } = await loadAds();
		expect(playAdIsStale()).toBe(true);
		const box = document.createElement('div');
		document.body.append(box);
		showPlayAd(box, 'play/1');
		await tick();
		window.dispatchEvent(new Event('pointerdown'));
		await tick();
		expect(playAdIsStale()).toBe(false);
		now.mockReturnValue(1_059_999);
		expect(playAdIsStale()).toBe(false);
		now.mockReturnValue(1_060_000);
		expect(playAdIsStale()).toBe(true);
		box.remove();
	});
});

describe('clearAdHash', () => {
	afterEach(() => {
		history.replaceState(null, '', '/');
	});

	it('drops a leftover #google_vignette hash while preserving history state and search', async () => {
		const state = { 'sveltekit:index': 42 };
		history.replaceState(state, '', '/?adtest=on#google_vignette');
		const { clearAdHash } = await loadAds();
		clearAdHash();
		expect(location.hash).toBe('');
		expect(location.search).toBe('?adtest=on');
		expect(history.state).toEqual(state);
	});

	it('leaves other hashes untouched', async () => {
		history.replaceState({ keep: true }, '', '/#section');
		const replaceState = vi.spyOn(history, 'replaceState');
		const { clearAdHash } = await loadAds();
		clearAdHash();
		expect(location.hash).toBe('#section');
		expect(replaceState).not.toHaveBeenCalled();
	});
});

describe('full-screen ad breaks', () => {
	const tick = () => new Promise((resolve) => setTimeout(resolve));

	function breakLoader(ready = true) {
		const state: {
			ready: boolean;
			ask?: AdBreakOptions;
			finish?: (showed: boolean) => void;
			fail?: (error: Error) => void;
		} = { ready };
		const adBreak = vi.fn((options: AdBreakOptions) => {
			state.ask = options;
			return new Promise<boolean>((resolve, reject) => {
				state.finish = resolve;
				state.fail = reject;
			});
		});
		window.ihtfyAds = {
			show,
			adFree: vi.fn().mockResolvedValue(false),
			prepareBreaks: vi.fn(),
			breakReady: () => state.ready,
			adBreak
		};
		return { state, adBreak };
	}

	function game(here = () => true) {
		const log: string[] = [];
		return {
			log,
			here,
			pause: () => log.push('pause'),
			resume: () => log.push('resume'),
			go: () => log.push('go')
		};
	}

	function clickElement(target: Element) {
		const event = new MouseEvent('click', { bubbles: true, cancelable: true });
		let received = false;
		target.addEventListener('click', () => {
			received = true;
		});
		target.dispatchEvent(event);
		return { received, prevented: event.defaultPrevented };
	}

	afterEach(() => {
		document.body.innerHTML = '';
	});

	it('starts at once with no loader, an older one, no ad ready, offline, or for a buyer', async () => {
		const { breakDue, breakThen } = await loadAds();
		for (const loader of [
			undefined,
			{ show, adFree: vi.fn().mockResolvedValue(false) },
			{
				show,
				adFree: vi.fn().mockResolvedValue(false),
				breakReady: () => false,
				adBreak: vi.fn()
			}
		]) {
			if (loader) window.ihtfyAds = loader;
			else delete window.ihtfyAds;
			const g = game();
			expect(breakDue()).toBe(false);
			breakThen(g);
			expect(g.log).toEqual(['go']);
		}

		// Offline
		const { adBreak } = breakLoader(true);
		const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
		const offlineGame = game();
		expect(breakDue()).toBe(false);
		breakThen(offlineGame);
		expect(offlineGame.log).toEqual(['go']);
		expect(adBreak).not.toHaveBeenCalled();
		onLine.mockReturnValue(true);

		// Buyer
		localStorage.setItem('ihtfy-ad-free', 'token');
		const buyerAds = await loadAds();
		const buyerGame = game();
		expect(buyerAds.breakDue()).toBe(false);
		buyerAds.breakThen(buyerGame);
		expect(buyerGame.log).toEqual(['go']);
		expect(adBreak).not.toHaveBeenCalled();
	});

	it('pauses the game, ignores duplicate calls, then resumes and goes on once', async () => {
		const { state, adBreak } = breakLoader(true);
		const { breakThen } = await loadAds();
		const g = game();
		breakThen(g);
		breakThen(g);
		expect(adBreak).toHaveBeenCalledTimes(1);
		expect(state.ask!.type).toBe('next');
		expect(g.log).toEqual([]);
		expect(state.ask!.beforeAd!()).toBeUndefined();
		expect(g.log).toEqual(['pause']);
		state.ask!.afterAd!();
		state.finish!(true);
		await tick();
		expect(g.log).toEqual(['pause', 'resume', 'go']);
	});

	it('goes on without pausing when no ad shows or when adBreak rejects', async () => {
		const { state } = breakLoader(true);
		const { breakThen } = await loadAds();
		const first = game();
		breakThen(first);
		state.finish?.(false);
		await tick();
		expect(first.log).toEqual(['go']);

		const second = game();
		breakThen(second);
		state.fail?.(new Error('failed'));
		await tick();
		expect(second.log).toEqual(['go']);
	});

	it('blocks clicks inside main until the ad covers it, lets outside clicks pass, and unblocks on a later control click', async () => {
		let now = 5000;
		vi.spyOn(performance, 'now').mockImplementation(() => now);
		const { state } = breakLoader(true);
		const { breakThen } = await loadAds();
		const main = document.createElement('main');
		const btn = document.createElement('button');
		const roleBtn = document.createElement('div');
		roleBtn.setAttribute('role', 'button');
		const bg = document.createElement('div');
		const outside = document.createElement('button');
		main.append(btn, roleBtn, bg);
		document.body.append(main, outside);

		const g = game();
		breakThen(g);
		expect(clickElement(btn)).toEqual({ received: false, prevented: true });
		expect(clickElement(outside)).toEqual({ received: true, prevented: false });

		state.ask?.beforeAd?.();
		now = 6900;
		expect(clickElement(btn)).toEqual({ received: false, prevented: true });

		now = 7000;
		expect(clickElement(bg)).toEqual({ received: true, prevented: false });
		expect(g.log).toEqual(['pause']);

		expect(clickElement(roleBtn)).toEqual({ received: true, prevented: false });
		expect(g.log).toEqual(['pause', 'resume']);

		state.ask?.afterAd?.();
		state.finish?.(true);
		await tick();
		expect(g.log).toEqual(['pause', 'resume']);

		state.ready = false;
		breakThen(g);
		expect(g.log).toEqual(['pause', 'resume', 'go']);
	});

	it('refuses an ad and keeps clicks working if the player left before it started', async () => {
		const { state } = breakLoader(true);
		const { breakThen } = await loadAds();
		const main = document.createElement('main');
		const btn = document.createElement('button');
		main.append(btn);
		document.body.append(main);

		const g = game(() => false);
		breakThen(g);
		expect(clickElement(btn)).toEqual({ received: true, prevented: false });
		expect(state.ask?.beforeAd?.()).toBe(false);
		state.finish?.(false);
		await tick();
		expect(g.log).toEqual([]);
		expect(clickElement(btn)).toEqual({ received: true, prevented: false });
	});
});
