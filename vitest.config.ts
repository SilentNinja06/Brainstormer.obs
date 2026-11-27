import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";
export default defineConfig({
	test: { include: ["test/**/*.test.ts"] },
	resolve: { alias: { obsidian: fileURLToPath(new URL("./preview/obsidian-mock.ts", import.meta.url)) } },
});
