declare global {
	interface ImportMetaEnv {
		/** A stand-in loader for local buyer tests; the live loader otherwise. */
		readonly VITE_ADS_LOADER?: string;
	}
	interface Window {
		/** The shared ad loader, once https://ihtfy.com/ads/v1.js has loaded. Its verdict is checked,
		 *  since the loader can change without this app. */
		ihtfyAds?: { show(box: HTMLElement, key: string): void; adFree(): Promise<unknown> };
		/** Set by src/app.html on a fresh launch of the installed app; the game calls it once its board
		 *  is on screen, with the animations that carry the launch screen into the game. */
		launchExit?: (play: (overlay: HTMLElement) => Animation[]) => void;
	}
}

export {};
