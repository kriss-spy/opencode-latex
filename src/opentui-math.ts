import {
  BoxRenderable,
  MouseButton,
  ScrollBoxRenderable,
  convertGlobalToLocalSelection,
  resolveImageRenderProtocol,
  NativeImage,
  RGBA,
  parseColor,
  type ColorInput,
  type ImageRenderProtocol,
  type MouseEvent,
  type OptimizedBuffer,
  type RenderContext,
  type Selection,
} from "@opentui/core"
import { MeasureMode, type MeasureFunction } from "@opentui/core/yoga"
import { type LatexRenderableOptions } from "opentui-math"
import { CellLatexRenderable as LatexRenderable } from "./cell-latex.js"
import type { RenderedMathImage } from "opentui-math/graphics"
import { renderLatexToPng } from "./graphics.js"

export type GraphicsMode = "auto" | "kitty" | "sixel" | "cells"

export interface GraphicalLatexRenderableOptions extends LatexRenderableOptions {
  graphicsMode?: GraphicsMode
  fontSize?: number
  pixelRatio?: number
  maxRasterWidth?: number
  maxRasterHeight?: number
  maxRasterPixels?: number
  graphicsForegroundColor?: string | (() => string)
  graphicsBackgroundColor?: ColorInput | (() => ColorInput)
  transparentBackground?: boolean
  selectable?: boolean
  onCopy?: (content: string) => void | Promise<void>
}

const DEFAULT_CELL_WIDTH = 8
const DEFAULT_CELL_HEIGHT = 16

interface PreparedRuntimeImage {
  readonly image: NativeImage
  readonly pixelWidth: number
  readonly pixelHeight: number
}

/**
 * A narrow fork of opentui-math's graphical renderable. MathJax still creates
 * the PNG, while OpenTUI's image buffer owns Kitty/SIXEL transport and cleanup.
 */
export class GraphicalLatexRenderable extends LatexRenderable {
  // opentui-math 0.1.0 still calls the removed Yoga node API, including during
  // super(). Adapt only this instance to the host's public measurement API.
  protected get yogaNode() {
    return {
      markDirty: () => this.invalidateIntrinsicSize(),
      setMeasureFunc: (measure: MeasureFunction) => this.setMeasureProvider(measure),
    }
  }
  private readonly graphicsContext: RenderContext
  private readonly graphicsMode: GraphicsMode
  private readonly fontSize: number
  private readonly pixelRatio: number
  private readonly graphicsParseOptions: Pick<
    GraphicalLatexRenderableOptions,
    "macros" | "maxExpand" | "maxSourceLength" | "maxExpandedLength" | "maxDepth"
  >
  private readonly rasterLimitOptions: Pick<
    GraphicalLatexRenderableOptions,
    "maxRasterWidth" | "maxRasterHeight" | "maxRasterPixels"
  >
  private graphicsColorFollowsForeground: boolean
  private readonly graphicsColorProvider: (() => string) | undefined
  private graphicsColor: string
  private image: RenderedMathImage | undefined
  private runtimeImage: NativeImage | undefined
  private mattedRuntimeImage: NativeImage | undefined
  private matteSizeKey: string | undefined
  private matteBackgroundKey: string | undefined
  private readonly graphicsBackground: ColorInput | (() => ColorInput) | undefined
  private readonly transparentBackground: boolean
  private imageColumns = 0
  private imageRows = 0
  private rasterRevision = 0
  private rasterizing = false
  private renderFailure: Error | undefined
  private pendingRaster: Promise<void> = Promise.resolve()
  private selected = false
  private pendingClick: { x: number; y: number } | undefined
  private readonly onCopyHandler: ((content: string) => void | Promise<void>) | undefined

  constructor(ctx: RenderContext, options: GraphicalLatexRenderableOptions = {}) {
    super(ctx, options)
    this.graphicsContext = ctx
    this.selectable = options.selectable ?? true
    this.onCopyHandler = options.onCopy
    this.graphicsMode = options.graphicsMode ?? "auto"
    this.graphicsBackground = options.graphicsBackgroundColor
    this.transparentBackground = options.transparentBackground === true
    this.fontSize = positiveNumber(options.fontSize, 20)
    this.pixelRatio = positiveNumber(options.pixelRatio, 2)
    this.graphicsParseOptions = {
      ...(options.macros ? { macros: options.macros } : {}),
      ...(options.maxExpand !== undefined ? { maxExpand: options.maxExpand } : {}),
      ...(options.maxSourceLength !== undefined ? { maxSourceLength: options.maxSourceLength } : {}),
      ...(options.maxExpandedLength !== undefined
        ? { maxExpandedLength: options.maxExpandedLength }
        : {}),
      ...(options.maxDepth !== undefined ? { maxDepth: options.maxDepth } : {}),
    }
    this.rasterLimitOptions = {
      ...(options.maxRasterWidth !== undefined ? { maxRasterWidth: options.maxRasterWidth } : {}),
      ...(options.maxRasterHeight !== undefined ? { maxRasterHeight: options.maxRasterHeight } : {}),
      ...(options.maxRasterPixels !== undefined ? { maxRasterPixels: options.maxRasterPixels } : {}),
    }
    this.graphicsColorFollowsForeground = options.graphicsForegroundColor === undefined
    this.graphicsColorProvider = typeof options.graphicsForegroundColor === "function" ? options.graphicsForegroundColor : undefined
    this.graphicsColor = this.graphicsColorProvider?.()
      ?? (typeof options.graphicsForegroundColor === "string" ? options.graphicsForegroundColor : colorToCss(super.foregroundColor))
    this.setupGraphicsMeasureFunction()
    this.graphicsContext.on("capabilities", this.handleCapabilities)
    this.graphicsContext.on("frame", this.handleFrame)
    this.graphicsContext.on("resize", this.handleResize)
    this.scheduleRaster()
  }

  public override get content(): string {
    return super.content
  }

  public override set content(value: string) {
    if (value === super.content) return
    super.content = value
    if (!value) {
      this.selected = false
      this.pendingClick = undefined
    }
    this.scheduleRaster()
  }

  public override get foregroundColor(): RGBA {
    return super.foregroundColor
  }

  public override set foregroundColor(value: ColorInput) {
    super.foregroundColor = value
    if (this.graphicsColorFollowsForeground) {
      this.graphicsColor = colorToCss(super.foregroundColor)
      this.scheduleRaster()
    }
  }

  public get graphicsForegroundColor(): string {
    return this.graphicsColor
  }

  public set graphicsForegroundColor(value: string | undefined) {
    const followsForeground = value === undefined
    const nextColor = value ?? colorToCss(super.foregroundColor)
    if (
      followsForeground === this.graphicsColorFollowsForeground &&
      nextColor === this.graphicsColor
    ) return

    this.graphicsColorFollowsForeground = followsForeground
    this.graphicsColor = nextColor
    this.scheduleRaster()
  }

  public override get displayMode(): boolean {
    return super.displayMode
  }

  public override set displayMode(value: boolean) {
    if (value === super.displayMode) return
    super.displayMode = value
    this.scheduleRaster()
  }

  public get isUsingGraphics(): boolean {
    return this.canUseGraphics() && Boolean(this.image) && !this.renderFailure
  }

  public get graphicsError(): Error | undefined {
    return this.renderFailure
  }

  public get effectiveGraphicsProtocol(): Exclude<ImageRenderProtocol, "auto"> {
    const resolution = this.graphicsContext.resolution
    const hasResolution = (this.graphicsContext.terminalWidth ?? 0) > 0
      && (this.graphicsContext.terminalHeight ?? 0) > 0
      && Boolean(resolution && resolution.width > 0 && resolution.height > 0)
    return resolveImageRenderProtocol(this.requestedImageProtocol(), this.graphicsContext.capabilities, hasResolution)
  }

  public async whenGraphicsReady(): Promise<boolean> {
    while (!this.isDestroyed) {
      const pending = this.pendingRaster
      await pending
      if (pending === this.pendingRaster) return this.isUsingGraphics
    }
    return false
  }

  public override shouldStartSelection(x: number, y: number): boolean {
    if (!this.selectable || this.isDestroyed || this.content.length === 0) return false
    return this.containsPoint(x, y)
  }

  public override onSelectionChanged(selection: Selection | null): boolean {
    if (!selection || !selection.isStart || selection.behavior !== "cell") {
      this.pendingClick = undefined
    }
    const nextSelected = this.selectable && this.content.length > 0 && this.selectionIntersects(selection)
    const changed = nextSelected !== this.selected
    this.selected = nextSelected
    if (changed && !this.isUsingGraphics) {
      this.requestRender()
    }
    return this.hasSelection()
  }

  public override hasSelection(): boolean {
    return this.selected && this.selectable && this.content.length > 0
  }

  public override getSelectedText(): string {
    return this.hasSelection() ? this.content : ""
  }

  protected override onMouseEvent(event: MouseEvent): void {
    if (this.isDestroyed) return

    if (event.type === "drag" || event.type === "drag-end" || event.type === "out") {
      this.pendingClick = undefined
      return
    }

    if (event.type === "down") {
      this.pendingClick = undefined
      if (
        event.defaultPrevented ||
        event.button !== MouseButton.LEFT ||
        event.modifiers.ctrl ||
        event.modifiers.alt ||
        event.modifiers.shift ||
        event.target !== this ||
        this.content.length === 0 ||
        this.hasSelection() ||
        !this.containsPoint(event.x, event.y)
      ) {
        return
      }
      this.pendingClick = { x: event.x, y: event.y }
      return
    }

    if (event.type === "up") {
      const press = this.pendingClick
      this.pendingClick = undefined
      if (
        !press ||
        event.defaultPrevented ||
        event.button !== MouseButton.LEFT ||
        event.modifiers.ctrl ||
        event.modifiers.alt ||
        event.modifiers.shift ||
        event.x !== press.x ||
        event.y !== press.y ||
        this.content.length === 0 ||
        this.hasSelection() ||
        !this.containsPoint(event.x, event.y)
      ) {
        return
      }
      const selection = this.graphicsContext.getSelection()
      if (selection) {
        const isUnmovedStart =
          selection.isStart &&
          selection.selectedRenderables.length === 0 &&
          selection.anchor.x === selection.focus.x &&
          selection.anchor.y === selection.focus.y
        if (!isUnmovedStart) return
      }
      if (!this.onCopyHandler) return
      if (selection) {
        this.graphicsContext.clearSelection()
      }
      this.invokeCopy(this.content)
    }
  }

  protected override renderSelf(buffer: OptimizedBuffer): void {
    if (!this.isUsingGraphics) {
      if (this.hasSelection() && this.width > 0 && this.height > 0 && this.graphicsContext.selectionBg) {
        const originX = this.buffered ? 0 : this.screenX
        const originY = this.buffered ? 0 : this.screenY
        buffer.fillRect(originX, originY, this.width, this.height, this.graphicsContext.selectionBg)
      }
      super.renderSelf(buffer)
      return
    }

    const background = super.backgroundColor
    const originX = this.buffered ? 0 : this.screenX
    const originY = this.buffered ? 0 : this.screenY
    if (!this.supportsTransparentGraphics() && background.a > 0 && this.width > 0 && this.height > 0) {
      buffer.fillRect(originX, originY, this.width, this.height, background)
    }
    this.renderGraphics(buffer)
  }

  private renderGraphics(buffer: OptimizedBuffer): void {
    if (!this.isUsingGraphics || !this.image || this.width <= 0 || this.height <= 0) return
    const terminalWidth = this.graphicsContext.terminalWidth ?? 0
    const terminalHeight = this.graphicsContext.terminalHeight ?? 0
    const resolution = terminalWidth > 0 && terminalHeight > 0
      ? this.graphicsContext.resolution
      : null
    const cellWidth = resolution?.width
      ? resolution.width / terminalWidth
      : DEFAULT_CELL_WIDTH
    const cellHeight = resolution?.height
      ? resolution.height / terminalHeight
      : DEFAULT_CELL_HEIGHT
    const terminalScale = Math.min(
      cellWidth / DEFAULT_CELL_WIDTH,
      cellHeight / DEFAULT_CELL_HEIGHT,
    )
    const naturalPixelWidth = this.image.width / this.pixelRatio * terminalScale
    const naturalPixelHeight = this.image.height / this.pixelRatio * terminalScale
    const scale = Math.min(
      1,
      this.width * cellWidth / naturalPixelWidth,
      this.height * cellHeight / naturalPixelHeight,
    )
    const pixelWidth = Math.max(1, Math.round(naturalPixelWidth * scale))
    const pixelHeight = Math.max(1, Math.round(naturalPixelHeight * scale))
    const columns = Math.max(1, Math.min(this.width, Math.ceil(pixelWidth / cellWidth)))
    const rows = Math.max(1, Math.min(this.height, Math.ceil(pixelHeight / cellHeight)))
    const originX = this.buffered ? 0 : this.screenX
    const originY = this.buffered ? 0 : this.screenY
    const x = originX + Math.floor((this.width - columns) / 2)
    const y = originY + Math.floor((this.height - rows) / 2)
    const protocol = this.requestedImageProtocol()
    const prepared = this.ensureMattedRuntimeImage(
      pixelWidth,
      pixelHeight,
      Math.max(1, Math.round(columns * cellWidth)),
      Math.max(1, Math.round(rows * cellHeight)),
      this.supportsTransparentGraphics(),
    )
    if (!prepared) return

    buffer.drawImage(
      prepared.image as never,
      x,
      y,
      columns,
      rows,
      prepared.pixelWidth,
      prepared.pixelHeight,
      0,
      0,
      prepared.image.width,
      prepared.image.height,
      protocol,
    )
  }

  protected override destroySelf(): void {
    this.selected = false
    this.pendingClick = undefined
    this.graphicsContext.off("capabilities", this.handleCapabilities)
    this.graphicsContext.off("frame", this.handleFrame)
    this.graphicsContext.off("resize", this.handleResize)
    this.disposeRuntimeImage()
    super.destroySelf()
  }

  private containsPoint(x: number, y: number): boolean {
    if (this.width <= 0 || this.height <= 0) return false
    const localX = x - Math.trunc(this.x)
    const localY = y - Math.trunc(this.y)
    return localX >= 0 && localX < this.width && localY >= 0 && localY < this.height
  }

  private selectionIntersects(selection: Selection | null): boolean {
    if (!selection?.isActive || this.width <= 0 || this.height <= 0) return false
    const local = convertGlobalToLocalSelection(selection, Math.trunc(this.x), Math.trunc(this.y))
    if (!local?.isActive) return false

    const anchorFirst =
      local.anchorY < local.focusY ||
      (local.anchorY === local.focusY && local.anchorX <= local.focusX)
    const startX = anchorFirst ? local.anchorX : local.focusX
    const startY = anchorFirst ? local.anchorY : local.focusY
    const endX = anchorFirst ? local.focusX : local.anchorX
    const endY = anchorFirst ? local.focusY : local.anchorY

    if (endY < 0 || startY >= this.height) return false

    if (startX === endX && startY === endY) {
      if (local.behavior === "cell") return false
      return startY >= 0 && startY < this.height && startX >= 0 && startX < this.width
    }

    if (startY === this.height - 1 && startX >= this.width) return false
    if (endY === 0 && endX < 0) return false

    if (startY === endY) {
      return endX >= 0 && startX < this.width
    }

    return true
  }

  private invokeCopy(source: string): void {
    if (!this.onCopyHandler) return
    try {
      const result = this.onCopyHandler(source)
      if (result && typeof (result as PromiseLike<void>).then === "function") {
        void Promise.resolve(result).catch(() => {})
      }
    } catch {
      // Clipboard/toast callbacks should never break mouse event dispatch.
    }
  }

  private readonly handleCapabilities = (): void => {
    this.scheduleRaster()
    this.updateImageCellSize()
    this.invalidateIntrinsicSize()
    this.requestRender()
  }

  private readonly handleFrame = (): void => {
    const color = this.graphicsColorProvider?.()
    if (color !== undefined && color !== this.graphicsColor) {
      super.foregroundColor = color
      this.graphicsForegroundColor = color
    }
    if (
      this.mattedRuntimeImage &&
      !this.supportsTransparentGraphics() &&
      this.matteBackgroundKey !== this.resolveGraphicsBackground().toInts().join(":")
    ) {
      this.requestRender()
    }
    if (
      this.canUseGraphics() &&
      !this.image &&
      !this.renderFailure &&
      !this.rasterizing
    ) this.scheduleRaster()
  }

  private readonly handleResize = (): void => {
    if (this.canUseGraphics()) {
      if (!this.image && !this.renderFailure && !this.rasterizing) this.scheduleRaster()
    } else if (this.image || this.rasterizing) this.scheduleRaster()
    this.updateImageCellSize()
    this.invalidateIntrinsicSize()
    this.requestRender()
  }

  private scheduleRaster(): void {
    const revision = ++this.rasterRevision
    this.renderFailure = undefined
    if (!this.canUseGraphics()) {
      this.clearGraphics()
      this.rasterizing = false
      this.pendingRaster = Promise.resolve()
      return
    }

    this.rasterizing = true
    this.pendingRaster = renderLatexToPng(this.content, {
      displayMode: this.displayMode,
      foregroundColor: this.graphicsColor,
      fontSize: this.fontSize,
      pixelRatio: this.pixelRatio,
      ...this.graphicsParseOptions,
      ...this.rasterLimitOptions,
    })
      .then((image) => {
        if (revision !== this.rasterRevision || this.isDestroyed) return
        this.disposeRuntimeImage()
        this.image = image
        this.updateImageCellSize()
        this.invalidateIntrinsicSize()
        this.requestRender()
      })
      .catch((error) => {
        if (revision !== this.rasterRevision || this.isDestroyed) return
        this.renderFailure = error instanceof Error ? error : new Error(String(error))
        this.clearGraphics()
        this.invalidateIntrinsicSize()
        this.requestRender()
      })
      .finally(() => {
        if (revision === this.rasterRevision) this.rasterizing = false
      })
  }

  private updateImageCellSize(): void {
    if (!this.image) return
    this.imageColumns = Math.max(
      1,
      Math.ceil(this.image.width / (DEFAULT_CELL_WIDTH * this.pixelRatio)),
    )
    this.imageRows = Math.max(
      1,
      Math.ceil(this.image.height / (DEFAULT_CELL_HEIGHT * this.pixelRatio)),
    )
  }

  private canUseGraphics(): boolean {
    if (this.graphicsMode === "cells") return false
    if (this.graphicsMode === "kitty") return true
    return this.effectiveGraphicsProtocol !== "blocks"
  }

  private requestedImageProtocol(): ImageRenderProtocol {
    if (this.graphicsMode === "kitty" || this.graphicsMode === "sixel") return this.graphicsMode
    return "auto"
  }

  private clearGraphics(): void {
    this.disposeRuntimeImage()
    this.image = undefined
  }

  private setupGraphicsMeasureFunction(): void {
    this.setMeasureProvider((width, widthMode, height, heightMode) => {
      const intrinsicWidth = this.isUsingGraphics ? this.imageColumns : this.intrinsicWidth
      const intrinsicHeight = this.isUsingGraphics ? this.imageRows : this.intrinsicHeight
      return {
        width: constrainedSize(intrinsicWidth, width, widthMode),
        height: constrainedSize(intrinsicHeight, height, heightMode),
      }
    })
  }

  private ensureRuntimeImage(): NativeImage | undefined {
    if (!this.image) return undefined
    if (this.runtimeImage) return this.runtimeImage
    try {
      this.runtimeImage = NativeImage.decode(this.image.png, {
        owner: this.graphicsContext.nativeScene.resourceContext,
      })
      return this.runtimeImage
    } catch (error) {
      this.renderFailure = error instanceof Error ? error : new Error(String(error))
      this.invalidateIntrinsicSize()
      this.requestRender()
      return undefined
    }
  }

  private supportsTransparentGraphics(): boolean {
    if (!this.transparentBackground) return false
    const protocol = this.requestedImageProtocol()
    if (protocol === "kitty") return true
    if (protocol === "sixel") return false
    return this.effectiveGraphicsProtocol === "kitty"
  }

  private ensureMattedRuntimeImage(
    contentPixelWidth: number,
    contentPixelHeight: number,
    cellPixelWidth: number,
    cellPixelHeight: number,
    transparent = false,
  ): PreparedRuntimeImage | undefined {
    const source = this.ensureRuntimeImage()
    if (!source) return undefined
    const canvasWidth = Math.max(source.width, Math.ceil(source.width * cellPixelWidth / contentPixelWidth))
    const canvasHeight = Math.max(source.height, Math.ceil(source.height * cellPixelHeight / contentPixelHeight))
    const background = transparent ? [0, 0, 0, 0] : this.resolveGraphicsBackground().toInts()
    const backgroundKey = transparent ? "transparent" : background.join(":")
    const sizeKey = `${canvasWidth}:${canvasHeight}:${backgroundKey}`
    if (!this.mattedRuntimeImage || this.matteSizeKey !== sizeKey) {
      this.disposeMattedRuntimeImage()
      // Transparent pixels can expose the terminal default in SIXEL and Kitty
      // (including Ghostty). Flatten the formula and cell padding over the UI,
      // except when the caller asked for a transparent Kitty image.
      const pixel = NativeImage.fromRgba(new Uint8Array(background), 1, 1, undefined, {
        owner: this.graphicsContext.nativeScene.resourceContext,
      })
      let canvas: NativeImage | undefined
      let padded: NativeImage | undefined
      try {
        canvas = pixel.resize({ width: canvasWidth, height: canvasHeight })
        padded = source.extend({ right: canvasWidth - source.width, bottom: canvasHeight - source.height })
        this.mattedRuntimeImage = canvas.composite(padded)
      } finally {
        pixel.dispose()
        canvas?.dispose()
        padded?.dispose()
      }
      this.matteSizeKey = sizeKey
      this.matteBackgroundKey = backgroundKey
    }
    return prepareRuntimeImage(this.mattedRuntimeImage, cellPixelWidth, cellPixelHeight)
  }

  private resolveGraphicsBackground(): RGBA {
    const layers = [super.backgroundColor]
    for (let node = this.parent; node; node = node.parent) {
      // Newer 0.9 hosts keep these painted parts outside the renderable tree.
      // Older 0.9 hosts expose real boxes, already visited through parent.
      if (node instanceof ScrollBoxRenderable && !(node.content instanceof BoxRenderable)) {
        layers.push(node.content.backgroundColor, node.viewport.backgroundColor, node.wrapper.backgroundColor)
      }
      if (node instanceof BoxRenderable && node.shouldFill) layers.push(node.backgroundColor)
      if (layers.at(-1)!.a === 1) break
    }
    const opaque = layers.find((layer) => layer.a === 1)
    const configured = opaque ?? (typeof this.graphicsBackground === "function"
      ? this.graphicsBackground() : this.graphicsBackground)
    let background = parseColor(configured ?? RGBA.defaultBackground())
    for (const layer of layers.reverse()) {
      const alpha = layer.a
      background = RGBA.fromValues(
        layer.r * alpha + background.r * (1 - alpha),
        layer.g * alpha + background.g * (1 - alpha),
        layer.b * alpha + background.b * (1 - alpha),
        1,
      )
    }
    return background
  }

  private disposeRuntimeImage(): void {
    this.disposeMattedRuntimeImage()
    this.runtimeImage?.dispose()
    this.runtimeImage = undefined
  }

  private disposeMattedRuntimeImage(): void {
    this.mattedRuntimeImage?.dispose()
    this.mattedRuntimeImage = undefined
    this.matteSizeKey = undefined
    this.matteBackgroundKey = undefined
  }
}

function prepareRuntimeImage(
  image: NativeImage | undefined,
  pixelWidth: number,
  pixelHeight: number,
): PreparedRuntimeImage | undefined {
  return image ? { image, pixelWidth, pixelHeight } : undefined
}

function constrainedSize(intrinsic: number, available: number, mode: MeasureMode): number {
  if (mode === MeasureMode.Exactly) return Math.max(0, Math.floor(available))
  if (mode === MeasureMode.AtMost) {
    return Math.max(0, Math.min(intrinsic, Math.floor(available)))
  }
  return intrinsic
}

function colorToCss(color: RGBA): string {
  const [r, g, b, a] = color.toInts()
  return `rgba(${r}, ${g}, ${b}, ${a / 255})`
}

function positiveNumber(value: number | undefined, fallback: number): number {
  return Number.isFinite(value) && value! > 0 ? value! : fallback
}
