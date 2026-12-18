# opencode-latex

Render readable LaTeX in OpenCode v2 terminal conversations.

`opencode-latex` has two coordinated parts:

- The server plugin teaches agents to use compact Unicode for simple inline math and fenced `latex` blocks for longer expressions.
- The TUI plugin renders those blocks with [`opentui-math`](https://opentui-math.dev/) through OpenTUI's image pipeline.

Graphical output uses Kitty graphics in terminals such as Ghostty and Kitty, or SIXEL in compatible xterm.js terminals such as `obsidian-opencode`. Other terminals and multiplexers receive a selectable Unicode-cell fallback.

## OpenCode's built-in renderer

OpenCode 2.4.2 includes a built-in [`opencode.latex` plugin](https://github.com/anomalyco/opencode/blob/v2.4.2/packages/latex/src/plugin.ts). It renders `latex` and `math` fences with Unicode terminal cells. Use it when Unicode output and basic formula layout meet your needs. No extra package is required.

Use this package for MathJax image rendering, including nested expressions and derivations that need graphical layout. It uses Kitty graphics or SIXEL, with a Unicode-cell fallback. In OpenCode 2.4.2, external renderer registrations take precedence over built-in registrations. This package owns `latex`; the built-in renderer continues to handle `math`.

## Demo

![Navier–Stokes equations rendered inline in an OpenCode conversation](docs/images/navier-stokes-demo.png)

*Rendered equations stay aligned with the surrounding conversation.*

![A Hermitian matrix rendered in an OpenCode derivation](docs/images/matrix-demo.png)

*Larger matrices and derivations remain crisp and readable.*

> [!NOTE]
> Kitty preserves PNG transparency. SIXEL images are composited over the enclosing block background, including their cell padding. Cached SIXEL images update when that background changes.

## Requirements

- OpenCode 2.4.0+ with OpenTUI Core >=0.9.4 <0.10.0
- A terminal with Kitty graphics or SIXEL for graphical output
- No external TeX installation; MathJax performs the rendering

## Install

Install version 0.3.2 through OpenCode:

```sh
opencode plugin add opencode-latex@0.3.2
```

Alternatively, replace the existing LaTeX entry in `opencode.jsonc`:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["opencode-latex@0.3.2"]
}
```

Preserve your other plugins and remove duplicate LaTeX entries.

The [GitHub release](https://github.com/kriss-spy/opencode-latex/releases/tag/v0.3.2) also includes a package tarball. For a local install, extract it, run `npm install --omit=dev --omit=peer` in its `package` directory, and configure that directory's absolute path. Use forward slashes in Windows JSON paths.

Passing `--omit=dev --omit=peer` installs only runtime dependencies (`opentui-math`) and avoids npm pulling large transitive peer trees or emitting `EBADENGINE` warnings for `@opentui/core` (which declares Node.js >=26.4.0). OpenCode supplies `@opencode/plugin` and `@opentui/core` from its bundled runtime.

The package's `./tui` companion loads automatically. Restart OpenCode after installing or updating the package.

Version 0.3.2 requires OpenCode 2.4.0+ and Core 0.9.4+. Core 0.7.x and 0.8.x are not supported.

Exact pins such as `opencode-latex@0.2.0` are not auto-updated by OpenCode 2.4.0's version-range plugin updater. Upgrade the pinned entry manually to `opencode-latex@0.3.2`. Remove duplicate entries before restarting OpenCode.

The server ID is `io.github.kriss-spy.opencode-latex`. The TUI ID is `io.github.kriss-spy.opencode-latex.tui`. Package configuration paths stay the same. If you use ID-based enable/disable selectors, update the old `opencode.latex.tui` selector to the new TUI ID. `opencode.latex` now refers only to OpenCode's built-in renderer.

OpenCode stores preferences under the TUI plugin ID. The old render-mode preference does not migrate automatically. Select your preferred mode again after upgrading; until then, the configured `graphicsMode` applies.

For local development, configure the repository path instead:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["/absolute/path/to/opencode-latex"]
}
```

## Use

Ask OpenCode a math-heavy question normally. The plugin's server instruction tells the agent when to use Unicode inline math and when to emit a rendered block.

To test the renderer directly, send a fenced block:

````markdown
```latex
\frac{-b \pm \sqrt{b^2 - 4ac}}{2a}
```
````

Long derivations should use compact rows:

````markdown
```latex
\begin{aligned}
I^2 &= \int_0^{2\pi}\int_0^\infty e^{-r^2}r\,dr\,d\theta \\
    &= 2\pi\left[-\frac12 e^{-r^2}\right]_0^\infty \\
    &= \pi
\end{aligned}
```
````

Use the `latex` fence exactly. This plugin takes precedence for that language and leaves `math` and other languages unchanged.

### Copy LaTeX source

Click any rendered formula to copy its raw LaTeX source to the clipboard, or drag-select across a formula (alone or alongside surrounding prose) to include its raw LaTeX in the selection. Both work in graphical and Unicode-cell modes.

### Choose a default render mode

Open the command palette with `Ctrl+P` and select **LaTeX: Set default render mode**, or run:

```text
/latex-render-mode
```

Choose automatic graphics detection, forced Kitty graphics, forced SIXEL graphics, or portable Unicode cells. The selection is saved across TUI restarts and applies whenever formulas are rendered. Choose **Use configured default** to return to the `graphicsMode` value from plugin configuration.

## Options

Options are optional. Configure them in OpenCode's **TUI config (`cli.json`)**, such as `~/.config/opencode/cli.json` (not `opencode.jsonc`). OpenCode's TUI auto-loads the `./tui` companion from `opencode.jsonc` without forwarding `options`, so options placed only in `opencode.jsonc` are ignored by the renderer:

```jsonc
// ~/.config/opencode/cli.json
{
  "plugins": [
    {
      "package": "opencode-latex@0.3.2",
      "options": {
        "color": "#d4d4d4",
        "graphicsMode": "auto",
        "background": "theme",
        "fontSize": 20,
        "pixelRatio": 2
      }
    }
  ]
}
```

Keep `"opencode-latex@0.3.2"` (or your local path) in `opencode.jsonc` as well so the server instruction plugin stays active.

- `color` sets the equation foreground. Its default follows OpenCode's light or dark theme.
- `graphicsMode` selects `"auto"`, forced `"kitty"`, forced `"sixel"`, or portable `"cells"` rendering. The default is `"auto"`; a saved command-palette selection overrides it until **Use configured default** is selected.
- `background` selects `"theme"` (default) or `"transparent"`. `"transparent"` keeps the formula PNG's alpha in Kitty graphics instead of compositing it over the enclosing UI background, so a terminal's `background-opacity` and `background-blur` show through. It is intended for surrounding UI that is itself transparent (for example OpenCode's `system` theme); with an opaque surrounding background, Ghostty can show its terminal default background through the transparent image cells. SIXEL has no alpha support and still composites over the enclosing background. Unicode cells are unaffected.
- `fontSize` sets the graphical MathJax font size. The default is `20`.
- `pixelRatio` increases raster sharpness without changing the intended cell footprint. The default is `2` (typical values are `1`–`4`; very high values can hit raster size limits or slow rendering).

## Troubleshooting

### Renderer already registered

`Markdown code-block renderer already registered: latex` can indicate duplicate registration or a conflict with a host's built-in renderer. Renaming a plugin alone cannot fix a host that rejects all duplicate language registrations.

Use 0.3.2 with OpenCode 2.4.0+. The 2.4.2 registry keeps each plugin's contributions separate and [selects the last registered handler](https://github.com/anomalyco/opencode/blob/v2.4.2/packages/tui/src/plugin/markdown.ts). Remove older local copies and duplicate config entries. Check both `~/.config/opencode/plugins/` and project `.opencode/plugins/` directories. Do not disable the built-in renderer on a supported host.

### OpenTUI environment-variable conflict

If loading fails with `OPENTUI_FORCE_UNICODE` already registered with different configuration, update to 0.3.2 on OpenCode 2.4.0+ and restart OpenCode. This release uses Core 0.9.x and the host's shared runtime instead of the old Core dependency cap. Existing Git forks and cached 0.1.x installations must also be updated; changing their version label does not replace old dependencies.

### Raw red LaTeX

On OpenCode 2.4.x, versions 0.2.0 and 0.2.1 can silently show raw source because they target an older OpenTUI API. Version 0.3.0 includes the renderer API migration. The beta.2 candidate resolved this failure on the reporter's Windows 11 / OpenCode 2.4.2 setup.

The fallback source renderer also appears when a formula is invalid or graphical rendering fails. Each TeX command should use one backslash; only aligned or matrix row breaks use two.

### Dark rectangles behind formulas or sessions stuck loading

Version 0.3.1 composites both Kitty and SIXEL formulas over their enclosing UI background and follows theme color changes. It also removes an image helper that could cause native node collisions and stop session rendering. MathJax initialization runs in a worker so it cannot block plugin imports.

### Known unresolved issues in obsidian-opencode

Version 0.3.2 does not fix either of these reported problems:

- Formula images can look blurry, especially on high-density displays. Source inspection points to the embedded xterm image addon's CSS-pixel canvas and the SIXEL sizing path. A runtime pixel-density check and a host-side fix remain outstanding.
- Light lines can appear along formula image edges in dark mode. Unfilled SIXEL padding or image scaling may expose a different terminal background. The exact encoder/decoder cause has not been verified.

Both problems were reported in Obsidian and were absent from the corresponding Ghostty screenshots. This comparison does not establish that Obsidian alone causes them. Use Unicode cells through `/latex-render-mode` to avoid the graphical image path.

### Graphical output is unavailable

Leave `graphicsMode` on `"auto"`. OpenTUI will use Kitty, then SIXEL when current pixel geometry is available, then Unicode cells. tmux and terminals without a supported graphics protocol normally use the cell fallback.

## Develop

```sh
bun install
bun run check
npm pack --dry-run
```

The narrow `opentui-math` transport adapter is in `src/opentui-math.ts`. It keeps upstream MathJax rasterization and Unicode fallback while routing graphical placement, cleanup, terminal zoom, and SIXEL encoding through the host OpenTUI runtime. Core 0.9.x records native paint commands, so the plugin no longer reads raw frame-buffer backgrounds or calls native image-library internals.

## Compatibility and verification

Version 0.3.2 supports OpenCode 2.4.0+ with Core >=0.9.4 <0.10.0. Typecheck and 54 tests pass on Windows 11 with Bun 1.4.4 / Core 0.9.9 / SDK 2.4.2 (clipboard and selection exports verified against Core 0.9.4). Previous 0.3.1 checks also covered Core 0.9.4 / SDK 2.4.0, Core 0.9.12 / SDK 2.4.3, and Bun 1.3.14.

Older OpenCode 2.2/2.3 hosts use incompatible Markdown hooks and native image APIs. Supporting them would require a separate adapter and test matrix. Widening the peer range alone cannot make this build compatible. The historical 0.2.1 source targets OpenCode 2.2.2 / Core 0.7; it does not establish support for Core 0.8.

On Windows 11, 0.3.2 was verified in Rio 0.5.32 (SIXEL rendering and scrolling, drag selection, and click-to-copy) and Windows Terminal (SIXEL). Rio 0.5.32 on Windows bundles ConPTY 1.25 which truncates streaming Kitty uploads (`raphamorim/rio#2074`); select **SIXEL graphics** via `/latex-render-mode` or `graphicsMode: "sixel"` in `cli.json` as a workaround. WezTerm's native Windows ConPTY does not pass SIXEL/Kitty through (use Unicode cells or WSL/`wezterm ssh`). Obsidian blur and light image-edge artifacts remain unresolved. See [0.3.1 verification](https://github.com/kriss-spy/opencode-latex/blob/v0.3.1/docs/verification/ghostty-light-session.md) and [0.3.0 verification](https://github.com/kriss-spy/opencode-latex/blob/v0.3.0/docs/verification/0.3.0.md).

## License

MIT
