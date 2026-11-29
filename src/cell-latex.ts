import { LatexRenderable, type LatexRenderableOptions } from "opentui-math"
import type { RenderContext } from "@opentui/core"

/** Adapt empty alignment cells for opentui-math 0.1.0 without rewriting public TeX content. */
export class CellLatexRenderable extends LatexRenderable {
  private originalContent: string

  constructor(context: RenderContext, options: LatexRenderableOptions = {}) {
    super(context, {
      ...options,
      content: prepareCellSource(options.content ?? ""),
      macros: Object.fromEntries(Object.entries({ blacksquare: "■", ...options.macros })
        .map(([name, body]) => [name, prepareCellSource(body)])),
    })
    this.originalContent = options.content ?? ""
    if (this.latexError && super.content !== this.originalContent) super.content = this.originalContent
  }

  public override get content(): string {
    return this.originalContent ?? super.content
  }

  public override set content(value: string) {
    super.content = prepareCellSource(value)
    if (this.latexError && super.content !== value) super.content = value
    this.originalContent = value
  }
}

/** Empty groups add no width, but let the parser consume input before every alignment separator. */
export function prepareCellSource(source: string): string {
  let result = ""
  for (let offset = 0; offset < source.length;) {
    // These commands take literal text. Do not interpret their contents as TeX alignment.
    const text = /^\\(?:text|mbox|operatorname\*?)\s*\{/.exec(source.slice(offset))
    if (text) {
      let end = offset + text[0].length
      let depth = 1
      while (end < source.length && depth > 0) {
        const char = source[end++]
        if (char === "\\") end = Math.min(source.length, end + 1)
        else if (char === "{") depth++
        else if (char === "}") depth--
      }
      result += source.slice(offset, end)
      offset = end
      continue
    }
    const command = /^\\(?:[a-zA-Z@]+|[^a-zA-Z@])/.exec(source.slice(offset))
    if (command) {
      result += command[0]
      offset += command[0].length
      continue
    }
    if (source[offset] === "%") {
      const newline = source.indexOf("\n", offset)
      const end = newline === -1 ? source.length : newline
      result += source.slice(offset, end)
      offset = end
      continue
    }
    result += source[offset] === "&" ? "{}&" : source[offset]
    offset++
  }
  return result
}
