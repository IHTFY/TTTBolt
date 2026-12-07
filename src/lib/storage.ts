// Storage can be blocked (a sandboxed frame, strict privacy settings) or full. The game must still
// start, so every read and write goes through these, and a failure acts like an empty slot.

export function readStorage(key: string): string | null {
	try {
		return localStorage.getItem(key);
	} catch {
		return null;
	}
}

export function writeStorage(key: string, value: string) {
	try {
		localStorage.setItem(key, value);
	} catch {
		// Blocked or full storage: the value lasts for the visit.
	}
}
