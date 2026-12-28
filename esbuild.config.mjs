import esbuild from "esbuild";

const watch = process.argv.includes("--watch");
const context = await esbuild.context({
	entryPoints: ["src/main.ts"],
	outfile: "main.js",
	bundle: true,
	format: "cjs",
	target: "es2022",
	external: ["obsidian"],
	minify: !watch,
	sourcemap: watch ? "inline" : false,
	logLevel: "info",
});

if (watch) await context.watch();
else {
	await context.rebuild();
	await context.dispose();
}
