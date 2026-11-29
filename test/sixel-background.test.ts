import { expect, test } from "bun:test"
import { MarkdownRenderable, NativeImage, ScrollBoxRenderable, SyntaxStyle } from "@opentui/core"
import { createTestRenderer, setRendererCapabilities } from "@opentui/core/testing"
import { GraphicalLatexRenderable } from "../src/opentui-math.js"

for (const kind of ["content", "viewport", "wrapper", "markdown-style"] as const) {
  test(`resolves the painted background rather than ${kind} metadata`, async () => {
    const setup = await createTestRenderer({ width: 40, height: 10, backgroundColor: "#242424" })
    try {
      setRendererCapabilities(setup.renderer, { sixel: true, kitty_graphics: false })
      Object.defineProperty(setup.renderer, "resolution", { configurable: true, value: { width: 400, height: 200 } })
      const formula = new GraphicalLatexRenderable(setup.renderer, {
        content: "x", graphicsBackgroundColor: "#242424",
      })
      const parent = kind === "markdown-style"
        ? new MarkdownRenderable(setup.renderer, { bg: "#333333", syntaxStyle: SyntaxStyle.fromStyles({}, setup.renderer.nativeScene) })
        : new ScrollBoxRenderable(setup.renderer, {
          width: 40, height: 10, [`${kind}Options`]: { backgroundColor: "#333333" },
        })
      parent.add(formula)
      setup.renderer.root.add(parent)
      expect(await formula.whenGraphicsReady()).toBe(true)
      await setup.renderOnce()
      let image: NativeImage | undefined
      ;(formula as unknown as { renderGraphics(buffer: unknown): void }).renderGraphics({
        drawImage(value: NativeImage) { image = value; return true },
      })
      const shade = kind === "markdown-style" ? 36 : 51
      expect(Array.from(image!.raw().data.slice(-4))).toEqual([shade, shade, shade, 255])
    } finally { setup.renderer.destroy() }
  })
}

test("refreshes a cached SIXEL matte from a reactive theme fallback", async () => {
  const setup = await createTestRenderer({ width: 40, height: 10 })
  try {
    setRendererCapabilities(setup.renderer, { sixel: true, kitty_graphics: false })
    Object.defineProperty(setup.renderer, "resolution", { configurable: true, value: { width: 400, height: 200 } })
    let color = "#333333"
    const formula = new GraphicalLatexRenderable(setup.renderer, { content: "x", graphicsBackgroundColor: () => color })
    setup.renderer.root.add(formula)
    expect(await formula.whenGraphicsReady()).toBe(true)
    await setup.renderOnce()
    color = "#e6e6e6"
    await setup.renderOnce()
    await setup.renderOnce()
    let image: NativeImage | undefined
    ;(formula as unknown as { renderGraphics(buffer: unknown): void }).renderGraphics({
      drawImage(value: NativeImage) { image = value; return true },
    })
    expect(Array.from(image!.raw().data.slice(-4))).toEqual([230, 230, 230, 255])
  } finally { setup.renderer.destroy() }
})
