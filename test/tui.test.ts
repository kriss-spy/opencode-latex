import { afterEach, describe, expect, test } from "bun:test"
import { mkdtempSync, writeFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { BoxRenderable, NativeImage, MarkdownRenderable, RGBA, SyntaxStyle, TextRenderable, createMarkdownCodeBlockRenderer, type MarkdownCodeBlockRenderer } from "@opentui/core"
import { createTestRenderer, setRendererCapabilities } from "@opentui/core/testing"
import plugin, { normalizeLatexSource } from "../src/tui.js"
import { GraphicalLatexRenderable } from "../src/opentui-math.js"

const cleanups: Array<() => void> = []

afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup()
})

async function setupPlugin(
  options: Record<string, unknown> = {},
  capabilities?: {
    kitty_graphics?: boolean
    sixel?: boolean
    remote?: boolean
    osc52_support?: "unknown" | "supported" | "unsupported"
  },
  initialRenderMode: "auto" | "kitty" | "sixel" | "cells" | null = null,
) {
  const setup = await createTestRenderer({ width: 40, height: 10 })
  cleanups.push(() => setup.renderer.destroy())
  if (capabilities) setRendererCapabilities(setup.renderer, capabilities)

  let language: string | undefined
  let renderCodeBlock: MarkdownCodeBlockRenderer | undefined
  let command: {
    title?: string
    group?: string
    palette?: boolean
    slash?: { name: string }
    run: () => Promise<void>
  } | undefined
  let selectedMode: "configured" | "auto" | "kitty" | "sixel" | "cells" | undefined
  let selectInput: {
    current?: "configured" | "auto" | "kitty" | "sixel" | "cells"
    options: Array<{ value: "configured" | "auto" | "kitty" | "sixel" | "cells" }>
  } | undefined
  const settings = { graphicsMode: initialRenderMode }
  const toasts: Array<{ message: string; variant?: string; duration?: number }> = []
  const unregister = () => {}
  const theme = { mode: "dark" as "dark" | "light", background: "#242424" }
  const pluginCleanup = plugin.setup({
    renderer: setup.renderer,
    options,
    get themeMode() { return theme.mode },
    get theme() { return { background: { base: RGBA.fromHex(theme.background) } } },
    markdown: {
      registerCodeBlockRenderer(nextLanguage: string, renderer: MarkdownCodeBlockRenderer) {
        language = nextLanguage
        renderCodeBlock = renderer
        return unregister
      },
    },
    storage: {
      store() {
        return [settings, async (mutation: (draft: typeof settings) => void) => mutation(settings)]
      },
    },
    keymap: {
      layer(factory: () => { commands?: Array<typeof command> }) {
        command = factory().commands?.[0]
      },
    },
    ui: {
      dialog: {
        async select(input: typeof selectInput) {
          selectInput = input
          return selectedMode
        },
      },
      toast: {
        show(input: { message: string; variant?: string; duration?: number }) {
          toasts.push(input)
        },
      },
    },
  } as never)

  return {
    theme,
    command,
    language,
    pluginCleanup,
    renderCodeBlock,
    selectInput: () => selectInput,
    selectMode(mode: typeof selectedMode) {
      selectedMode = mode
    },
    settings,
    setup,
    toasts,
    unregister,
  }
}

describe("TUI renderer registration", () => {
  test("uses the current theme when a session opens and updates existing formulas", async () => {
    const registered = await setupPlugin({}, { kitty_graphics: true })
    registered.theme.mode = "light"
    registered.theme.background = "#ffffff"
    const formula = registered.renderCodeBlock!({ text: "x" } as never, { defaultRender: () => null } as never) as GraphicalLatexRenderable
    registered.setup.renderer.root.add(formula)
    expect(await formula.whenGraphicsReady()).toBe(true)
    expect(formula.graphicsForegroundColor).toBe("#24292f")
    registered.theme.mode = "dark"
    registered.theme.background = "#242424"
    await registered.setup.renderOnce()
    await formula.whenGraphicsReady()
    expect(formula.graphicsForegroundColor).toBe("#d4d4d4")
  })

  test("keeps Kitty output transparent when the background option is transparent", async () => {
    const registered = await setupPlugin({ background: "transparent" }, { kitty_graphics: true })
    Object.defineProperty(registered.setup.renderer, "resolution", {
      configurable: true, value: { width: 400, height: 200 },
    })
    const formula = registered.renderCodeBlock!(
      { text: String.raw`\frac{1}{2}` } as never,
      { defaultRender: () => null } as never,
    ) as GraphicalLatexRenderable
    registered.setup.renderer.root.add(formula)
    expect(await formula.whenGraphicsReady()).toBe(true)
    await registered.setup.renderOnce()
    let image: NativeImage | undefined
    ;(formula as unknown as { renderGraphics(buffer: unknown): void }).renderGraphics({
      drawImage(value: NativeImage) { image = value; return true },
    })
    expect(Array.from(image!.raw().data.slice(-4))).toEqual([0, 0, 0, 0])
  })

  test("isolates graphics from an incompatible host MathJax global", () => {
    const directory = mkdtempSync(join(tmpdir(), "latex-mathjax-"))
    cleanups.push(() => rmSync(directory, { recursive: true, force: true }))
    const filename = join(directory, "host.ts")
    writeFileSync(filename, `
      Object.defineProperty(globalThis, "MathJax", {
        get() { throw new Error("Host MathJax global accessed") }, configurable: true,
      });
      await import(${JSON.stringify(new URL("../src/tui.ts", import.meta.url).href)});
      const { renderLatexToPng } = await import(${JSON.stringify(new URL("../src/graphics.ts", import.meta.url).href)});
      const images = await Promise.all(Array.from({length: 7}, () => renderLatexToPng("x^2", {pixelRatio: 2})));
      if (!images.every(image => image.width > 0 && image.png.length > 0)) throw new Error("Missing image");
    `)
    const result = Bun.spawnSync([process.execPath, filename], { timeout: 5_000 })
    expect(result.stderr.toString()).toBe("")
    expect(result.exitCode).toBe(0)
  })

  test("renders aligned continuation rows in cells mode without changing the source", async () => {
    const registered = await setupPlugin({ graphicsMode: "cells" })
    const source = String.raw`\begin{aligned}
x &= a + b \\
&= c
\end{aligned}`
    let formula: GraphicalLatexRenderable | undefined
    const markdown = new MarkdownRenderable(registered.setup.renderer, {
      syntaxStyle: SyntaxStyle.fromStyles({}, registered.setup.renderer.nativeScene),
      renderBlock: createMarkdownCodeBlockRenderer({ latex: (block, render) => {
        const result = registered.renderCodeBlock!(block, render)
        formula = result as GraphicalLatexRenderable
        return result
      } }),
      content: `\`\`\`latex\n${source}\n\`\`\``,
    })
    registered.setup.renderer.root.add(markdown)
    await registered.setup.renderOnce()
    expect(formula?.content).toBe(source)
    expect(formula?.latexError).toBeUndefined()
    const frame = registered.setup.captureCharFrame()
    expect(frame).toContain("= c")
    expect(frame).not.toContain("\\begin")
  })

  test("composites SIXEL padding over the enclosing block and refreshes it after a theme change", async () => {
    const setup = await createTestRenderer({ width: 40, height: 10, backgroundColor: "#242424" })
    cleanups.push(() => setup.renderer.destroy())
    setRendererCapabilities(setup.renderer, { sixel: true, kitty_graphics: false })
    Object.defineProperty(setup.renderer, "resolution", {
      configurable: true, value: { width: 400, height: 200 },
    })
    const block = new BoxRenderable(setup.renderer, { backgroundColor: "#333333", width: 40, height: 10 })
    const formula = new GraphicalLatexRenderable(setup.renderer, { content: String.raw`\frac{1}{2}` })
    block.add(formula)
    setup.renderer.root.add(block)
    expect(await formula.whenGraphicsReady()).toBe(true)
    await setup.renderOnce()
    let image: NativeImage | undefined
    const draw = () => (formula as unknown as { renderGraphics(buffer: unknown): void }).renderGraphics({
      drawImage(value: NativeImage) { image = value; return true },
    })
    draw()
    const first = image!
    expect(Array.from(first.raw().data.slice(-4))).toEqual([51, 51, 51, 255])
    formula.y = 1
    draw()
    expect(image).toBe(first)
    block.backgroundColor = "#e6e6e6"
    await setup.renderOnce()
    await setup.renderOnce()
    draw()
    expect(Array.from(image!.raw().data.slice(-4))).toEqual([230, 230, 230, 255])
    expect(image).not.toBe(first)
    expect(() => first.raw()).toThrow()
  })

  test("coexists with built-in latex and math contributions under the host's last-wins rule", async () => {
    const registered = await setupPlugin({ graphicsMode: "cells" })
    expect(plugin.id).toBe("io.github.kriss-spy.opencode-latex.tui")
    const builtin: MarkdownCodeBlockRenderer = () => new TextRenderable(registered.setup.renderer, {
      content: "Built-in math", height: 1,
    })
    // OpenCode 2.4.2 packages/tui/src/plugin/markdown.ts folds registrations
    // in this order. Duplicate checks apply within each plugin, not globally.
    const contributions = [{ latex: builtin, math: builtin }, { latex: registered.renderCodeBlock! }]
    const markdown = new MarkdownRenderable(registered.setup.renderer, {
      syntaxStyle: SyntaxStyle.fromStyles({}, registered.setup.renderer.nativeScene),
      renderBlock: createMarkdownCodeBlockRenderer(Object.assign({}, ...contributions)),
      content: "```latex\n\\frac{1}{2}\n```\n\n```math\nx^2\n```",
    })
    registered.setup.renderer.root.add(markdown)
    await registered.setup.renderOnce()
    const frame = registered.setup.captureCharFrame()
    expect(frame).toContain("─")
    expect(frame).toContain("Built-in math")
    expect(frame).not.toContain("\\frac")
    expect(frame).not.toContain("```")
  })

  test("imports with the newer host's Unicode registry metadata", () => {
    const directory = mkdtempSync(join(tmpdir(), "latex-import-"))
    cleanups.push(() => rmSync(directory, { recursive: true, force: true }))
    const filename = join(directory, "import.ts")
    writeFileSync(filename, `
      globalThis[Symbol.for("@opentui/core/singleton")] = {
        "env-registry": { OPENTUI_FORCE_UNICODE: {
          name: "OPENTUI_FORCE_UNICODE",
          description: "Use the Unicode width method (mode 2027) when the variable is present",
          type: "string", required: false,
        } },
      };
      await import(${JSON.stringify(new URL("../src/tui.ts", import.meta.url).href)});
    `)
    const result = Bun.spawnSync([process.execPath, filename])
    expect(result.stderr.toString()).toBe("")
    expect(result.exitCode).toBe(0)
  })
  test("uses SIXEL graphics when the terminal advertises SIXEL with pixel geometry", async () => {
    const setup = await createTestRenderer({ width: 40, height: 10 })
    cleanups.push(() => setup.renderer.destroy())
    setRendererCapabilities(setup.renderer, { sixel: true, kitty_graphics: false })
    Object.defineProperty(setup.renderer, "resolution", {
      configurable: true,
      value: { width: 400, height: 200 },
    })

    const renderable = new GraphicalLatexRenderable(setup.renderer, {
      content: String.raw`\frac{1}{2}`,
    })
    setup.renderer.root.add(renderable)

    expect(await renderable.whenGraphicsReady()).toBe(true)
    expect(renderable.effectiveGraphicsProtocol).toBe("sixel")

    renderable.destroy()
  })

  test("switches from cell fallback to SIXEL when capabilities arrive after construction", async () => {
    const setup = await createTestRenderer({ width: 40, height: 10 })
    cleanups.push(() => setup.renderer.destroy())
    const renderable = new GraphicalLatexRenderable(setup.renderer, { content: "x^2" })
    setup.renderer.root.add(renderable)

    expect(await renderable.whenGraphicsReady()).toBe(false)
    setRendererCapabilities(setup.renderer, { sixel: true, kitty_graphics: false })
    Object.defineProperty(setup.renderer, "resolution", {
      configurable: true,
      value: { width: 400, height: 200 },
    })
    setup.renderer.emit("capabilities", setup.renderer.capabilities!)

    expect(await renderable.whenGraphicsReady()).toBe(true)
    expect(renderable.effectiveGraphicsProtocol).toBe("sixel")

    renderable.destroy()
  })

  test("switches to SIXEL when pixel geometry arrives after SIXEL capabilities", async () => {
    const setup = await createTestRenderer({ width: 40, height: 10 })
    cleanups.push(() => setup.renderer.destroy())
    setRendererCapabilities(setup.renderer, { sixel: true, kitty_graphics: false })
    const renderable = new GraphicalLatexRenderable(setup.renderer, { content: "x^2" })
    setup.renderer.root.add(renderable)

    expect(await renderable.whenGraphicsReady()).toBe(false)
    expect(renderable.effectiveGraphicsProtocol).toBe("blocks")
    Object.defineProperty(setup.renderer, "resolution", {
      configurable: true,
      value: { width: 400, height: 200 },
    })
    await setup.renderOnce()

    expect(await renderable.whenGraphicsReady()).toBe(true)
    expect(renderable.effectiveGraphicsProtocol).toBe("sixel")

    renderable.destroy()
  })

  test("forces SIXEL graphics when both Kitty and SIXEL are advertised", async () => {
    const registered = await setupPlugin(
      { graphicsMode: "sixel" },
      { kitty_graphics: true, sixel: true },
    )
    Object.defineProperty(registered.setup.renderer, "resolution", {
      configurable: true,
      value: { width: 400, height: 200 },
    })

    const renderable = registered.renderCodeBlock!(
      { text: String.raw`\frac{1}{2}` } as never,
      { defaultRender: () => null } as never,
    ) as GraphicalLatexRenderable
    registered.setup.renderer.root.add(renderable)

    expect(await renderable.whenGraphicsReady()).toBe(true)
    expect(renderable.effectiveGraphicsProtocol).toBe("sixel")
    await registered.setup.renderOnce()
    let drawnProtocol: string | undefined
    ;(renderable as unknown as { renderGraphics(buffer: unknown): void }).renderGraphics({
      drawImage(
        _image: NativeImage,
        _x: number,
        _y: number,
        _columns: number,
        _rows: number,
        _pixelWidth: number,
        _pixelHeight: number,
        _sourceX: number,
        _sourceY: number,
        _sourceWidth: number,
        _sourceHeight: number,
        protocol: string,
      ) {
        drawnProtocol = protocol
        return true
      },
    })
    expect(drawnProtocol).toBe("sixel")

    renderable.destroy()
  })

  test("falls back to cells in forced SIXEL mode until pixel geometry arrives", async () => {
    const setup = await createTestRenderer({ width: 40, height: 10 })
    cleanups.push(() => setup.renderer.destroy())
    setRendererCapabilities(setup.renderer, { kitty_graphics: true, sixel: true })
    const renderable = new GraphicalLatexRenderable(setup.renderer, {
      content: "x^2",
      graphicsMode: "sixel",
    })
    setup.renderer.root.add(renderable)

    expect(await renderable.whenGraphicsReady()).toBe(false)
    expect(renderable.isUsingGraphics).toBe(false)
    expect(renderable.effectiveGraphicsProtocol).toBe("blocks")

    Object.defineProperty(setup.renderer, "resolution", {
      configurable: true,
      value: { width: 400, height: 200 },
    })
    await setup.renderOnce()

    expect(await renderable.whenGraphicsReady()).toBe(true)
    expect(renderable.isUsingGraphics).toBe(true)
    expect(renderable.effectiveGraphicsProtocol).toBe("sixel")

    renderable.destroy()
  })

  test("uses OpenTUI's Kitty protocol without writing terminal placements directly", async () => {
    const setup = await createTestRenderer({ width: 40, height: 10 })
    cleanups.push(() => setup.renderer.destroy())
    setRendererCapabilities(setup.renderer, { kitty_graphics: true })
    const directWrites: string[] = []
    Object.defineProperty(setup.renderer, "writeTerminal", {
      configurable: true,
      value: (data: string) => {
        directWrites.push(data)
        return true
      },
    })

    const renderable = new GraphicalLatexRenderable(setup.renderer, { content: "x^2" })
    setup.renderer.root.add(renderable)

    expect(await renderable.whenGraphicsReady()).toBe(true)
    expect(renderable.effectiveGraphicsProtocol).toBe("kitty")
    await setup.renderOnce()
    expect(directWrites).toEqual([])

    renderable.destroy()
  })

  test("uses a host-owned native image and disposes it on destruction", async () => {
    const setup = await createTestRenderer({ width: 40, height: 10 })
    cleanups.push(() => setup.renderer.destroy())
    setRendererCapabilities(setup.renderer, { kitty_graphics: true })
    const renderable = new GraphicalLatexRenderable(setup.renderer, { content: "x^2" })
    setup.renderer.root.add(renderable)
    expect(await renderable.whenGraphicsReady()).toBe(true)
    await setup.renderOnce()
    let drawn: NativeImage | undefined
    const draw = () => (renderable as unknown as { renderGraphics(buffer: unknown): void }).renderGraphics({
      drawImage(image: NativeImage) { drawn = image; return true },
    })
    draw()
    expect(drawn).toBeInstanceOf(NativeImage)
    const first = drawn!
    expect(first.width).toBeGreaterThan(0)
    draw()
    expect(drawn).toBe(first)
    renderable.destroy()
    expect(() => first.raw()).toThrow()
  })

  test("reuses opaque padded SIXEL images across scrolling", async () => {
    const setup = await createTestRenderer({ width: 40, height: 10 })
    cleanups.push(() => setup.renderer.destroy())
    setRendererCapabilities(setup.renderer, { sixel: true, kitty_graphics: false })
    Object.defineProperty(setup.renderer, "resolution", {
      configurable: true, value: { width: 400, height: 200 },
    })
    const renderable = new GraphicalLatexRenderable(setup.renderer, { content: String.raw`\frac{1}{2}` })
    setup.renderer.root.add(renderable)
    expect(await renderable.whenGraphicsReady()).toBe(true)
    // Native recording buffers do not expose raw background planes.
    // Rendering must succeed using the public image API alone.
    await setup.renderOnce()
    const placements: Array<{ image: NativeImage; columns: number; rows: number; width: number; height: number }> = []
    const buffer = {
      get buffers(): never { throw new Error("raw paint-buffer access") },
      drawImage(image: NativeImage, _x: number, _y: number, columns: number, rows: number, width: number, height: number) {
        placements.push({ image, columns, rows, width, height })
        return true
      },
    }
    const draw = () => (renderable as unknown as { renderGraphics(buffer: unknown): void }).renderGraphics(buffer)
    draw()
    const first = placements.at(-1)!
    expect(first.width).toBe(first.columns * 10)
    expect(first.height).toBe(first.rows * 20)
    const pixels = first.image.raw()
    expect(pixels.data.at(-1)).toBe(255)
    renderable.y = 1
    await setup.renderOnce()
    draw()
    expect(placements.at(-1)!.image).toBe(first.image)
    renderable.destroy()
    expect(() => first.image.raw()).toThrow()
  })

  test("paints the enclosing background behind Kitty graphics", async () => {
    const setup = await createTestRenderer({ width: 40, height: 10 })
    cleanups.push(() => setup.renderer.destroy())
    setRendererCapabilities(setup.renderer, { kitty_graphics: true })
    const renderable = new GraphicalLatexRenderable(setup.renderer, { content: "x", graphicsBackgroundColor: "#ffffff" })
    setup.renderer.root.add(renderable)
    expect(await renderable.whenGraphicsReady()).toBe(true)
    await setup.renderOnce()
    let pixels: Uint8Array | undefined
    ;(renderable as unknown as { renderGraphics(buffer: unknown): void }).renderGraphics({
      drawImage(image: NativeImage) { pixels = image.raw().data; return true },
    })
    expect(Array.from(pixels!.slice(-4))).toEqual([255, 255, 255, 255])
    expect(pixels!.some((value, index) => index % 4 === 3 && value !== 255)).toBe(false)
    renderable.destroy()
  })

  test("uses a readable graphical font size by default", async () => {
    const standard = await setupPlugin({}, { kitty_graphics: true })
    const explicitStandard = await setupPlugin({ fontSize: 20 }, { kitty_graphics: true })
    const large = await setupPlugin({ fontSize: 32 }, { kitty_graphics: true })
    const token = { text: String.raw`\int_0^\infty e^{-x^2}\,dx` } as never
    const render = { defaultRender: () => null } as never
    const standardMath = standard.renderCodeBlock!(token, render) as GraphicalLatexRenderable
    const explicitStandardMath = explicitStandard.renderCodeBlock!(token, render) as GraphicalLatexRenderable
    const largeMath = large.renderCodeBlock!(token, render) as GraphicalLatexRenderable
    standard.setup.renderer.root.add(standardMath)
    explicitStandard.setup.renderer.root.add(explicitStandardMath)
    large.setup.renderer.root.add(largeMath)

    expect(await standardMath.whenGraphicsReady()).toBe(true)
    expect(await explicitStandardMath.whenGraphicsReady()).toBe(true)
    expect(await largeMath.whenGraphicsReady()).toBe(true)
    await standard.setup.renderOnce()
    await explicitStandard.setup.renderOnce()
    await large.setup.renderOnce()
    expect(standardMath.height).toBe(explicitStandardMath.height)
    expect(standardMath.height).toBeLessThan(largeMath.height)
  })

  test("keeps a stable cell footprint while using terminal pixel geometry", async () => {
    const setup = await createTestRenderer({ width: 40, height: 10 })
    cleanups.push(() => setup.renderer.destroy())
    setRendererCapabilities(setup.renderer, { kitty_graphics: true })
    Object.defineProperty(setup.renderer, "resolution", {
      configurable: true,
      value: { width: 400, height: 200 },
    })
    const renderable = new GraphicalLatexRenderable(setup.renderer, {
      content: String.raw`I=\int_{-\infty}^{\infty}e^{-x^2}\,dx`,
      fontSize: 20,
      pixelRatio: 1,
    })
    setup.renderer.root.add(renderable)

    expect(await renderable.whenGraphicsReady()).toBe(true)
    await setup.renderOnce()
    expect(renderable.height).toBe(4)

    renderable.destroy()
  })

  test("keeps single-line and multiline graphics at one pixel scale", async () => {
    const setup = await createTestRenderer({ width: 120, height: 40 })
    cleanups.push(() => setup.renderer.destroy())
    setRendererCapabilities(setup.renderer, { kitty_graphics: true })
    Object.defineProperty(setup.renderer, "resolution", {
      configurable: true,
      value: { width: 1200, height: 800 },
    })
    const placements: Array<{ pixelWidth: number; pixelHeight: number; sourceWidth: number; sourceHeight: number }> = []
    const buffer = { }
    Object.defineProperty(buffer, "drawImage", {
      configurable: true,
      value: (
        _image: unknown,
        _x: number,
        _y: number,
        _width: number,
        _height: number,
        pixelWidth: number,
        pixelHeight: number,
        _sourceX: number,
        _sourceY: number,
        sourceWidth: number,
        sourceHeight: number,
      ) => {
        placements.push({ pixelWidth, pixelHeight, sourceWidth, sourceHeight })
        return true
      },
    })
    const single = new GraphicalLatexRenderable(setup.renderer, {
      content: String.raw`I=\int_{-\infty}^{\infty}e^{-x^2}\,dx`,
      fontSize: 20,
      pixelRatio: 2,
    })
    const multiline = new GraphicalLatexRenderable(setup.renderer, {
      content: String.raw`\begin{aligned} I^2 &= \pi \\ I &= \sqrt{\pi} \end{aligned}`,
      fontSize: 20,
      pixelRatio: 2,
    })
    setup.renderer.root.add(single)
    setup.renderer.root.add(multiline)

    expect(await single.whenGraphicsReady()).toBe(true)
    expect(await multiline.whenGraphicsReady()).toBe(true)
    await setup.renderOnce()
    for (const renderable of [single, multiline]) {
      ;(renderable as unknown as { renderGraphics(buffer: unknown): void }).renderGraphics(buffer)
    }
    expect(placements).toHaveLength(2)
    const widthScale = placements[0]!.pixelWidth / placements[0]!.sourceWidth
    const heightScale = placements[0]!.pixelHeight / placements[0]!.sourceHeight
    for (const placement of placements) {
      expect(placement.pixelWidth / placement.sourceWidth).toBeCloseTo(widthScale, 1)
      expect(placement.pixelHeight / placement.sourceHeight).toBeCloseTo(heightScale, 1)
    }

    single.destroy()
    multiline.destroy()
  })

  test("scales graphics with terminal cell zoom", async () => {
    const setup = await createTestRenderer({ width: 120, height: 40 })
    cleanups.push(() => setup.renderer.destroy())
    setRendererCapabilities(setup.renderer, { kitty_graphics: true })
    let resolution = { width: 1200, height: 800 }
    Object.defineProperty(setup.renderer, "resolution", {
      configurable: true,
      get: () => resolution,
    })
    const placements: Array<{ pixelWidth: number; pixelHeight: number }> = []
    const buffer = {}
    Object.defineProperty(buffer, "drawImage", {
      configurable: true,
      value: (
        _image: unknown,
        _x: number,
        _y: number,
        _width: number,
        _height: number,
        pixelWidth: number,
        pixelHeight: number,
      ) => {
        placements.push({ pixelWidth, pixelHeight })
        return true
      },
    })
    const renderable = new GraphicalLatexRenderable(setup.renderer, {
      content: String.raw`I=\int_{-\infty}^{\infty}e^{-x^2}\,dx`,
      fontSize: 20,
      pixelRatio: 2,
    })
    setup.renderer.root.add(renderable)
    expect(await renderable.whenGraphicsReady()).toBe(true)
    await setup.renderOnce()
    ;(renderable as unknown as { renderGraphics(buffer: unknown): void }).renderGraphics(buffer)
    const normal = placements.at(-1)!

    resolution = { width: 2400, height: 1600 }
    setup.renderer.emit("resize", setup.renderer.terminalWidth, setup.renderer.terminalHeight)
    await setup.renderOnce()
    ;(renderable as unknown as { renderGraphics(buffer: unknown): void }).renderGraphics(buffer)
    const zoomed = placements.at(-1)!

    expect(zoomed.pixelWidth / normal.pixelWidth).toBeCloseTo(2, 1)
    expect(zoomed.pixelHeight / normal.pixelHeight).toBeCloseTo(2, 1)
    renderable.destroy()
  })

  test("removes one escape layer from globally double-escaped TeX", () => {
    const escaped = String.raw`\\begin{aligned}
I^2 &= \\left(\\int_{-\\infty}^{\\infty} e^{-x^2} dx\\right)^2 \\\\
&= 2\\pi
\\end{aligned}`
    const expected = String.raw`\begin{aligned}
I^2 &= \left(\int_{-\infty}^{\infty} e^{-x^2} dx\right)^2 \\
&= 2\pi
\end{aligned}`

    expect(normalizeLatexSource(escaped)).toBe(expected)
  })

  test("preserves correctly escaped TeX and its row breaks", () => {
    const source = String.raw`\begin{aligned} x &= 1 \\ y &= 2 \end{aligned}`
    expect(normalizeLatexSource(source)).toBe(source)
  })

  test("preserves optional spacing after an aligned row break", () => {
    const source = String.raw`\begin{aligned} x &= 1 \\[4pt] y &= 2 \end{aligned}`
    expect(normalizeLatexSource(source)).toBe(source)
  })

  test("repairs mixed double-escaped commands without changing row breaks", async () => {
    const registered = await setupPlugin({}, { sixel: true, kitty_graphics: false })
    Object.defineProperty(registered.setup.renderer, "resolution", {
      configurable: true,
      value: { width: 400, height: 200 },
    })
    const source = String.raw`\\begin{aligned}
I^2 &= \\left(\\int_{-\\infty}^{\\infty} e^{-x^2} dx\\right)^2 \\\\
&= \int_0^1 1\,dx
\\end{aligned}`
    const expected = String.raw`\begin{aligned}
I^2 &= \left(\int_{-\infty}^{\infty} e^{-x^2} dx\right)^2 \\
&= \int_0^1 1\,dx
\end{aligned}`

    const renderable = registered.renderCodeBlock!(
      { text: source } as never,
      { defaultRender: () => null } as never,
    ) as GraphicalLatexRenderable
    registered.setup.renderer.root.add(renderable)

    expect(renderable.content).toBe(expected)
    expect(renderable.latexError).toBeUndefined()
    expect(await renderable.whenGraphicsReady()).toBe(true)
    renderable.destroy()
  })

  test("registers one graphical LaTeX renderer with portable cell fallback", async () => {
    const registered = await setupPlugin({ graphicsMode: "cells", color: "#abcdef" })

    expect(registered.language).toBe("latex")
    expect(registered.pluginCleanup).toBe(registered.unregister)

    const renderable = registered.renderCodeBlock!(
      { text: String.raw`\frac{1}{2}` } as never,
      { defaultRender: () => null } as never,
    )

    expect(renderable).toBeInstanceOf(GraphicalLatexRenderable)
    expect((renderable as GraphicalLatexRenderable).content).toBe(String.raw`\frac{1}{2}`)
    expect((renderable as GraphicalLatexRenderable).graphicsForegroundColor).toBe("#abcdef")
    expect((renderable as GraphicalLatexRenderable).isUsingGraphics).toBe(false)

    registered.setup.renderer.root.add(renderable!)
    await registered.setup.renderOnce()
    expect(registered.setup.captureCharFrame()).toContain("─")
  })

  test("uses a persisted render mode in preference to plugin configuration", async () => {
    const registered = await setupPlugin(
      { graphicsMode: "kitty" },
      { kitty_graphics: true },
      "cells",
    )

    const renderable = registered.renderCodeBlock!(
      { text: "x^2" } as never,
      { defaultRender: () => null } as never,
    ) as GraphicalLatexRenderable

    expect(await renderable.whenGraphicsReady()).toBe(false)
    renderable.destroy()
  })

  test("exposes a command that changes the default render mode", async () => {
    const registered = await setupPlugin({}, { kitty_graphics: true })
    const existing = registered.renderCodeBlock!(
      { text: "x^2" } as never,
      { defaultRender: () => null } as never,
    ) as GraphicalLatexRenderable
    expect(await existing.whenGraphicsReady()).toBe(true)

    registered.selectMode("cells")
    await registered.command!.run()

    expect(registered.command?.title).toBe("Set default render mode")
    expect(registered.command?.group).toBe("LaTeX")
    expect(registered.command?.palette).toBe(true)
    expect(registered.command?.slash?.name).toBe("latex-render-mode")
    expect(registered.selectInput()?.current).toBe("configured")
    expect(registered.selectInput()?.options.map(({ value }) => value)).toEqual([
      "configured",
      "auto",
      "kitty",
      "sixel",
      "cells",
    ])
    expect(registered.settings.graphicsMode).toBe("cells")
    const next = registered.renderCodeBlock!(
      { text: "y^2" } as never,
      { defaultRender: () => null } as never,
    ) as GraphicalLatexRenderable
    expect(await existing.whenGraphicsReady()).toBe(true)
    expect(await next.whenGraphicsReady()).toBe(false)
    expect(registered.toasts.at(-1)?.message).toContain("Unicode cells")
    existing.destroy()
    next.destroy()
  })

  test("can reset the UI preference to the configured default", async () => {
    const registered = await setupPlugin(
      { graphicsMode: "kitty" },
      { kitty_graphics: true },
      "cells",
    )
    const existing = registered.renderCodeBlock!(
      { text: "x^2" } as never,
      { defaultRender: () => null } as never,
    ) as GraphicalLatexRenderable
    expect(await existing.whenGraphicsReady()).toBe(false)

    registered.selectMode("configured")
    await registered.command!.run()

    expect(registered.selectInput()?.current).toBe("cells")
    expect(registered.settings.graphicsMode).toBeNull()
    const next = registered.renderCodeBlock!(
      { text: "y^2" } as never,
      { defaultRender: () => null } as never,
    ) as GraphicalLatexRenderable
    expect(await existing.whenGraphicsReady()).toBe(false)
    expect(await next.whenGraphicsReady()).toBe(true)
    existing.destroy()
    next.destroy()
  })

  test("can persist and reset SIXEL render mode from the command palette", async () => {
    const registered = await setupPlugin(
      { graphicsMode: "auto" },
      { kitty_graphics: true, sixel: true },
    )
    Object.defineProperty(registered.setup.renderer, "resolution", {
      configurable: true,
      value: { width: 400, height: 200 },
    })

    const initial = registered.renderCodeBlock!(
      { text: "x^2" } as never,
      { defaultRender: () => null } as never,
    ) as GraphicalLatexRenderable
    expect(await initial.whenGraphicsReady()).toBe(true)
    expect(initial.effectiveGraphicsProtocol).toBe("kitty")

    registered.selectMode("sixel")
    await registered.command!.run()

    expect(registered.selectInput()?.current).toBe("configured")
    expect(registered.settings.graphicsMode).toBe("sixel")
    expect(registered.toasts.at(-1)?.message).toContain("SIXEL graphics")

    const forcedSixel = registered.renderCodeBlock!(
      { text: "y^2" } as never,
      { defaultRender: () => null } as never,
    ) as GraphicalLatexRenderable
    expect(await forcedSixel.whenGraphicsReady()).toBe(true)
    expect(forcedSixel.effectiveGraphicsProtocol).toBe("sixel")

    registered.selectMode("configured")
    await registered.command!.run()

    expect(registered.selectInput()?.current).toBe("sixel")
    expect(registered.settings.graphicsMode).toBeNull()
    expect(registered.toasts.at(-1)?.message).toContain("Automatic")

    const restored = registered.renderCodeBlock!(
      { text: "z^2" } as never,
      { defaultRender: () => null } as never,
    ) as GraphicalLatexRenderable
    expect(await restored.whenGraphicsReady()).toBe(true)
    expect(restored.effectiveGraphicsProtocol).toBe("kitty")

    initial.destroy()
    forcedSixel.destroy()
    restored.destroy()
  })

  test("does not hide renderer registration failures", async () => {
    const setup = await createTestRenderer({ width: 40, height: 10 })
    cleanups.push(() => setup.renderer.destroy())

    expect(() => plugin.setup({
      renderer: setup.renderer,
      options: {},
      themeMode: "dark",
      storage: {
        store() {
          return [{ graphicsMode: null }, async () => {}]
        },
      },
      keymap: { layer() {} },
      ui: {
        dialog: { select: async () => undefined },
        toast: { show() {} },
      },
      markdown: {
        registerCodeBlockRenderer() {
          throw new Error("unexpected failure")
        },
      },
    } as never)).toThrow("unexpected failure")
  })

  test("drag-selecting a formula in cells mode selects its raw LaTeX source", async () => {
    const registered = await setupPlugin({ graphicsMode: "cells" })
    const source = String.raw`\begin{aligned}
x &= a + b \\
&= c
\end{aligned}`
    const formula = registered.renderCodeBlock!(
      { text: source } as never,
      { defaultRender: () => null } as never,
    ) as GraphicalLatexRenderable
    registered.setup.renderer.root.add(formula)
    await registered.setup.renderOnce()

    expect(formula.isUsingGraphics).toBe(false)
    expect(formula.width).toBeGreaterThan(1)
    await registered.setup.mockMouse.drag(
      formula.x,
      formula.y,
      formula.x + formula.width - 1,
      formula.y + formula.height - 1,
    )

    expect(formula.hasSelection()).toBe(true)
    expect(formula.getSelectedText()).toBe(source)
    expect(registered.setup.renderer.getSelection()?.getSelectedText()).toBe(source)
    expect(registered.toasts).toHaveLength(0)

    registered.setup.renderer.clearSelection()
    expect(formula.hasSelection()).toBe(false)
    expect(formula.getSelectedText()).toBe("")
  })

  test("drag-selecting a formula in graphical mode selects raw LaTeX without corrupting graphics", async () => {
    const registered = await setupPlugin({}, { kitty_graphics: true, remote: true })
    const source = String.raw`\frac{1}{2}`
    const formula = registered.renderCodeBlock!(
      { text: source } as never,
      { defaultRender: () => null } as never,
    ) as GraphicalLatexRenderable
    registered.setup.renderer.root.add(formula)
    expect(await formula.whenGraphicsReady()).toBe(true)
    await registered.setup.renderOnce()

    let beforeImage: NativeImage | undefined
    ;(formula as unknown as { renderGraphics(buffer: unknown): void }).renderGraphics({
      drawImage(image: NativeImage) {
        beforeImage = image
        return true
      },
    })
    const initialImage = beforeImage!
    expect(initialImage).toBeInstanceOf(NativeImage)

    await registered.setup.mockMouse.drag(
      formula.x,
      formula.y,
      formula.x + formula.width - 1,
      formula.y + formula.height - 1,
    )

    expect(formula.isUsingGraphics).toBe(true)
    expect(formula.hasSelection()).toBe(true)
    expect(formula.getSelectedText()).toBe(source)
    expect(registered.setup.renderer.getSelection()?.getSelectedText()).toBe(source)
    expect(registered.toasts).toHaveLength(0)

    await registered.setup.renderOnce()
    let afterImage: NativeImage | undefined
    ;(formula as unknown as { renderGraphics(buffer: unknown): void }).renderGraphics({
      drawImage(image: NativeImage) {
        afterImage = image
        return true
      },
    })
    expect(afterImage).toBe(initialImage)
  })

  test("drag-selecting across surrounding Markdown prose and a formula includes raw LaTeX", async () => {
    const registered = await setupPlugin({ graphicsMode: "cells" })
    const source = String.raw`\frac{1}{2}`
    let formula: GraphicalLatexRenderable | undefined
    const markdown = new MarkdownRenderable(registered.setup.renderer, {
      syntaxStyle: SyntaxStyle.fromStyles({}, registered.setup.renderer.nativeScene),
      renderBlock: createMarkdownCodeBlockRenderer({
        latex: (block, render) => {
          const result = registered.renderCodeBlock!(block, render)
          formula = result as GraphicalLatexRenderable
          return result
        },
      }),
      content: `Before formula\n\n\`\`\`latex\n${source}\n\`\`\`\n\nAfter formula`,
    })
    registered.setup.renderer.root.add(markdown)
    await registered.setup.renderOnce()

    const blocks = markdown.blocks
    const before = blocks[0]!.renderable!
    const after = blocks[2]!.renderable!
    expect(formula).toBeInstanceOf(GraphicalLatexRenderable)

    await registered.setup.mockMouse.drag(
      before.x,
      before.y,
      after.x + after.width - 1,
      after.y + after.height - 1,
    )

    expect(formula!.hasSelection()).toBe(true)
    expect(formula!.getSelectedText()).toBe(source)
    const selected = registered.setup.renderer.getSelection()?.getSelectedText() ?? ""
    expect(selected).toContain("Before formula")
    expect(selected).toContain(source)
    expect(selected).toContain("After formula")
    expect(registered.toasts).toHaveLength(0)
  })

  test("clicking a formula in cells mode copies raw LaTeX and shows a success toast", async () => {
    const registered = await setupPlugin({ graphicsMode: "cells" })
    const copied: string[] = []
    Object.defineProperty(registered.setup.renderer, "copyToClipboardOSC52", {
      configurable: true,
      value: (text: string) => {
        copied.push(text)
        return true
      },
    })
    const source = String.raw`\int_0^\infty e^{-x^2}\,dx`
    const formula = registered.renderCodeBlock!(
      { text: source } as never,
      { defaultRender: () => null } as never,
    ) as GraphicalLatexRenderable
    registered.setup.renderer.root.add(formula)
    await registered.setup.renderOnce()

    await registered.setup.mockMouse.click(formula.x, formula.y)
    await Promise.resolve()

    expect(copied).toEqual([source])
    expect(formula.hasSelection()).toBe(false)
    expect(registered.setup.renderer.hasSelection).toBe(false)
    expect(registered.toasts.at(-1)).toMatchObject({
      message: "Copied LaTeX source to clipboard",
      variant: "success",
    })
  })

  test("clicking a formula in graphical mode copies raw LaTeX and shows a success toast", async () => {
    const registered = await setupPlugin({}, { kitty_graphics: true, remote: true })
    const copied: string[] = []
    Object.defineProperty(registered.setup.renderer, "copyToClipboardOSC52", {
      configurable: true,
      value: (text: string) => {
        copied.push(text)
        return true
      },
    })
    const source = String.raw`\sum_{n=1}^{\infty} \frac{1}{n^2} = \frac{\pi^2}{6}`
    const formula = registered.renderCodeBlock!(
      { text: source } as never,
      { defaultRender: () => null } as never,
    ) as GraphicalLatexRenderable
    registered.setup.renderer.root.add(formula)
    expect(await formula.whenGraphicsReady()).toBe(true)
    await registered.setup.renderOnce()

    await registered.setup.mockMouse.click(formula.x, formula.y)
    await Promise.resolve()

    expect(copied).toEqual([source])
    expect(formula.hasSelection()).toBe(false)
    expect(registered.toasts.at(-1)).toMatchObject({
      message: "Copied LaTeX source to clipboard",
      variant: "success",
    })
  })

  test("dragging across a formula does not trigger click-to-copy", async () => {
    const registered = await setupPlugin({ graphicsMode: "cells" })
    const copied: string[] = []
    Object.defineProperty(registered.setup.renderer, "copyToClipboardOSC52", {
      configurable: true,
      value: (text: string) => {
        copied.push(text)
        return true
      },
    })
    const source = String.raw`\frac{-b \pm \sqrt{b^2 - 4ac}}{2a}`
    const formula = registered.renderCodeBlock!(
      { text: source } as never,
      { defaultRender: () => null } as never,
    ) as GraphicalLatexRenderable
    registered.setup.renderer.root.add(formula)
    await registered.setup.renderOnce()

    await registered.setup.mockMouse.drag(
      formula.x,
      formula.y,
      formula.x + formula.width - 1,
      formula.y,
    )
    await Promise.resolve()

    expect(copied).toEqual([])
    expect(registered.toasts).toHaveLength(0)
    expect(formula.hasSelection()).toBe(true)
    expect(registered.setup.renderer.getSelection()?.getSelectedText()).toBe(source)

    registered.setup.renderer.clearSelection()
    await registered.setup.mockMouse.pressDown(formula.x, formula.y)
    await registered.setup.mockMouse.moveTo(formula.x + 2, formula.y)
    await registered.setup.mockMouse.moveTo(formula.x, formula.y)
    await registered.setup.mockMouse.release(formula.x, formula.y)
    await Promise.resolve()

    expect(copied).toEqual([])
    expect(registered.toasts).toHaveLength(0)
  })

  test("shows an error toast when copying LaTeX source fails", async () => {
    const registered = await setupPlugin({ graphicsMode: "cells" })
    Object.defineProperty(registered.setup.renderer, "copyToClipboardOSC52", {
      configurable: true,
      value: () => false,
    })
    const formula = registered.renderCodeBlock!(
      { text: "x^2" } as never,
      { defaultRender: () => null } as never,
    ) as GraphicalLatexRenderable
    registered.setup.renderer.root.add(formula)
    await registered.setup.renderOnce()

    await registered.setup.mockMouse.click(formula.x, formula.y)
    await Promise.resolve()

    expect(registered.toasts.at(-1)).toMatchObject({
      message: "Failed to copy LaTeX source",
      variant: "error",
    })
  })
})
