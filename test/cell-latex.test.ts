import { expect, test } from "bun:test"
import { createTestRenderer } from "@opentui/core/testing"
import { GraphicalLatexRenderable } from "../src/opentui-math.js"

const probes = [
  String.raw`\begin{aligned} &= a \\ &= b \end{aligned}`,
  String.raw`\begin{align*} x &= 1 \\[4pt] &= 2 \end{align*}`,
  String.raw`\begin{aligned} x &&= 1 \\ y &&= 2 \end{aligned}`,
  String.raw`\begin{aligned} \text{a\&b} &= 1 \\ &= 2 \end{aligned}`,
  String.raw`\begin{aligned} x &= \begin{aligned} &= a \end{aligned} \\ &= b \end{aligned}`,
]

for (const source of probes) test(`renders empty alignment cells: ${source}`, async () => {
  const setup = await createTestRenderer({ width: 60, height: 12 })
  try {
    const formula = new GraphicalLatexRenderable(setup.renderer, { content: source, graphicsMode: "cells" })
    setup.renderer.root.add(formula)
    await setup.renderOnce()
    expect(formula.latexError).toBeUndefined()
    expect(formula.content).toBe(source)
    expect(setup.captureCharFrame()).not.toContain("\\begin")
    formula.content = String.raw`\begin{aligned} &= 3 \end{aligned}`
    expect(formula.content).toBe(String.raw`\begin{aligned} &= 3 \end{aligned}`)
    expect(formula.latexError).toBeUndefined()
  } finally { setup.renderer.destroy() }
})

test("renders the proof end symbol in cells mode", async () => {
  const setup = await createTestRenderer({ width: 40, height: 10 })
  try {
    const formula = new GraphicalLatexRenderable(setup.renderer, {
      content: String.raw`x = 1 \qquad\blacksquare`, graphicsMode: "cells",
    })
    setup.renderer.root.add(formula)
    await setup.renderOnce()
    expect(setup.captureCharFrame()).toContain("■")
    expect(setup.captureCharFrame()).not.toContain("blacksquare")
  } finally { setup.renderer.destroy() }
})

for (const literal of [String.raw`\text{\begin{matrix}}`, String.raw`\text{\end{aligned}}`, String.raw`\operatorname{a&b}`]) {
  test(`keeps literal text outside alignment scanning: ${literal}`, async () => {
    const setup = await createTestRenderer({ width: 80, height: 12 })
    try {
      const source = String.raw`\begin{aligned}` + literal + String.raw` &= a \\ &= b\end{aligned}`
      const formula = new GraphicalLatexRenderable(setup.renderer, { content: source, graphicsMode: "cells" })
      setup.renderer.root.add(formula)
      await setup.renderOnce()
      expect(formula.latexError).toBeUndefined()
      expect(formula.content).toBe(source)
    } finally { setup.renderer.destroy() }
  })
}

test("supports macro-generated empty alignment cells", async () => {
  const setup = await createTestRenderer({ width: 60, height: 12 })
  try {
    const source = String.raw`\begin{aligned} x &= a \\ \next \end{aligned}`
    const formula = new GraphicalLatexRenderable(setup.renderer, {
      content: source, graphicsMode: "cells", macros: { next: "&=b" },
    })
    setup.renderer.root.add(formula)
    await setup.renderOnce()
    expect(formula.latexError).toBeUndefined()
    expect(formula.content).toBe(source)
    expect(setup.captureCharFrame()).toContain("= b")
  } finally { setup.renderer.destroy() }
})

test("does not expose the alignment workaround in malformed-source fallback", async () => {
  const setup = await createTestRenderer({ width: 80, height: 12 })
  try {
    const source = String.raw`\begin{aligned} &= \frac \end{aligned}`
    const formula = new GraphicalLatexRenderable(setup.renderer, { content: source, graphicsMode: "cells", fallback: "source" })
    setup.renderer.root.add(formula)
    await setup.renderOnce()
    expect(formula.latexError).toBeDefined()
    expect(formula.content).toBe(source)
    expect(setup.captureCharFrame()).not.toContain("{}&")
  } finally { setup.renderer.destroy() }
})
