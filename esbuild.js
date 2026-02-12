const esbuild = require("esbuild")
const fs = require("fs")
const path = require("path")

const production = process.argv.includes("--production")
const watch = process.argv.includes("--watch")

/**
 * Copy vendored assets (e.g. mermaid.min.js) into dist/ so they are included
 * in the packaged VSIX.  node_modules/** is excluded by .vscodeignore, but
 * dist/** is explicitly included.
 */
function copyVendoredAssets() {
  const src = path.resolve(__dirname, "node_modules/mermaid/dist/mermaid.min.js")
  const dest = path.resolve(__dirname, "dist/mermaid.min.js")

  if (!fs.existsSync(src)) {
    console.warn(`[copy-assets] mermaid.min.js not found at ${src} — skipping`)
    return
  }

  fs.mkdirSync(path.dirname(dest), { recursive: true })
  fs.copyFileSync(src, dest)
  console.log("[copy-assets] copied mermaid.min.js → dist/")
}

/**
 * @type {import('esbuild').Plugin}
 */
const esbuildProblemMatcherPlugin = {
  name: "esbuild-problem-matcher",

  setup(build) {
    build.onStart(() => {
      console.log("[watch] build started")
    })
    build.onEnd((result) => {
      result.errors.forEach(({ text, location }) => {
        console.error(`✘ [ERROR] ${text}`)
        if (location) {
          console.error(`    ${location.file}:${location.line}:${location.column}:`)
        }
      })
      console.log("[watch] build finished")
    })
  },
}

async function main() {
  const ctx = await esbuild.context({
    entryPoints: ["src/extension.ts"],
    bundle: true,
    format: "cjs",
    minify: production,
    sourcemap: !production,
    sourcesContent: false,
    platform: "node",
    outfile: "dist/extension.js",
    external: ["vscode"],
    logLevel: "silent",
    plugins: [esbuildProblemMatcherPlugin],
  })
  if (watch) {
    copyVendoredAssets()
    await ctx.watch()
  } else {
    await ctx.rebuild()
    copyVendoredAssets()
    await ctx.dispose()
  }
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
