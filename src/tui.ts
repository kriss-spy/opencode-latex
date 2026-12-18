import { Plugin } from "@opencode/plugin/tui"
import {
  createClipboard,
  createHostClipboard,
  createRendererClipboardAdapter,
  type ClipboardService,
} from "@opentui/core"
import { GraphicalLatexRenderable } from "./opentui-math.js"

const LANGUAGE = "latex"
const GRAPHICS_MODES = ["auto", "kitty", "sixel", "cells"] as const
type GraphicsMode = typeof GRAPHICS_MODES[number]
type RenderModeChoice = GraphicsMode | "configured"

interface Settings {
  graphicsMode: GraphicsMode | null
}

const RENDER_MODE_OPTIONS: ReadonlyArray<{
  title: string
  value: RenderModeChoice
  description: string
}> = [
  {
    title: "Use configured default",
    value: "configured",
    description: "Follow graphicsMode from plugin configuration",
  },
  {
    title: "Automatic",
    value: "auto",
    description: "Use Kitty or SIXEL when available, otherwise Unicode cells",
  },
  {
    title: "Kitty graphics",
    value: "kitty",
    description: "Force the Kitty graphics protocol",
  },
  {
    title: "SIXEL graphics",
    value: "sixel",
    description: "Force SIXEL graphics",
  },
  {
    title: "Unicode cells",
    value: "cells",
    description: "Use the portable terminal-cell renderer",
  },
]

function positiveNumber(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : fallback
}

function graphicsMode(value: unknown): GraphicsMode {
  return typeof value === "string" && GRAPHICS_MODES.includes(value as GraphicsMode)
    ? value as GraphicsMode
    : "auto"
}

function savedGraphicsMode(value: unknown): GraphicsMode | null {
  return typeof value === "string" && GRAPHICS_MODES.includes(value as GraphicsMode)
    ? value as GraphicsMode
    : null
}

function renderModeTitle(mode: GraphicsMode): string {
  return RENDER_MODE_OPTIONS.find((option) => option.value === mode)?.title ?? mode
}

export function normalizeLatexSource(source: string): string {
  return source.replace(/\\+/g, (run, offset: number) => {
    if (run.length >= 4 && run.length % 2 === 0) return "\\".repeat(run.length / 2)
    const next = source[offset + run.length]
    const looksLikeEscapedCommand = next !== undefined && !/\s|&|\\|\[/.test(next)
    return run.length === 2 && looksLikeEscapedCommand ? "\\" : run
  })
}

export default Plugin.define({
  id: "io.github.kriss-spy.opencode-latex.tui",
  setup(context) {
    const color = () => typeof context.options.color === "string"
      ? context.options.color
      : context.themeMode === "light" ? "#24292f" : "#d4d4d4"
    const fontSize = positiveNumber(context.options.fontSize, 20)
    const pixelRatio = positiveNumber(context.options.pixelRatio, 2)
    const transparentBackground = context.options.background === "transparent"
    const configuredMode = graphicsMode(context.options.graphicsMode)
    const [settings, updateSettings] = context.storage.store<Settings>("settings", {
      initial: { graphicsMode: null },
    })
    const effectiveMode = (): GraphicsMode =>
      savedGraphicsMode(settings.graphicsMode) ?? configuredMode
    let clipboard: ClipboardService | undefined
    let clipboardDisposed = false
    let destroyListenerBound = false

    const disposeClipboard = () => {
      clipboardDisposed = true
      const current = clipboard
      clipboard = undefined
      if (current) void current.dispose().catch(() => {})
    }

    const copyLatex = async (source: string): Promise<void> => {
      if (!source || context.renderer.isDestroyed || clipboardDisposed) return
      const terminal = createRendererClipboardAdapter(context.renderer)
      let copied = false
      try {
        if (terminal.remote) {
          copied = terminal.writeText(source, "clipboard").status === "attempted"
        } else {
          if (!clipboard) {
            if (!destroyListenerBound) {
              destroyListenerBound = true
              context.renderer.once("destroy", disposeClipboard)
            }
            clipboard = createClipboard({
              host: createHostClipboard(),
              terminal,
            })
          }
          const result = await clipboard.writeText(source, { destination: "best-available" })
          copied = result.host.status === "written" || result.terminal.status === "attempted"
        }
      } catch {
        try {
          copied = !terminal.remote && terminal.writeText(source, "clipboard").status === "attempted"
        } catch {
          copied = false
        }
      }
      if (context.renderer.isDestroyed) return
      if (copied) {
        context.ui.toast.show({
          message: "Copied LaTeX source to clipboard",
          variant: "success",
          duration: 2000,
        })
      } else {
        context.ui.toast.show({
          message: "Failed to copy LaTeX source",
          variant: "error",
        })
      }
    }

    context.keymap.layer(() => ({
      mode: "global",
      commands: [
        {
          id: "io.github.kriss-spy.opencode-latex.render-mode",
          title: "Set default render mode",
          description: "Choose how LaTeX formulas are rendered",
          group: "LaTeX",
          palette: true,
          slash: { name: "latex-render-mode" },
          run: async () => {
            const selected = await context.ui.dialog.select<RenderModeChoice>({
              title: "LaTeX render mode",
              current: savedGraphicsMode(settings.graphicsMode) ?? "configured",
              options: RENDER_MODE_OPTIONS,
            })
            if (selected === undefined) return

            const preference = selected === "configured" ? null : selected
            await updateSettings((draft) => {
              draft.graphicsMode = preference
            })
            const mode = preference ?? configuredMode
            context.ui.toast.show({
              message: `LaTeX render mode: ${renderModeTitle(mode)}`,
              variant: "success",
            })
          },
        },
      ],
    }))

    return context.markdown.registerCodeBlockRenderer(LANGUAGE, (block, render) => {
      try {
        const renderable = new GraphicalLatexRenderable(context.renderer, {
          content: normalizeLatexSource(block.text),
          displayMode: true,
          fallback: "source",
          foregroundColor: color(),
          graphicsForegroundColor: color,
          graphicsBackgroundColor: () => context.theme.background.base,
          transparentBackground,
          graphicsMode: effectiveMode(),
          fontSize,
          pixelRatio,
          onCopy: copyLatex,
        })
        return renderable
      } catch {
        return render.defaultRender()
      }
    })
  },
})
