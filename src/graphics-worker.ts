import { parentPort } from "node:worker_threads"
import { renderLatexToPng, type PngMathOptions } from "opentui-math/graphics"

// MathJax owns process-global loader state. Keep it out of OpenCode's plugin
// loader and its built-in math renderer, including initialization failures.
parentPort!.on("message", async ({ id, source, options }: { id: number; source: string; options: PngMathOptions }) => {
  try {
    const image = await renderLatexToPng(source, options)
    parentPort!.postMessage({ id, image })
  } catch (error) {
    parentPort!.postMessage({ id, error: error instanceof Error ? error.message : String(error) })
  }
})
