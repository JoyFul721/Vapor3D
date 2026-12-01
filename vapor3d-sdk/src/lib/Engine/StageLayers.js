const SPRITE_LAYER = 'sprite';

// Gandi's Layer Manager sorts sprite drawables in its layer folders.
export class StageLayers {
    constructor(renderer, core, requestRedraw) {
        this.renderer = renderer;
        this.core = core;
        this.requestRedraw = requestRedraw;
        this.layers = new Map();
        this.Skin = stageLayerSkin(renderer.getSkinClass());
        this.overlayVisibility = core.canvas.style.visibility;
    }

    create(name, level, priority) {
        if (!name) return;
        if (this.layers.has(name)) {
            this.setOrder(name, level, priority);
            return;
        }
        const renderer = this.renderer;
        const drawableId = renderer.createDrawable(SPRITE_LAYER);
        if (!Number.isInteger(drawableId) || drawableId < 0) return;
        const skinId = renderer._nextSkinId++;
        const skin = new this.Skin(skinId, renderer);
        renderer._allSkins[skinId] = skin;
        renderer.updateDrawableSkinId(drawableId, skinId);
        renderer.updateDrawableVisible(drawableId, false);
        this.layers.set(name, { drawableId, skinId, skin, visible: false });
        this.setOrder(name, level, priority);
        this.core.canvas.style.visibility = 'hidden';
    }

    setOrder(name, level, priority) {
        const layer = this.layers.get(name);
        if (!layer) return;
        const renderer = this.renderer;
        const manager = renderer.layerManager;
        const folders = manager.rootFolder.nameToSubFolder;
        let folder = manager.defaultFolderDrawableAddTo;
        if (level) {
            folder = Object.hasOwn(folders, level) ? folders[level] : manager.createLayerFolder(level);
        }
        if (folder?.add && renderer.getDrawableLayerFolder(layer.drawableId) !== folder) {
            folder.add(layer.drawableId);
        }
        renderer.setDrawableLayerIndex(layer.drawableId, Number.isFinite(priority) ? priority : 0);
        this.redraw();
    }

    needsFrame(name, revision) {
        const layer = this.layers.get(name);
        if (!layer) return false;
        const { width, height } = this.core.canvas;
        if (layer.revision !== revision || !layer.skin.hasFrame(width, height)) return true;
        const [stageWidth, stageHeight] = this.renderer.getNativeSize();
        return layer.skin.size[0] !== stageWidth || layer.skin.size[1] !== stageHeight;
    }

    present(name, revision, region) {
        const layer = this.layers.get(name);
        if (!layer) return;
        const canvas = this.core.canvas;
        if (revision !== undefined && revision === layer.revision &&
            layer.skin.hasFrame(canvas.width, canvas.height)) {
            if (layer.skin.syncStageSize()) this.redraw();
            return;
        }
        if (region) {
            region = clipRegion(region, canvas.width, canvas.height);
            if (!region) return;
        }
        if (!layer.skin.upload(canvas, region)) return;
        layer.skin.pendingCanvas = null;
        layer.revision = revision;
        this.show(layer);
    }

    presentLatest(name) {
        const layer = this.layers.get(name);
        if (!layer) return;
        const { skin } = layer;
        if (skin.pendingCanvas && this.renderer.dirty) return;
        const { canvas, gl } = this.core;
        if (!canvas.width || !canvas.height || gl.isContextLost()) return;
        skin.pendingCanvas = canvas;
        skin.syncStageSize();
        layer.revision = undefined;
        this.show(layer);
    }

    shareFrame(sourceName, targetName) {
        const source = this.layers.get(sourceName);
        const target = this.layers.get(targetName);
        const frame = source?.skin.frame;
        if (!frame || !target || source === target || this.renderer.gl.isContextLost()) return;
        target.skin.pendingCanvas = null;
        const changed = target.skin.setFrame(frame);
        const resized = target.skin.syncStageSize();
        if (changed) target.revision = undefined;
        if (changed || resized || !target.visible) this.show(target);
    }

    show(layer) {
        if (!layer.visible) {
            this.renderer.updateDrawableVisible(layer.drawableId, true);
            layer.visible = true;
        }
        this.redraw();
    }

    destroy(name) {
        const layer = this.layers.get(name);
        if (!layer) return;
        const renderer = this.renderer;
        renderer.getDrawableLayerFolder(layer.drawableId)?.remove(layer.drawableId);
        renderer.destroyDrawable(layer.drawableId, SPRITE_LAYER);
        renderer.destroySkin(layer.skinId);
        this.layers.delete(name);
        if (!this.layers.size) this.restoreOverlay();
        this.redraw();
    }

    clear() {
        for (const name of this.layers.keys()) this.destroy(name);
    }

    restoreOverlay() {
        const { gl, canvas } = this.core;
        if (!gl.isContextLost()) {
            // Do not re-show the last managed frame as a standalone overlay.
            const framebuffer = gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING);
            const mask = gl.getParameter(gl.COLOR_WRITEMASK);
            const scissor = gl.isEnabled(gl.SCISSOR_TEST);
            gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
            gl.disable(gl.SCISSOR_TEST);
            gl.colorMask(true, true, true, true);
            gl.clearBufferfv(gl.COLOR, 0, [0, 0, 0, 0]);
            gl.colorMask(...mask);
            if (scissor) gl.enable(gl.SCISSOR_TEST);
            gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, framebuffer);
        }
        canvas.style.visibility = this.overlayVisibility;
    }

    redraw() {
        this.renderer.dirty = true;
        this.requestRedraw();
    }
}

function clipRegion([x, y, width, height], canvasWidth, canvasHeight) {
    if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0) return null;
    const left = Math.max(0, Math.floor(x));
    const top = Math.max(0, Math.floor(y));
    const right = Math.min(canvasWidth, Math.ceil(x + width));
    const bottom = Math.min(canvasHeight, Math.ceil(y + height));
    if (right <= left || bottom <= top) return null;
    return { x: left, y: top, width: right - left, height: bottom - top };
}

// Make a renderer Skin without patching the host's renderer or skin prototypes.
function stageLayerSkin(Skin) {
    return class extends Skin {
        constructor(id, renderer) {
            super(id);
            this._renderer = renderer;
            this.stageSize = renderer.getNativeSize();
            this._rotationCenter[0] = this.stageSize[0] / 2;
            this._rotationCenter[1] = this.stageSize[1] / 2;
            this.frame = null;
            this.pendingCanvas = null;
        }

        get size() { return this.stageSize; }

        getTexture() {
            // The renderer may ask more than once in a pass. Only the first
            // request consumes the live canvas.
            const canvas = this.pendingCanvas;
            if (canvas) {
                this.pendingCanvas = null;
                this.upload(canvas);
            }
            return this.frame?.texture ?? null;
        }

        // Stage layers are visual only. Empty hit tests let sprite clicks
        // reach the sprites below, including when the 3D frame is opaque.
        isTouchingNearest() { return false; }
        isTouchingLinear() { return false; }

        hasFrame(width, height) {
            return this.frame?.width === width && this.frame.height === height;
        }

        setFrame(frame) {
            const previous = this.frame;
            if (previous === frame) return false;
            if (frame) frame.references++;
            this.frame = frame;
            if (previous && --previous.references === 0) this._renderer.gl.deleteTexture(previous.texture);
            return true;
        }

        upload(canvas, region) {
            const gl = this._renderer.gl;
            const { width, height } = canvas;
            if (!width || !height || gl.isContextLost()) return false;
            const sameSize = this.hasFrame(width, height);
            const webgl2 = gl.UNPACK_SKIP_PIXELS !== undefined;
            const partial = webgl2 && sameSize && region && (region.width !== width || region.height !== height);
            const owned = this.frame?.references === 1;
            const binding = gl.getParameter(gl.TEXTURE_BINDING_2D);
            const premultiply = gl.getParameter(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL);
            const flip = gl.getParameter(gl.UNPACK_FLIP_Y_WEBGL);
            const unpackBuffer = webgl2 ? gl.getParameter(gl.PIXEL_UNPACK_BUFFER_BINDING) : null;
            const skipX = webgl2 ? gl.getParameter(gl.UNPACK_SKIP_PIXELS) : 0;
            const skipY = webgl2 ? gl.getParameter(gl.UNPACK_SKIP_ROWS) : 0;
            const nextX = partial ? region.x : 0;
            const nextY = partial ? region.y : 0;
            let texture = owned ? this.frame.texture : null;
            let newFrame = null;
            try {
                if (owned) {
                    if (binding !== texture) gl.bindTexture(gl.TEXTURE_2D, texture);
                } else {
                    texture = gl.createTexture();
                    if (!texture) return false;
                    newFrame = { texture, width, height, references: 0 };
                    gl.bindTexture(gl.TEXTURE_2D, texture);
                    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
                    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
                    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
                    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
                    if (partial && !copySharedFrame(gl, this.frame)) return false;
                }
                if (unpackBuffer) gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, null);
                if (!premultiply) gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
                if (flip) gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
                if (skipX !== nextX) gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, nextX);
                if (skipY !== nextY) gl.pixelStorei(gl.UNPACK_SKIP_ROWS, nextY);
                if (partial) {
                    const { x, y, width: regionWidth, height: regionHeight } = region;
                    gl.texSubImage2D(gl.TEXTURE_2D, 0, x, y, regionWidth, regionHeight,
                        gl.RGBA, gl.UNSIGNED_BYTE, canvas);
                } else if (!owned || !sameSize) {
                    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
                } else {
                    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
                }
                if (gl.isContextLost()) return false;
                if (newFrame) {
                    this.setFrame(newFrame);
                    newFrame = null;
                } else {
                    this.frame.width = width;
                    this.frame.height = height;
                }
            } finally {
                if (newFrame) gl.deleteTexture(newFrame.texture);
                if (unpackBuffer) gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, unpackBuffer);
                if (!premultiply) gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
                if (flip) gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
                if (skipX !== nextX) gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, skipX);
                if (skipY !== nextY) gl.pixelStorei(gl.UNPACK_SKIP_ROWS, skipY);
                if (texture && binding !== texture) gl.bindTexture(gl.TEXTURE_2D, binding);
            }
            this.syncStageSize();
            return true;
        }

        syncStageSize() {
            const [stageWidth, stageHeight] = this._renderer.getNativeSize();
            if (this.stageSize[0] === stageWidth && this.stageSize[1] === stageHeight) return false;
            this.stageSize = [stageWidth, stageHeight];
            this._rotationCenter[0] = stageWidth / 2;
            this._rotationCenter[1] = stageHeight / 2;
            this.emit(Skin.Events.WasAltered);
            return true;
        }

        restoreContext() {
            // The old texture was already invalidated by context loss.
            if (this.frame) this.frame.references--;
            this.frame = null;
        }

        dispose() {
            this.pendingCanvas = null;
            this.setFrame(null);
            super.dispose();
        }
    };
}

// A region update on a shared snapshot keeps the untouched texels on the GPU.
function copySharedFrame(gl, { texture, width, height }) {
    const previous = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING);
    const framebuffer = gl.createFramebuffer();
    if (!framebuffer) return false;
    try {
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, framebuffer);
        gl.framebufferTexture2D(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
        if (gl.checkFramebufferStatus(gl.READ_FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) return false;
        gl.copyTexImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 0, 0, width, height, 0);
        return true;
    } finally {
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, previous);
        gl.deleteFramebuffer(framebuffer);
    }
}
