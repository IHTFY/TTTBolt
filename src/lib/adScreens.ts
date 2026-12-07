// The size of the ad box on the results screen after a win. The board never has an ad box on a
// phone; wide windows get the ad beside the board instead (PlayAd.svelte).
export type AdSize = '300x250' | '320x100' | '320x50';

// Height the results layout needs besides the board and the ad box (padding, heading,
// button row, links, label, and the 50px gaps; +page.svelte's styles add up to this),
// and the smallest board the layout may squeeze to.
const FIXED_HEIGHT = 230;
const MIN_BOARD_HEIGHT = 200;
const SIDE_PADDING = 32;

export const AD_BOXES: Record<AdSize, { width: number; height: number }> = {
	'300x250': { width: 300, height: 250 },
	'320x100': { width: 320, height: 100 },
	'320x50': { width: 320, height: 50 }
};
// Biggest first: the first one that leaves room for the board is used.
const ORDER: AdSize[] = ['300x250', '320x100', '320x50'];

/** Whether a box still fits the window with the whole results layout in view, say after the phone turned on its side. */
export function adFits(size: AdSize, width: number, height: number): boolean {
	const box = AD_BOXES[size];
	return (
		width >= box.width + SIDE_PADDING && height >= FIXED_HEIGHT + MIN_BOARD_HEIGHT + box.height
	);
}

/** The largest box that fits a window with the whole results layout in view, or null if none does. */
export function resultsAdSize(width: number, height: number): AdSize | null {
	return ORDER.find((size) => adFits(size, width, height)) ?? null;
}
