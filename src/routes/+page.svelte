<script lang="ts">
	import '@fontsource/nunito/latin-600.css';
	import '@fontsource/nunito/latin-800.css';
	import { onMount, tick, untrack } from 'svelte';
	import { get } from 'svelte/store';
	import { AD_BOXES, adFits, resultsAdSize, type AdSize } from '$lib/adScreens';
	import {
		AD_SLOT,
		breakDue,
		breakThen,
		buyer,
		clearAdHash,
		playAdIsStale,
		recheckBuyer,
		showAd,
		watchBuyer
	} from '$lib/ads';
	import Game from '$lib/components/Game.svelte';
	import LightSwitch from '$lib/components/LightSwitch.svelte';
	import PlayAd from '$lib/components/PlayAd.svelte';
	import { boardEmpty, gameState, handleReset, outcome, type Outcome } from '$lib/game';
	import { watchMode } from '$lib/theme';
	import { reloadOnUpdate } from '$lib/updates';

	let mounted = false;
	onMount(() => {
		mounted = true;
		clearAdHash();
		return () => {
			mounted = false;
		};
	});
	onMount(watchBuyer);
	onMount(watchMode);

	// Keep the offline copy fresh: look for a new deploy whenever the app comes into view, and
	// reload once a new version has taken over, but never in the middle of a game: with marks on the
	// board the reload waits until the board is empty again (a new game).
	onMount(() => {
		if (!('serviceWorker' in navigator)) return;
		const sw = navigator.serviceWorker;
		const stopReloading = reloadOnUpdate(sw, boardEmpty);
		const check = () => {
			if (document.visibilityState === 'visible')
				void sw.getRegistration().then((r) => r?.update());
		};
		document.addEventListener('visibilitychange', check);
		return () => {
			stopReloading();
			document.removeEventListener('visibilitychange', check);
		};
	});

	// The button leaves the page the moment the board resets, so the second tap of a double-tap lands
	// on the cell that is now under it. A tap on the button (a click with a press count; Enter and
	// Space, and assistive tools, click with none) therefore makes the cells ignore clicks for half a
	// second, by the clicks' own timestamps. A tap after that is a deliberate one.
	const DOUBLE_TAP_MS = 500;
	let cellsHeldUntil = 0;
	function holdCells(event: MouseEvent) {
		if (
			event.timeStamp < cellsHeldUntil &&
			event.target instanceof Element &&
			event.target.closest('.cell')
		)
			event.stopImmediatePropagation();
	}

	function pauseForAd() {
		cellsHeldUntil = 0;
		const active = document.activeElement;
		if (active instanceof HTMLElement || active instanceof SVGElement) active.blur();
	}

	// The Play again button leaves the page with the result, which would drop keyboard focus to the
	// top of the document. Focus goes to the first cell of the new board instead.
	async function startNextGame() {
		handleReset();
		await tick();
		document.querySelector<SVGElement>('[role="button"][aria-label^="Cell 1:"]')?.focus();
	}

	function playAgain(event: MouseEvent) {
		if (event.detail > 0) cellsHeldUntil = event.timeStamp + DOUBLE_TAP_MS;
		if (!breakNext) {
			void startNextGame();
			return;
		}
		// Another tab can reset the shared game and finish a new one, with the same winner, while the
		// ad is up. Every saved change gives a new game object, so only the game this ad followed counts.
		const wonGame = get(gameState);
		breakThen({
			here: () => mounted && get(gameState) === wonGame,
			pause: pauseForAd,
			go: () => {
				void startNextGame();
			}
		});
	}

	// The board's own New game button, after a win with a break due, asks for the break as Play again
	// does, so it neither skips the ad nor slips past the clicks held back while the ad starts.
	function resetBoard(event: MouseEvent) {
		if (breakNext) playAgain(event);
		else handleReset();
	}

	// One ad per win during this visit. Opening the page on a saved win shows no ad: `seen` starts
	// undefined, so that first win isn't counted. When a full-screen break is due as the win appears,
	// the results screen skips its own display box so the two never stack, and asks for the break on
	// Play again; otherwise the box's size is chosen once from the window and connection then, so a
	// browser bar sliding away, reconnecting, going offline, or turning the phone before the loader
	// answers doesn't change it. A window too small for the results layout with a box, or an offline
	// win (no ad can be requested), gets no box and the plain screen.
	let wins = 0;
	let seen: Outcome['kind'] | undefined;
	let winAd = $state<{ key: string; size: AdSize | null; breakNext: boolean } | null>(null);
	function recordWin() {
		wins++;
		const online = navigator.onLine;
		const wantsBreak = online && breakDue();
		const size = online && !wantsBreak ? resultsAdSize(innerWidth, innerHeight) : null;
		winAd = { key: `win-${String(wins)}`, size, breakNext: wantsBreak };
		// Ad-free may have been bought in another tab since the last check, or that check may not
		// have reached the loader. The verdict changes `$buyer`, which updates `ad` and `breakNext`.
		recheckBuyer();
	}
	$effect(() => {
		const kind = $outcome.kind;
		untrack(() => {
			if (kind === 'won' && seen === 'playing') recordWin();
			if (kind === 'playing') winAd = null;
			seen = kind;
		});
	});
	// A saved ad-free token counts as a purchase until the loader has checked it; if it rejects the
	// token while the win is showing, the box comes then, and if it accepts a token saved during the
	// visit, the box goes. A box needs a connection when it is added, since no ad can be requested
	// offline. The results layout goes as soon as the board resets, before the effect above has run.
	// A move synced from another tab gives a new outcome object. Reading only who won keeps `ad` from
	// running again for the same win and dropping the box if the connection has gone since.
	const winner = $derived($outcome.kind === 'won' ? $outcome.winner : null);
	const ad = $derived(
		winner && winAd?.size && !$buyer && navigator.onLine
			? { key: winAd.key, ...AD_BOXES[winAd.size], size: winAd.size }
			: null
	);
	const breakNext = $derived(Boolean(winner && winAd?.breakNext && !$buyer && navigator.onLine));
	const results = $derived(ad !== null || breakNext);

	// The ad on screen stays as it is, and a new one is never asked for because the window changed. If
	// the window turns too small for that box (a phone on its side), the box is hidden, label and all,
	// so it neither breaks the layout nor covers the board; it comes back if the window grows again.
	let innerWidth = $state(0);
	let innerHeight = $state(0);
	const adFitsNow = $derived(ad !== null && adFits(ad.size, innerWidth, innerHeight));

	// A new game, when the board empties, gets a new ad beside it, unless the last one is under a
	// minute old: games can be that quick.
	let playAd = $state(0);
	let wasEmpty: boolean | undefined;
	$effect(() => {
		const empty = $boardEmpty;
		if (empty && wasEmpty === false && playAdIsStale()) playAd++;
		wasEmpty = empty;
	});
</script>

<svelte:window bind:innerWidth bind:innerHeight onclickcapture={holdCells} />

<svelte:head>
	<title>Tic-Tac-Toe Bolt</title>
</svelte:head>

<main class:scrolls={ad}>
	<!-- decorative swooshes, as on the box art -->
	<svg class="swoosh" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
		<path d="M-10 78 C 20 60, 45 95, 70 72 S 105 40, 115 55" />
		<path d="M60 -5 C 75 15, 95 10, 110 25" />
	</svg>

	<!-- the room itself going dark; the board's LEDs sit above this -->
	<div class="room" aria-hidden="true"></div>

	<div class="frame">
		<div class="play">
			<header>
				<h1>Infinite Tic-Tac-Toe</h1>
				<p class="status" aria-live="polite">
					{#if $outcome.kind === 'won'}
						<span class={$outcome.winner}>{$outcome.winner.toUpperCase()}</span> wins!{results
							? ''
							: ' Press the reset button to play again'}
					{:else}
						<span class={$gameState.turn}>{$gameState.turn.toUpperCase()}</span> to move · only 3 marks
						each
					{/if}
				</p>
			</header>

			<div class="stage">
				<div class="device-wrap">
					<Game onreset={resetBoard} />
				</div>
			</div>
		</div>

		<PlayAd game={playAd} hidden={results} />
	</div>

	{#if results}
		<!-- Everything to press comes before the ad, so no control sits beside it or past it. -->
		<div class="results">
			<div class="controls">
				<button class="again" onclick={playAgain}>Play again</button>
				<LightSwitch inline />
			</div>
			{#if ad}
				<!-- The links come first and the box last, 50px or more below them, so no control sits next
				     to the ad or on its far side; the shared loader adds "Remove ads" beside the Privacy link
				     in here. A win screen links only Privacy. The box keeps its size whether or not an ad
				     fills it. Hiding it keeps the ad already loaded, and none is asked for again when the
				     window grows back. -->
				<aside>
					<nav class="links">
						<a href="https://ihtfy.com/privacy/" target="_blank" rel="noopener">Privacy</a>
					</nav>
					<div class="ad" style:display={adFitsNow ? null : 'none'}>
						<p>Advertisements</p>
						<div
							class="box"
							style:width="{ad.width}px"
							style:height="{ad.height}px"
							style:min-height="{ad.height}px"
							data-ad-slot={AD_SLOT}
							data-ad-size={ad.size}
							use:showAd={ad.key}
						></div>
					</div>
				</aside>
			{/if}
		</div>
	{:else}
		<LightSwitch />
	{/if}
	{#if !ad}
		<!-- More games belongs to the play screen's footer only. -->
		<div class="pinned">
			<nav class="links">
				{#if $outcome.kind === 'playing'}
					<a href="https://ihtfy.com/projects/" target="_blank" rel="noopener">More games</a>
				{/if}
				<a href="https://ihtfy.com/privacy/" target="_blank" rel="noopener">Privacy</a>
			</nav>
		</div>
	{/if}
</main>

<style>
	/* A small reset: boxes include their borders, and buttons, links and headings take the page's
	   text styles. */
	:global(*, ::before, ::after) {
		box-sizing: border-box;
		border: 0 solid;
	}
	:global(html) {
		line-height: 1.5;
		-webkit-text-size-adjust: 100%;
		-webkit-tap-highlight-color: transparent;
	}
	:global(a) {
		color: inherit;
		text-decoration: inherit;
	}
	:global(button) {
		margin: 0;
		padding: 0;
		background: transparent;
		color: inherit;
		font: inherit;
		cursor: pointer;
	}
	:global(svg) {
		display: block;
	}
	:global(html),
	:global(body) {
		margin: 0;
		height: 100%;
		overflow: hidden;
		overscroll-behavior: none;
		background: #2e9fe0;
	}
	main {
		position: fixed;
		inset: 0;
		display: flex;
		flex-direction: column;
		align-items: center;
		padding: max(12px, env(safe-area-inset-top)) 16px max(10px, env(safe-area-inset-bottom));
		box-sizing: border-box;
		background: radial-gradient(120% 90% at 50% 40%, #3cb0ee 0%, #2e9fe0 55%, #2386c7 100%);
		font-family: 'Nunito', system-ui, sans-serif;
		color: #fff;
		overflow: hidden;
		touch-action: manipulation;
	}
	/* The results screen fits the window it was made for. If the window shrinks after (a phone turned
	   on its side), it scrolls rather than clips the ad. The scrollbar stays hidden so it can't narrow the page. */
	main.scrolls {
		overflow-y: auto;
		scrollbar-width: none;
	}
	.swoosh {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		pointer-events: none;
		fill: none;
		stroke: #f2cf1d;
		stroke-width: 9;
		stroke-linecap: round;
		vector-effect: non-scaling-stroke;
	}
	.swoosh path {
		vector-effect: non-scaling-stroke;
		stroke-width: clamp(28px, 7vmin, 70px);
	}
	.room {
		position: absolute;
		inset: 0;
		background: #020306;
		opacity: 0;
		pointer-events: none;
		transition: opacity 160ms ease-out;
	}
	:global(.dark) .room {
		opacity: 0.84;
	}
	/* The board's column, with the ad beside it on wide windows; the two stay centered together. */
	.frame {
		flex: 1;
		min-height: 0;
		width: 100%;
		display: grid;
		grid-template-columns: minmax(0, 640px) auto;
		justify-content: center;
	}
	.play {
		display: flex;
		flex-direction: column;
		align-items: center;
		min-height: 0;
	}
	header,
	.stage {
		position: relative;
	}
	header {
		transition: opacity 160ms;
	}
	:global(.dark) header {
		opacity: 0.35;
	}
	/* The links take their own row under the board, so larger text or a short window shrinks the
	   board instead of letting a link cover its New game control. */
	.pinned {
		position: relative;
		flex: none;
		align-self: flex-start;
		margin-left: max(0px, env(safe-area-inset-left));
		z-index: 10;
	}
	.links {
		display: flex;
		gap: 12px;
		font-weight: 700;
		font-size: clamp(0.8rem, 2.2vmin, 1rem);
		opacity: 0.75;
		transition: opacity 160ms;
	}
	/* inline-block keeps the padding in the row's height when the shared loader wraps the links in a
	   span, where a plain inline link's vertical padding would add nothing. */
	.links a {
		display: inline-block;
		padding: 4px 0;
		text-shadow: 0 1px 2px rgba(0, 0, 0, 0.45);
		color: #fff;
		text-decoration: none;
	}
	.links:hover,
	.links:focus-within {
		opacity: 1;
	}
	.links a:hover,
	.links a:focus-visible {
		text-decoration: underline;
	}
	:global(.dark) .links {
		opacity: 0.35;
	}
	header {
		text-align: center;
		flex: none;
	}
	/* The results screen: the board shrinks to what the buttons, links and box leave. It sits above
	   the swooshes and the dark room, so nothing draws over the ad. */
	.results {
		position: relative;
		z-index: 2;
		flex: none;
		width: 100%;
		display: grid;
		justify-items: center;
	}
	.controls {
		display: grid;
		grid-template-columns: 1fr auto;
		align-items: center;
		gap: 16px;
		width: min(100%, 340px);
		margin-bottom: 8px;
	}
	/* Left-aligned at the width of the controls, so the loader's "Remove ads" link joining the row moves nothing. */
	.results .links {
		width: min(100%, 340px);
	}
	.again {
		height: 44px;
		border: 0;
		border-radius: 22px;
		background: #111;
		color: #fff;
		font: inherit;
		font-weight: 800;
		font-size: 1rem;
		cursor: pointer;
		box-shadow: 0 2px 0 rgba(0, 0, 0, 0.18);
	}
	.again:active {
		transform: translateY(1px);
	}
	.again:focus-visible {
		outline: 2px solid #fff;
		outline-offset: 3px;
	}
	h1 {
		margin: 0;
		font-weight: 800;
		font-size: clamp(1.25rem, 4.5vmin, 2.2rem);
		letter-spacing: 0.01em;
		text-shadow: 0 2px 0 rgba(0, 0, 0, 0.12);
	}
	.status {
		margin: 0.2em 0 0;
		font-weight: 600;
		font-size: clamp(0.9rem, 2.8vmin, 1.25rem);
	}
	.status span {
		display: inline-block;
		min-width: 1.6em;
		padding: 0 0.35em;
		border-radius: 0.4em;
		background: #111;
		font-weight: 800;
	}
	.status .x {
		color: #ff6a3d;
	}
	.status .o {
		color: #3fb2ff;
	}
	.stage {
		flex: 1;
		min-height: 0;
		width: 100%;
		display: flex;
		align-items: center;
		justify-content: center;
		container-type: size;
	}
	.results aside {
		display: grid;
		justify-items: center;
		font-size: 0.75rem;
		font-weight: 600;
	}
	.ad {
		display: grid;
		justify-items: center;
		gap: 6px;
		margin-top: 32px;
	}
	.ad p {
		margin: 0;
		line-height: 16px;
		opacity: 0.75;
		text-shadow: 0 1px 2px rgba(0, 0, 0, 0.45);
	}
	.device-wrap {
		/* keep the 400:460 device fully visible in whatever space is left */
		width: min(100cqw, 100cqh * 400 / 460, 640px);
		aspect-ratio: 400 / 460;
	}
</style>
