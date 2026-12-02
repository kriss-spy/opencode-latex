import { Worker } from "node:worker_threads"
import type { PngMathOptions, RenderedMathImage } from "opentui-math/graphics"

const RASTER_TIMEOUT_MS = 15_000
let worker: Worker | undefined
let failure: Error | undefined
let nextId = 0
const pending = new Map<number, {
  resolve: (image: RenderedMathImage) => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout>
}>()

function failWorker(error: Error): void {
  failure = error
  worker?.terminate()
  worker = undefined
  for (const request of pending.values()) {
    clearTimeout(request.timer)
    request.reject(error)
  }
  pending.clear()
}

export function renderLatexToPng(source: string, options: PngMathOptions): Promise<RenderedMathImage> {
  if (failure) return Promise.reject(failure)
  return new Promise((resolve, reject) => {
    try {
      if (!worker) {
        worker = new Worker(new URL("./graphics-worker.ts", import.meta.url))
        worker.on("message", (data: { id: number; image?: RenderedMathImage; error?: string }) => {
          const request = pending.get(data.id)
          if (!request) return
          pending.delete(data.id)
          clearTimeout(request.timer)
          if (data.image) request.resolve(data.image)
          else request.reject(new Error(data.error ?? "LaTeX worker returned no image"))
          if (pending.size === 0) worker?.unref()
        })
        worker.on("error", (error) => failWorker(error instanceof Error ? error : new Error(String(error))))
      }
      const id = ++nextId
      const timer = setTimeout(() => failWorker(new Error("LaTeX graphics initialization or rendering timed out")), RASTER_TIMEOUT_MS)
      pending.set(id, { resolve, reject, timer })
      worker.ref()
      worker.postMessage({ id, source, options })
    } catch (error) {
      const cause = error instanceof Error ? error : new Error(String(error))
      failWorker(cause)
      reject(cause)
    }
  })
}
