import type { Readable } from 'svelte/store';

// `installing`: no version controls the page yet, so the next takeover is the first install, not an
// update. `updated`: a new version took over and the reload is waiting.
type Phase = 'installing' | 'current' | 'updated';

/**
 * Reloads the page once a new version of the app has taken over, but only while `idle` is true, so a
 * game in progress isn't dropped: an update that arrives mid-game waits until the board is empty
 * again. It also waits for the installed app's launch exit (`html.launching`), which a reload would
 * cut short. Returns a function that stops watching.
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

	const root = document.documentElement;
	const launch = new MutationObserver(() => {
		reloadIfReady();
	});
	const reloadIfReady = () => {
		if (phase !== 'updated' || !isIdle) return;
		if (root.classList.contains('launching')) {
			launch.observe(root, { attributeFilter: ['class'] });
			return;
		}
		launch.disconnect();
		phase = 'current';
		reload();
	};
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
		launch.disconnect();
		sw.removeEventListener('controllerchange', onChange);
	};
}
