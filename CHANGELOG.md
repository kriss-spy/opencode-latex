# Changelog

All notable changes to this project are documented here.

## 0.3.2 - 2026-12-07

- Adds whole-formula OpenTUI drag selection (`getSelectedText()`) so selecting across rendered formulas—alone or with surrounding Markdown prose—copies their raw LaTeX source in both graphical and Unicode-cell modes (#4, #10).
- Adds click-to-copy on rendered formulas (with drag discrimination so dragging to select does not trigger click-to-copy) using OpenTUI's host and OSC 52 clipboard adapters with toast feedback (#4).
- Adds an explicit `"sixel"` option to `graphicsMode` and `/latex-render-mode` so terminals advertising both Kitty and SIXEL (such as Rio on Windows, where bundled ConPTY 1.25 truncates streaming Kitty uploads) can force SIXEL (#10).
- Documents configuring TUI plugin `options` in `cli.json` (instead of `opencode.jsonc`, which does not forward `options` to `./tui` companions) and using `npm install --omit=dev --omit=peer` for local release tarball installs (#10).
- Passes typecheck and 54 tests on Windows 11 / Bun 1.4.4 with Core 0.9.9 / SDK 2.4.2; manually verified in Rio 0.5.32 (SIXEL rendering & scrolling, drag selection, click-to-copy) and probed on Windows Terminal and WezTerm.

## 0.3.1 - 2026-12-02

- Fixes dark Kitty formula rectangles in Ghostty by compositing formula pixels and cell padding over the enclosing UI background.
- Resolves foreground colors from the current theme and refreshes existing formulas when the theme changes.
- Removes the image-renderable helper used for protocol detection. Mixed host and package Core exports could allocate colliding native node numbers and stop session rendering.
- Initializes MathJax in a worker on the first graphical formula. Import failures no longer block plugin loading; worker errors and a 15-second timeout use the existing cell fallback.
- Passes typecheck and 44 tests with Core 0.9.4 / SDK 2.4.0, Core 0.9.9 / SDK 2.4.2, and Core 0.9.12 / SDK 2.4.3. Bun 1.3.14 also passes. Full Linux Ghostty session checks use OpenCode 2.4.1.
- Known unresolved issues: formulas can remain blurry in obsidian-opencode, and light lines can appear along their bottom/right edges in dark mode. The blur diagnosis points to CSS-pixel canvas sizing, but the exact edge-artifact cause is unverified. This release does not fix either issue and makes no Obsidian host changes.

## 0.3.0 - 2026-11-29

- Fixes SIXEL formula backgrounds and padding by compositing over enclosing block fills, including scroll container backgrounds. Refreshes cached images when the background changes (#7). Kitty keeps transparent pixels.
- Includes the OpenCode 2.4 / OpenTUI 0.9 renderer migration. The Windows reporter confirmed the beta.2 candidate resolves silent raw-source fallback (#8).
- Fixes empty alignment cells and continuation rows in Unicode cells mode. Keeps original TeX for graphics and public content, preserves literal text, and supports macro-generated alignment cells (#9).
- Renders `\blacksquare` as ■ in cells mode.
- Requires OpenCode 2.4.0+ and Core >=0.9.4 <0.10.0. Older hosts require separate compatibility code.
- Passes typecheck and 42 tests on Core 0.9.4 / SDK 2.4.0 and Core 0.9.9 / SDK 2.4.2. Final SIXEL screenshot checks pass on Linux Obsidian 1.14.5. New fixes have not been retested on Windows.

## 0.3.0-beta.2 - 2026-11-28

- Requires OpenCode 2.4.0+ and OpenTUI Core >=0.9.4 <0.10.0. Drops support for Core 0.7.x and 0.8.x.
- Migrates the Markdown renderer to `block.text` and the coexistence test to `renderBlock`. Updates the renderer API for OpenCode 2.4.x. Windows confirmation for issue #8 is pending.
- Passes Linux automated checks with plugin SDK 2.4.2 and Core 0.9.9, including graphical output, cell fallback, and render-mode preferences.
- Updates installation and troubleshooting guidance. Exact package pins require a manual upgrade.
- Known issue: SIXEL formula backgrounds can differ from surrounding blocks in Obsidian (#7).
- Distributed as a GitHub prerelease tarball; npm `latest` remains unchanged.

## 0.2.1 - 2026-11-03

- Uses `io.github.kriss-spy.opencode-latex` and `io.github.kriss-spy.opencode-latex.tui` IDs to avoid OpenCode's built-in `opencode.latex` ID.
- Targets OpenCode 2.2.2 and Core 0.7.x. Uses the host's per-plugin renderer registration so graphical `latex` and built-in `math` coexist.
- Replaces the Core `<0.6.0` cap with Core 0.7.x compatibility. Adapts `opentui-math` measurement to the public host API.
- Uses host-owned `NativeImage` resources instead of private image-library handles and raw paint-buffer access.
- Reuses padded SIXEL images across position changes. Native OpenTUI handles SIXEL transparency and encoding; this replaces JavaScript background compositing.
- Documents the built-in Unicode renderer, version requirements, troubleshooting, and the one-time render-mode preference reset.
- Includes the existing README demo images in the npm package.

## 0.2.0 - 2026-09-19

- Adds a **LaTeX: Set default render mode** command to the command palette and `/latex-render-mode` slash command.
- Persists the selected automatic, Kitty, or Unicode-cell mode across TUI restarts.
- Applies the selected default whenever LaTeX formulas are rendered.
- Allows the saved preference to be cleared so plugin configuration becomes authoritative again.

## 0.1.1 - 2026-09-19

- Removes visible right and bottom seams around SIXEL-rendered formulas in embedded xterm.js terminals such as `obsidian-opencode`.
- Pads SIXEL images to complete terminal-cell boundaries while preserving the formula's pixel scale.
- Adds regression coverage for sub-cell image dimensions and background compositing.

## 0.1.0 - 2026-09-19

Initial public release.

- Adds an OpenCode v2 server instruction for readable inline and display math.
- Registers graphical rendering for fenced `latex` blocks without replacing other Markdown renderers.
- Uses Kitty graphics or SIXEL when supported, with selectable Unicode-cell fallback.
- Preserves a consistent formula scale across single-line and multiline expressions.
- Tracks terminal zoom without permanently enlarging later formulas.
- Normalizes commonly double-escaped model output while preserving TeX row breaks.
- Composites SIXEL images against OpenTUI cell backgrounds for embedded xterm.js terminals.
