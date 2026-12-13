import type { Readable } from 'svelte/store';

// `installing`: no version controls the page yet, so the next takeover is the first install, not an
// update. `updated`: a new version took over and the reload is waiting.
type Phase = 'installing' | 'current' | 'updated';

// How long the board stays up after the launch before a waiting update reloads. A tap aimed at the
// board as the launch ends lands within this, starts a game, and so holds the reload. It is kept
// short so the reload comes before a tap by someone who waited to see the board.
const LAUNCH_GAP_MS = 300;

const launching = () => document.documentElement.classList.contains('launching');

// Calls `then` once the launch has ended and the gap after it has passed. Returns a cancel.
function afterLaunch(then: () => void) {
	let gap: ReturnType<typeof setTimeout> | undefined;
	const launch = new MutationObserver(() => {
		if (launching()) return;
		launch.disconnect();
		gap = setTimeout(then, LAUNCH_GAP_MS);
	});
	launch.observe(document.documentElement, { attributeFilter: ['class'] });
	return () => {
		launch.disconnect();
		clearTimeout(gap);
	};
}

/**
 * Reloads the page once a new version of the app has taken over, but only while `idle` is true, so a
 * game in progress isn't dropped: an update that arrives mid-game waits until the board is empty
 * again. It also waits for the installed app's launch exit (`html.launching`), which a reload would
 * cut short, and a moment more, so the first tap on the board isn't lost. Returns a function that
 * stops watching.
 */
export function reloadOnUpdate(
	sw: Pick<ServiceWorkerContainer, 'addEventListener' | 'removeEventListener' | 'controller'>,
	idle: Readable<boolean>,
	reload: () => void = () => {
		location.reload();
	}
) {
	let phase: Phase = sw.controller ? 'current' : 'installing';
	let isIdle = false;

	let stopWaiting = () => {};
	function reloadIfReady() {
		if (phase !== 'updated' || !isIdle) return;
		stopWaiting();
		if (launching()) {
			stopWaiting = afterLaunch(reloadIfReady);
			return;
		}
		phase = 'current';
		reload();
	}
	const onChange = () => {
		phase = phase === 'installing' ? 'current' : 'updated';
		reloadIfReady();
	};

	const stopIdle = idle.subscribe((value) => {
		isIdle = value;
		reloadIfReady();
	});
	sw.addEventListener('controllerchange', onChange);
	return () => {
		stopIdle();
		stopWaiting();
		sw.removeEventListener('controllerchange', onChange);
	};
}
