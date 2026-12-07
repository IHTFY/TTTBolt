import adapter from '@sveltejs/adapter-static';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';

/** @type {import('@sveltejs/kit').Config} */
const config = {
	preprocess: vitePreprocess(),

	kit: {
		adapter: adapter(),
		// Type-check the tests too (the generated tsconfig only covers src/).
		typescript: { config: (config) => void config.include.push('../test/**/*.ts') }
	}
};

export default config;
