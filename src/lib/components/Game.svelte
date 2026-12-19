<script lang="ts">
	import { onMount } from 'svelte';
	import { board, handleClick, handleReset, gameState, outcome } from '$lib/game';

	// The page swaps in its own reset after a win, when a full-screen ad is due before the next game.
	let { onreset = handleReset }: { onreset?: (event: MouseEvent) => void } = $props();

	// cell centres on the 400 x 460 device canvas
	const cells = Array.from({ length: 9 }, (_, i) => ({
		x: 100 + (i % 3) * 100,
		y: 95 + Math.floor(i / 3) * 100
	}));

	// black glass face: rounded square with gently pinched sides
	const face =
		'M83 30 C140 30 160 39 200 39 C240 39 260 30 317 30 A48 48 0 0 1 365 78 ' +
		'C365 135 356 155 356 195 C356 235 365 255 365 312 A48 48 0 0 1 317 360 ' +
		'C260 360 240 351 200 351 C160 351 140 360 83 360 A48 48 0 0 1 35 312 ' +
		'C35 255 44 235 44 195 C44 155 35 135 35 78 A48 48 0 0 1 83 30 Z';

	// A mark's color lit, and dimmed as it is about to vanish.
	const COLORS = {
		x: { lit: '#ff5a2c', dim: '#6d2616' },
		o: { lit: '#2ea8ff', dim: '#17405f' }
	};
	const DIMMED = new Map(Object.values(COLORS).map(({ lit, dim }) => [lit, dim]));

	type Status = 'alive' | 'dying' | 'win' | 'lose';
	function status(i: number): Status {
		const now = $outcome;
		switch (now.kind) {
			case 'won':
				return now.line.includes(i) ? 'win' : 'lose';
			case 'playing':
				return i === now.dying ? 'dying' : 'alive';
		}
	}

	// Enter or Space works a control, once per press: a held key doesn't repeat it.
	const onActivate = (action: (event: KeyboardEvent) => void) => (event: KeyboardEvent) => {
		if (!event.repeat && (event.key === 'Enter' || event.key === ' ')) action(event);
	};
	// Enter or Space on New game clicks it, as on a real button, so a page that holds back clicks
	// while a full-screen ad is starting holds back the key too.
	const clickOnKey = onActivate((event) => {
		event.currentTarget?.dispatchEvent(
			new MouseEvent('click', { bubbles: true, cancelable: true })
		);
	});

	// A fresh launch of the installed app opens on a copy of the launch screen (src/app.html). Its
	// icon's board lands on this board's glass while the yellow tile melts into the case, and the
	// icon's four marks go out oldest first, dimming as a mark about to vanish does in play. An icon
	// that isn't there gets no animations, so the launch screen just fades.
	let device: SVGSVGElement;
	function launchExit(overlay: HTMLElement): Animation[] {
		const icon = overlay.querySelector<SVGSVGElement>('#launch-icon');
		const tile = icon?.querySelector('.tile');
		if (!icon || !tile) return [];
		const from = icon.getBoundingClientRect();
		const to = device.getBoundingClientRect();
		// The icon's board is 290 of its 512 units; the glass is 330 of the device's 400, centered on (200, 195).
		const unit = to.width / 400;
		const scale = (330 * unit) / ((from.width * 290) / 512);
		const dx = to.left + 200 * unit - (from.left + from.width / 2);
		const dy = to.top + 195 * unit - (from.top + from.height / 2);
		const marks = [...icon.querySelectorAll('.mark')].map((mark, i) => {
			const lit = mark.getAttribute('stroke') ?? '';
			const dim = DIMMED.get(lit) ?? lit;
			return mark.animate(
				[
					{ stroke: lit, opacity: 1 },
					{ stroke: dim, opacity: 1, offset: 0.4 },
					{ stroke: dim, opacity: 0 }
				],
				{ delay: 300 + i * 130, duration: 300, fill: 'forwards' }
			);
		});
		return [
			overlay.animate(
				{ backgroundColor: ['#2e9fe0', 'rgb(46 159 224 / 0)'] },
				{ duration: 600, easing: 'ease-in', fill: 'forwards' }
			),
			icon.animate(
				{
					transform: ['none', `translate(${String(dx)}px, ${String(dy)}px) scale(${String(scale)})`]
				},
				{ duration: 750, easing: 'cubic-bezier(0.5, 0, 0.2, 1)', fill: 'forwards' }
			),
			tile.animate({ opacity: [1, 0] }, { duration: 500, easing: 'ease-in', fill: 'forwards' }),
			...marks,
			icon.animate({ opacity: [1, 0] }, { delay: 850, duration: 200, fill: 'forwards' })
		];
	}
	onMount(() => {
		window.launchExit?.(launchExit);
	});
</script>

<svg
	bind:this={device}
	class="device"
	viewBox="0 0 400 460"
	xmlns="http://www.w3.org/2000/svg"
	role="application"
	aria-label="Tic-Tac-Toe Bolt board"
>
	<defs>
		<linearGradient id="body" x1="0" y1="0" x2="0" y2="1">
			<stop offset="0" stop-color="#ffe44d" />
			<stop offset="1" stop-color="#f5c800" />
		</linearGradient>
		<linearGradient id="rim" x1="0" y1="0" x2="1" y2="0">
			<stop offset="0" stop-color="#f0a53a" />
			<stop offset="0.5" stop-color="#e98a2c" />
			<stop offset="1" stop-color="#d9731f" />
		</linearGradient>
		<radialGradient id="glass" cx="0.35" cy="0.2" r="1">
			<stop offset="0" stop-color="#26262a" />
			<stop offset="0.55" stop-color="#101012" />
			<stop offset="1" stop-color="#050506" />
		</radialGradient>
		<linearGradient id="gloss" x1="0" y1="0" x2="0" y2="1">
			<stop offset="0" stop-color="#fff" stop-opacity="0.09" />
			<stop offset="0.45" stop-color="#fff" stop-opacity="0.02" />
			<stop offset="0.46" stop-color="#fff" stop-opacity="0" />
		</linearGradient>
		<linearGradient id="line" gradientUnits="userSpaceOnUse" x1="60" y1="55" x2="340" y2="335">
			<stop offset="0" stop-color="#fafafa" />
			<stop offset="1" stop-color="#cfcfd2" />
		</linearGradient>
		<filter id="shadow" x="-20%" y="-20%" width="140%" height="150%">
			<feDropShadow dx="0" dy="14" stdDeviation="12" flood-color="#0b3a66" flood-opacity="0.45" />
		</filter>
		<filter id="glow" x="-50%" y="-50%" width="200%" height="200%">
			<feGaussianBlur in="SourceGraphic" stdDeviation="3.5" result="b" />
			<feMerge>
				<feMergeNode in="b" />
				<feMergeNode in="SourceGraphic" />
			</feMerge>
		</filter>
		<!-- wider halo, used when the room is dark -->
		<filter id="bloom" x="-80%" y="-80%" width="260%" height="260%">
			<feGaussianBlur in="SourceGraphic" stdDeviation="3" result="near" />
			<feGaussianBlur in="SourceGraphic" stdDeviation="10" result="far" />
			<feMerge>
				<feMergeNode in="far" />
				<feMergeNode in="near" />
				<feMergeNode in="SourceGraphic" />
			</feMerge>
		</filter>
		<!-- light each mark casts onto the glass around it -->
		<radialGradient id="spill-x">
			<stop offset="0" stop-color="#ff5a2c" stop-opacity="0.35" />
			<stop offset="1" stop-color="#ff5a2c" stop-opacity="0" />
		</radialGradient>
		<radialGradient id="spill-o">
			<stop offset="0" stop-color="#2ea8ff" stop-opacity="0.35" />
			<stop offset="1" stop-color="#2ea8ff" stop-opacity="0" />
		</radialGradient>
		<clipPath id="faceClip"><path d={face} /></clipPath>
	</defs>

	<!-- shell: orange base rim + yellow top -->
	<g class="shell" filter="url(#shadow)">
		<rect x="10" y="22" width="380" height="424" rx="78" fill="url(#rim)" />
		<rect x="10" y="10" width="380" height="420" rx="78" fill="url(#body)" />
		<rect
			x="14"
			y="13"
			width="372"
			height="412"
			rx="75"
			fill="none"
			stroke="#fff6b0"
			stroke-opacity="0.7"
			stroke-width="3"
		/>
	</g>

	<!-- glass face -->
	<path d={face} fill="#c9a400" transform="translate(0 2)" />
	<path d={face} fill="url(#glass)" />
	<rect x="35" y="30" width="330" height="330" fill="url(#gloss)" clip-path="url(#faceClip)" />

	<!-- grid -->
	<g stroke="url(#line)" stroke-width="7" stroke-linecap="round">
		<path d="M150 58 V332" />
		<path d="M250 58 V332" />
		<path d="M62 145 H338" />
		<path d="M62 245 H338" />
	</g>

	<!-- turn indicator socket -->
	<circle cx="66" cy="398" r="9" fill="#2a2a2a" />

	<!-- reset button -->
	<g
		class="btn"
		role="button"
		tabindex="0"
		aria-label="New game"
		transform="translate(334 398)"
		onclick={onreset}
		onkeydown={clickOnKey}
	>
		<rect x="-30" y="-24" width="60" height="48" fill="transparent" />
		<circle r="15" fill="#e3b400" />
		<circle r="13" fill="#2b2b2b" />
		<path
			d="M5 -3.5 A6.5 6.5 0 1 0 6 3"
			fill="none"
			stroke="#e8e8e8"
			stroke-width="2.2"
			stroke-linecap="round"
		/>
		<path d="M6.8 -8 L6.8 -2.2 L1.2 -3.2 Z" fill="#e8e8e8" />
	</g>

	<!-- room darkness: everything above this is unlit plastic, everything below emits light -->
	<rect class="lights-off" x="10" y="10" width="380" height="436" rx="78" />

	<!-- keyboard focus ring for the reset button; drawn after the darkness so the dark room doesn't dim it -->
	<g class="focus-ring" transform="translate(334 398)">
		<circle class="ring-edge" r="21.5" />
		<circle class="ring" r="19.5" />
	</g>

	<!-- marks -->
	{#each cells as c, i (i)}
		{@const player = $board[i]}
		{#if player}
			{@const s = status(i)}
			<g transform="translate({c.x} {c.y})">
				{#if s !== 'dying'}
					<circle class="spill {s}" r="58" fill="url(#spill-{player})" />
				{/if}
				<g
					class="led {s}"
					stroke={s === 'dying' ? COLORS[player].dim : COLORS[player].lit}
					fill="none"
					stroke-width="9"
				>
					{#if player === 'x'}
						<g stroke-linecap="butt">
							<path d="M-30 -30 L30 30" />
							<path d="M30 -30 L-30 30" />
						</g>
					{:else}
						<!-- ring split into four arcs, gaps on the diagonals -->
						<path d="M25.56 -19.26 A32 32 0 0 1 25.56 19.26" />
						<path d="M19.26 25.56 A32 32 0 0 1 -19.26 25.56" />
						<path d="M-25.56 19.26 A32 32 0 0 1 -25.56 -19.26" />
						<path d="M-19.26 -25.56 A32 32 0 0 1 19.26 -25.56" />
					{/if}
				</g>
			</g>
		{/if}
	{/each}

	<!-- turn indicator LED -->
	<circle
		class="turn-led"
		cx="66"
		cy="398"
		r="6"
		fill={$gameState.turn === 'x' ? '#ff5a2c' : '#2aa3ff'}
		opacity={$outcome.kind === 'won' ? 0.25 : 1}
	/>

	<!-- touch targets -->
	{#each cells as c, i (i)}
		<rect
			class="cell"
			x={c.x - 50}
			y={c.y - 50}
			width="100"
			height="100"
			fill="transparent"
			role="button"
			tabindex="0"
			aria-label="Cell {i + 1}: {$board[i] ?? 'empty'}"
			onclick={() => {
				handleClick(i);
			}}
			onkeydown={onActivate(() => {
				handleClick(i);
			})}
		/>
	{/each}
</svg>

<style>
	.device {
		display: block;
		width: 100%;
		height: 100%;
		overflow: visible;
		touch-action: manipulation;
		user-select: none;
		-webkit-user-select: none;
		-webkit-tap-highlight-color: transparent;
	}
	.cell,
	.btn {
		cursor: pointer;
		outline: none;
	}
	/* A ring around the reset button for keyboard focus: white inside a dark edge, so it shows on the
	   yellow case and in the dark room. */
	.ring,
	.ring-edge {
		fill: none;
		opacity: 0;
		pointer-events: none;
	}
	.ring {
		stroke: #fff;
		stroke-width: 3;
	}
	.ring-edge {
		stroke: #111;
		stroke-width: 1.5;
	}
	.btn:focus-visible ~ .focus-ring .ring,
	.btn:focus-visible ~ .focus-ring .ring-edge {
		opacity: 1;
	}
	.cell:focus-visible {
		stroke: #ffffff55;
		stroke-width: 3;
	}
	.lights-off {
		fill: #020306;
		opacity: 0;
		pointer-events: none;
		transition: opacity var(--lights-speed, 160ms) ease-out;
	}
	:global(.dark) .lights-off {
		opacity: 0.84;
	}
	.shell {
		transition: opacity 160ms;
	}
	:global(.dark) .shell {
		filter: none;
	}
	.turn-led {
		filter: url(#glow);
	}
	.btn:active {
		transform: translate(334px, 399px) scale(0.92);
	}
	.led {
		pointer-events: none;
		animation: pop 140ms ease-out;
		transform-box: fill-box;
		transform-origin: center;
		transition: stroke 250ms;
	}
	.led:not(.dying) {
		filter: url(#glow);
	}
	:global(.dark) .led:not(.dying) {
		filter: url(#bloom);
	}
	.led.dying {
		animation: none;
	}
	.spill {
		pointer-events: none;
		opacity: 0;
		transition: opacity 160ms;
	}
	:global(.dark) .spill {
		opacity: 1;
	}
	:global(.dark) .spill.lose {
		opacity: 0.18;
	}
	:global(.dark) .spill.win {
		animation: blink 0.55s steps(1, end) infinite;
	}
	.led.lose {
		opacity: 0.18;
		transition: opacity 400ms;
	}
	.led.win {
		animation: blink 0.55s steps(1, end) infinite;
	}
	@keyframes pop {
		from {
			opacity: 0;
			transform: scale(0.85);
		}
	}
	@keyframes blink {
		50% {
			opacity: 0.15;
		}
	}
</style>
