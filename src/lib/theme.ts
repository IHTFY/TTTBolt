import { derived, get, writable } from 'svelte/store';
import { readStorage, writeStorage } from '$lib/storage';

// The light switch's state: lights on (light) or off (dark). The choice is saved under the key the
// earlier theme library used, so a saved choice carries over. Blocked storage makes it last for the
// visit.
const KEY = 'mode-watcher-mode';
type Mode = 'light' | 'dark';

const COLORS: Record<Mode, string> = { light: '#2e9fe0', dark: '#07090d' };
const inBrowser = typeof window !== 'undefined';
const lightQuery =
	inBrowser && typeof window.matchMedia === 'function'
		? window.matchMedia('(prefers-color-scheme: light)')
		: undefined;

function savedMode(): Mode | null {
	const saved = readStorage(KEY);
	return saved === 'light' || saved === 'dark' ? saved : null;
}

// The prerendered page has the lights on; the visitor's own setting applies once the page loads.
const systemMode = (): Mode => (!inBrowser || lightQuery?.matches ? 'light' : 'dark');

const saved = writable(savedMode());
const system = writable(systemMode());

/** The mode in effect: the saved choice, or the system setting when there is none. */
export const mode = derived([saved, system], ([$saved, $system]) => $saved ?? $system);

export function toggleMode() {
	const next: Mode = get(mode) === 'dark' ? 'light' : 'dark';
	saved.set(next);
	writeStorage(KEY, next);
}

// Session storage changes, and other storage areas, are not ours. Reading `localStorage` itself
// throws where storage is blocked.
function isOurs(event: StorageEvent) {
	try {
		return event.storageArea === localStorage && (event.key === KEY || event.key === null);
	} catch {
		return false;
	}
}

/** Puts the mode on the page and follows the system setting and other tabs; returns a stop function. */
export function watchMode(): () => void {
	const onSystem = () => {
		system.set(systemMode());
	};
	const onStorage = (event: StorageEvent) => {
		if (isOurs(event)) saved.set(savedMode());
	};
	lightQuery?.addEventListener('change', onSystem);
	addEventListener('storage', onStorage);
	// Catch up on anything that changed before the listeners were attached.
	saved.set(savedMode());
	onSystem();
	const stopApplying = mode.subscribe(($mode) => {
		const root = document.documentElement;
		root.classList.toggle('dark', $mode === 'dark');
		root.style.colorScheme = $mode;
		document.querySelector('meta[name="theme-color"]')?.setAttribute('content', COLORS[$mode]);
	});
	return () => {
		lightQuery?.removeEventListener('change', onSystem);
		removeEventListener('storage', onStorage);
		stopApplying();
	};
}
