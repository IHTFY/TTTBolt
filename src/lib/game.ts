// Infinite tic-tac-toe: each side keeps only its last three marks, so a fourth move takes away that
// side's oldest one. The game is saved on every move and shared with other open tabs.
import { derived, get, writable } from 'svelte/store';
import { readStorage, writeStorage } from '$lib/storage';

export type Player = 'x' | 'o';

// A side's marks, oldest first. Moves are appended and the oldest dropped, so empty slots come first.
type Slots = (number | null)[];
type Position = { x: Slots; o: Slots; turn: Player };
// The saved shape. `winner` is always worked out from the position, never trusted from storage.
type GameState = Position & { winner: Player | null };

export type Outcome =
	| { kind: 'playing'; dying: number | null }
	| { kind: 'won'; winner: Player; line: readonly number[] };

const KEY = 'gameState';
const LINES = [
	[0, 1, 2],
	[3, 4, 5],
	[6, 7, 8],
	[0, 3, 6],
	[1, 4, 7],
	[2, 5, 8],
	[0, 4, 8],
	[2, 4, 6]
] as const;

const other = (player: Player): Player => (player === 'x' ? 'o' : 'x');
const lineIn = (slots: Slots) => LINES.find((line) => line.every((cell) => slots.includes(cell)));
const marksIn = (slots: Slots) => slots.filter((cell) => cell !== null);

function outcomeOf(position: Position): Outcome {
	// Only the side that just moved can have made a line.
	const mover = other(position.turn);
	const line = lineIn(position[mover]);
	if (line) return { kind: 'won', winner: mover, line };
	// The mark the side to move loses with its next move, once it has three.
	return { kind: 'playing', dying: position[position.turn][0] ?? null };
}

function withWinner(position: Position): GameState {
	const outcome = outcomeOf(position);
	return { ...position, winner: outcome.kind === 'won' ? outcome.winner : null };
}

const startState = (): GameState => ({
	x: [null, null, null],
	o: [null, null, null],
	turn: 'x',
	winner: null
});

const isPlayer = (value: unknown): value is Player => value === 'x' || value === 'o';
const isCell = (value: unknown): value is number =>
	typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 8;

function parseSlots(value: unknown): Slots | null {
	if (!Array.isArray(value) || value.length !== 3) return null;
	const marks = value.filter(isCell);
	const slots: Slots = [...Array.from({ length: 3 - marks.length }, () => null), ...marks];
	// Anything that isn't a cell, or an empty slot after a mark, makes the rebuilt slots differ.
	return slots.every((slot, i) => slot === value[i]) ? slots : null;
}

// X moves first and the sides take turns; once both have three marks either may be next.
function turnFits(xCount: number, oCount: number, turn: Player) {
	if (xCount === 3 && oCount === 3) return true;
	if (xCount === oCount) return turn === 'x';
	return xCount === oCount + 1 && turn === 'o';
}

// JSON.parse only ever gives plain values, so reading a missing field just gives undefined.
const field = (value: object, key: string): unknown => Reflect.get(value, key);
const isWinner = (value: unknown) => value === null || isPlayer(value);

function parsePosition(value: unknown): Position | null {
	if (!(value instanceof Object)) return null;
	const turn = field(value, 'turn');
	if (!isPlayer(turn) || !isWinner(field(value, 'winner'))) return null;
	const x = parseSlots(field(value, 'x'));
	const o = parseSlots(field(value, 'o'));
	return x && o ? { x, o, turn } : null;
}

// Accepts only positions a game can reach: X moves first, no cell is used twice, and play stops at
// the first three in a row.
function reachable(position: Position) {
	const xMarks = marksIn(position.x);
	const oMarks = marksIn(position.o);
	const cells = new Set([...xMarks, ...oMarks]);
	return (
		cells.size === xMarks.length + oMarks.length &&
		turnFits(xMarks.length, oMarks.length, position.turn) &&
		!lineIn(position[position.turn])
	);
}

function loadSaved(): GameState | null {
	const json = readStorage(KEY);
	if (json === null) return null;
	try {
		const position = parsePosition(JSON.parse(json));
		return position && reachable(position) ? withWinner(position) : null;
	} catch {
		return null;
	}
}

// Prerendering has no storage to read.
const inBrowser = typeof window !== 'undefined';
const state = writable((inBrowser ? loadSaved() : null) ?? startState());

/** The game in play, as saved. Change it only with `handleClick` and `handleReset`. */
export const gameState = { subscribe: state.subscribe };

export const outcome = derived(state, outcomeOf);

/** Who holds each of the nine cells. */
export const board = derived(state, ({ x, o }) =>
	Array.from({ length: 9 }, (_, cell): Player | null => {
		if (x.includes(cell)) return 'x';
		return o.includes(cell) ? 'o' : null;
	})
);

/** Whether no cell is taken: a new game. */
export const boardEmpty = derived(board, ($board) => $board.every((cell) => cell === null));

function commit(next: GameState) {
	state.set(next);
	writeStorage(KEY, JSON.stringify(next));
}

export function handleReset() {
	commit(startState());
}

export function handleClick(cell: number) {
	const current = get(state);
	if (current.winner || get(board)[cell] !== null) return;
	const next: Position = { x: current.x, o: current.o, turn: other(current.turn) };
	next[current.turn] = [...current[current.turn], cell].slice(-3);
	commit(withWinner(next));
}

// Another tab saved a move: take it, so this tab never plays on, or overwrites the save with, a game
// that is out of date. Events can arrive after a newer save, so read what storage holds now instead
// of the value the event carries. A cleared or damaged save leaves the game on screen.
if (inBrowser) {
	addEventListener('storage', (event) => {
		if (event.key !== KEY) return;
		const saved = loadSaved();
		if (saved) state.set(saved);
	});
}
