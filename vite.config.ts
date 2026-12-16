import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig, type ViteUserConfig } from 'vitest/config';

const config: ViteUserConfig = {
	plugins: [sveltekit()],
	test: { include: ['test/*.test.ts'] }
};
// Component tests mount Svelte components in a DOM, which needs the browser build of Svelte.
if (process.env.VITEST) config.resolve = { conditions: ['browser'] };

export default defineConfig(config);
