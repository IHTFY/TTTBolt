import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig, type UserConfig } from 'vite';

const config: UserConfig = { plugins: [sveltekit()] };
// Component tests mount Svelte components in a DOM, which needs the browser build of Svelte.
if (process.env.VITEST) config.resolve = { conditions: ['browser'] };

export default defineConfig(config);
