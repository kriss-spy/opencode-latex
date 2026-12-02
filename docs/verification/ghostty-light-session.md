# Ghostty light theme and session verification

Checked on Linux on 2026-12-02. This report covers the 0.3.1 changes.

## Reproduction

Environment: OpenCode 2.4.1, Ghostty 1.4.0-2.fc44, Bun 1.4.2, 2× display scaling. The installed npm package was opencode-latex 0.3.0. OpenCode 2.4.1 declares Core 0.9.4; npm installed a separate Core 0.9.12 beside the plugin.

A standalone OpenTUI scene displayed all seven formulas from the reported pi session. Transparent Kitty image regions exposed Ghostty's #282c34 default background despite the white surrounding box. The same scene with explicit background compositing showed white behind the formulas.

The full pi session stalled with 0.3.0 enabled. Disabling only `io.github.kriss-spy.opencode-latex.tui` through `OPENCODE_CLI_CONFIG_CONTENT` allowed the session to open with the built-in cell renderer.

Targeted diagnostics found repeated `Native scene returned a stale paint slot` errors before the formula paint hook. The helper ImageRenderable was not an instance of the host Renderable, although the formula itself was. Helper node numbers began at 1 and collided with existing host nodes. A mismatched slot referred to ImageRenderable number 30, native slot 24 / generation 1, while the JavaScript object's handle referred to slot 3150 / generation 9. The main host Renderable class was shared correctly. This is a mixed-export runtime failure, not a failure to parse the seven formulas.

A separate local-plugin load also failed with `MathJax failed to initialize`. The upstream graphics entry point initializes MathJax with top-level await. A subprocess reproduces the host-global conflict by rejecting access to the parent's MathJax global. The installed 0.3.0 import fails; the candidate imports and renders seven images in its worker without accessing that global.

## Changes and checks

- Replaced the helper ImageRenderable with the public `resolveImageRenderProtocol` function. Protocol detection no longer allocates a native node.
- Composited Kitty images and padding over the same resolved UI background already used for SIXEL.
- Read the theme color when rendering and refreshed it on subsequent frames.
- Moved MathJax graphics into a lazy worker. Worker failures use cell fallback. Initialization and rendering have a 15-second bound.

`bun run check` passes typecheck and 44 tests in all three dependency combinations:

| Plugin SDK | Core | Result |
| --- | --- | --- |
| 2.4.0 | 0.9.4 | Pass in an isolated copy |
| 2.4.2 | 0.9.9 | Pass in this repository |
| 2.4.3 | 0.9.12 | Pass in an isolated copy |

The same 44 tests also pass under Bun 1.3.14 with SDK 2.4.2 / Core 0.9.9. A package dry run includes both worker files.

The full existing pi session opened with graphical formulas and matching light backgrounds in Ghostty. Checked both a temporary candidate with a distinct diagnostic plugin ID against the existing server, and the actual source with its normal plugin ID against a private standalone server. The standalone run used an isolated configuration directory. User plugin configuration was not changed during this test.

The regression suite covers theme changes after setup and after formula creation, opaque Kitty pixels, concurrent worker rendering with an incompatible parent MathJax global, native image lifetime, and existing SIXEL/cell behavior.

The native test scripts, logs, and screenshots are under `/tmp/opencode-latex-ghostty-diagnosis` on this machine. Full-session screenshots contain private session titles and are not committed.

## Unresolved Obsidian problems and limits

Source inspection in the installed Obsidian integration found that xterm reports CSS pixel geometry. Its image addon also creates the image-layer canvas with `dimensions.css.canvas` and draws tiles using CSS cell dimensions. A display with devicePixelRatio > 1 must enlarge that bitmap. This explains a source of softness even when the original formula PNG is supersampled.

This is a source-based diagnosis. A separate runtime DPR measurement and an Obsidian addon fix were not performed. Increasing only the plugin's pixelRatio cannot enlarge the addon's final backing canvas. No Obsidian repository files were changed.

The user also reported light bottom/right image-edge lines in Obsidian dark mode, absent in Ghostty. This remains unresolved. The xterm SIXEL decoder fills unused pixels from terminal background colors, and rounding or scaling could expose them. No decoded-edge capture has established whether the encoder, decoder, or later scaling introduces the lines. This release does not fix them.

Windows/macOS and real Obsidian DPI behavior were not verified. The existing supported peer range remains unchanged. Older Core 0.7/0.8 hosts still need separate adapters.

[OpenCode CLI plugin configuration](https://opencode.ai/docs/cli/plugins) documents the disable directive used for the session comparison.
