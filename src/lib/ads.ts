// The ads on the winning screen and beside the board come from the shared
// IHTFY loader, which ihtfy.com serves for all the games (its source is in the
// IHTFY/com.ihtfy repo). Nothing ad-related loads before the player's first tap
// or key press: the loader arrives then on windows wide enough for the ad
// beside the board, otherwise at the first win, and AdSense after it at
// browser idle. A visitor who may have bought ad-free gets the loader at
// startup instead (loadForBuyer), so it can hide the ads before they show, and
// its verdict on the saved purchase decides the layout once it arrives.
import { get, writable } from 'svelte/store';
import { readStorage } from '$lib/storage';

const LOADER = import.meta.env.VITE_ADS_LOADER || 'https://ihtfy.com/ads/v1.js';

// The shared 300×250 display unit.
export const AD_SLOT = '6470163205';

// The games-play unit: 300×600 in AdSense; the 160×600 box uses it too.
export const PLAY_AD_SLOT = '7239875855';

let loader: Promise<unknown> | null = null;

// A loader script that ran without setting up `ihtfyAds` counts as one that failed, each time it's asked.
const loaderApi = () =>
	window.ihtfyAds ?? Promise.reject(new Error('The ad loader set up nothing'));

function load() {
	loader ??= new Promise((resolve, reject) => {
		const script = document.createElement('script');
		script.async = true;
		script.src = LOADER;
		script.addEventListener('load', resolve);
		script.addEventListener('error', () => {
			script.remove();
			loader = null;
			reject(new Error('The ad loader did not load'));
		});
		document.head.appendChild(script);
	});
	return loader.then(loaderApi);
}

/** Whether this browser holds an ad-free token, unchecked; the loader checks it. */
export function mayBeAdFree() {
	return Boolean(readStorage('ihtfy-ad-free')) || /(?:^|;\s*)ihtfy-ad-free=/.test(readCookie());
}

function readCookie() {
	try {
		return document.cookie;
	} catch {
		// Cookies off (a sandboxed frame): the page must still start.
		return '';
	}
}

/**
 * Whether the page lays out for a buyer of ad-free. A saved token is only a hint, so this starts as
 * the hint and takes the loader's verdict once that arrives. A loader that can't be reached (offline)
 * leaves the hint in place.
 */
export const buyer = writable(mayBeAdFree());

// A token check that would have to ask for the loader again, because the loader isn't on the page,
// does so at most this many times a visit when a win or a return to the page starts it. A loader
// that stays blocked would otherwise be asked for at every win.
const MAX_RECHECK_REQUESTS = 3;
let recheckRequests = 0;

// Once the loader has accepted a token it hides every ad box for the rest of the visit, whatever
// happens to the token, so the buyer layout stays as well and the checks stop.
let accepted = false;

function check(recheck: boolean) {
	if (accepted) return;
	if (!mayBeAdFree()) {
		// No token, or it has gone (a cookie that expired while a check waited): nothing to hold the
		// buyer layout.
		document.documentElement.classList.remove('ad-free');
		buyer.set(false);
		return;
	}
	if (recheck && !loader) {
		if (recheckRequests === MAX_RECHECK_REQUESTS) return;
		recheckRequests++;
	}
	load()
		.then((ads) => ads.adFree())
		.then((verdict) => {
			// A slower check of an older token must not undo a purchase accepted since it began.
			if (accepted) return;
			// The class app.html set from the hint comes off when the loader rejects the token, and goes
			// on for a purchase made during the visit, so the ad beside the board leaves with its label.
			const free = verdict === true;
			accepted = free;
			document.documentElement.classList.toggle('ad-free', free);
			buyer.set(free);
		})
		.catch(() => {
			addEventListener('online', loadForBuyer, { once: true });
		});
}

/**
 * Loads the loader now if this browser holds an ad-free token, so it can hide every ad box, and
 * takes its verdict on the token. If the loader can't be reached, the token stays the hint until
 * the browser is back online, the page comes back into view, or the next win, when the check is
 * tried again.
 */
export function loadForBuyer() {
	check(false);
}

/**
 * Checks the token again, for a win or a return to the page: ad-free can be bought in another tab
 * during the visit, and an earlier check may not have reached the loader. Only the loader's verdict
 * changes the layout here; a token it hasn't judged yet doesn't count as a purchase, so a token it
 * goes on to reject never takes the ads away and brings them back.
 */
export function recheckBuyer() {
	check(true);
}

/**
 * Checks a saved token at startup and each time the page comes back into view. Returns a function
 * that stops watching.
 */
export function watchBuyer() {
	loadForBuyer();
	const onVisible = () => {
		if (document.visibilityState === 'visible') recheckBuyer();
	};
	document.addEventListener('visibilitychange', onVisible);
	return () => {
		document.removeEventListener('visibilitychange', onVisible);
		removeEventListener('online', loadForBuyer);
	};
}

/** Fills `box` with an ad for the win or game named `key`; offline or on failure it stays empty. */
export function showAd(box: HTMLElement, key: string) {
	if (!navigator.onLine) return;
	load().then(
		(ads) => {
			if (box.isConnected) {
				// First, since AdSense must load with what a full-screen ad needs; this game has no sound.
				ads.prepareBreaks?.({ sound: false });
				ads.show(box, key);
			}
			// The loader that fills the box also hides it for a buyer, so its verdict on the token saved
			// by now is taken with every ad, even after the checks for a win or a return have stopped
			// asking for the loader.
			recheckBuyer();
		},
		() => {}
	);
}

// A full-screen ad adds #google_vignette to the address while it shows and steps Back off it as
// it closes. A reload or restored tab can bring that hash back with no ad up; drop it while
// keeping SvelteKit's history state so the next ad's Back stays on the game.
const AD_HASH = '#google_vignette';

/** Drops a leftover full-screen ad hash at startup without touching the router's history state. */
export function clearAdHash() {
	if (location.hash === AD_HASH) {
		history.replaceState(history.state, '', location.pathname + location.search);
	}
}

function breakApi() {
	if (typeof window === 'undefined') return undefined;
	const ads = window.ihtfyAds;
	if (typeof ads?.adBreak !== 'function' || typeof ads.breakReady !== 'function') return undefined;
	return { breakReady: ads.breakReady, adBreak: ads.adBreak };
}

/** Whether a full-screen ad may follow Play again. */
export function breakDue(): boolean {
	const api = breakApi();
	return Boolean(api && navigator.onLine && !get(buyer) && api.breakReady());
}

// An ad blocker can hide the ad once it has started, leaving the game in view and waiting.
// A press of a game control this long after the start shows that.
const AD_COVERS_MS = 2000;
let onBreak = false;

const inGame = (target: EventTarget | null): target is Element =>
	target instanceof Element && target.closest('main') !== null;

const isControl = (target: Element) => target.closest('button, [role="button"]') !== null;

function shouldSwallow(started: number | undefined, here: () => boolean) {
	if (started === undefined) return here();
	return performance.now() - started < AD_COVERS_MS;
}

function guardClicks(here: () => boolean, startedAt: () => number | undefined, cancel: () => void) {
	const onClick = (event: MouseEvent) => {
		if (!inGame(event.target)) return;
		const started = startedAt();
		if (shouldSwallow(started, here)) {
			event.stopPropagation();
			event.preventDefault();
			return;
		}
		if (started !== undefined && isControl(event.target)) cancel();
	};
	addEventListener('click', onClick, { capture: true });
	return () => {
		removeEventListener('click', onClick, { capture: true });
	};
}

interface BreakHandlers {
	here: () => boolean;
	pause?: () => void;
	resume?: () => void;
	go: () => void;
}

/**
 * Shows a full-screen ad if one is ready, then calls `go`; with none it calls `go` at once.
 * `pause` runs as the ad starts and `resume` as it ends. If the player has left by then (`here`
 * is false), the ad is refused or `go` is skipped. Until the ad covers the game, the game takes
 * no clicks. If it turns out not to cover it, the next control pressed ends the wait and does its
 * own work instead of `go`.
 */
export function breakThen({ here, pause, resume, go }: BreakHandlers) {
	if (onBreak) return;
	const api = breakApi();
	if (!api || !breakDue()) {
		go();
		return;
	}
	onBreak = true;
	let over = false;
	let started: number | undefined;
	const end = (moveOn: boolean) => {
		if (over) return;
		over = true;
		onBreak = false;
		stopClicks();
		if (started !== undefined && resume) resume();
		if (moveOn && here()) go();
	};
	const done = () => {
		end(true);
	};
	const stopClicks = guardClicks(
		here,
		() => started,
		() => {
			end(false);
		}
	);
	const beforeAd = () => {
		if (!here()) return false;
		started = performance.now();
		pause?.();
		return undefined;
	};
	void api.adBreak({ type: 'next', name: 'play-again', beforeAd, afterAd: done }).then(done, done);
}

// The player's first tap or key press, which the ad beside the board waits for
// instead of the page load. Made on first use, so prerendering never touches
// the window.
let firstInput: Promise<unknown> | null = null;

const afterFirstInput = () =>
	(firstInput ??= new Promise((resolve) => {
		for (const type of ['pointerdown', 'keydown']) {
			addEventListener(type, resolve, { once: true, capture: true });
		}
	}));

// When the ad beside the board was last requested.
let playAdAt = -Infinity;

/** Fills `box` with the ad shown during play once the player has tapped or pressed a key, if the box is still on the page. */
export function showPlayAd(box: HTMLElement, key: string) {
	void afterFirstInput().then(() => {
		if (!box.isConnected) return;
		playAdAt = Date.now();
		showAd(box, key);
	});
}

/** Whether a new game may get a new ad beside the board: at most one a minute, so quick games don't refresh it. */
export const playAdIsStale = () => Date.now() - playAdAt >= 60_000;
