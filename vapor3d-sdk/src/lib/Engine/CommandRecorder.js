// Records Vapor render commands and replays the last frame segment inside
// Scratch's own draw pass.
//
// Draws/clears are deferred and submitted once per frame. State calls apply
// immediately (so uploads see the right bindings) and are recorded for replay.
// Only the last segment committed in a VM step is kept and replayed on every
// host draw.

const OUTPUT_METHODS = new Set([
    'clear',
    'clearBufferfv',
    'clearBufferiv',
    'clearBufferuiv',
    'clearBufferfi',
    'drawArrays',
    'drawElements',
    'drawArraysInstanced',
    'drawElementsInstanced',
]);

const STATE_METHODS = new Set([
    'viewport',
    'scissor',
    'bindFramebuffer',
    'clearColor',
    'clearDepth',
    'clearStencil',
    'colorMask',
    'depthMask',
    'depthFunc',
    'depthRange',
    'cullFace',
    'frontFace',
    'polygonOffset',
    'enable',
    'disable',
    'blendFunc',
    'blendFuncSeparate',
    'blendEquation',
    'blendEquationSeparate',
    'blendColor',
    'stencilFunc',
    'stencilFuncSeparate',
    'stencilMask',
    'stencilMaskSeparate',
    'stencilOp',
    'stencilOpSeparate',
    'useProgram',
    'bindVertexArray',
    'activeTexture',
    'bindTexture',
    'uniform1f', 'uniform2f', 'uniform3f', 'uniform4f',
    'uniform1i', 'uniform2i', 'uniform3i', 'uniform4i',
    'uniform1ui', 'uniform2ui', 'uniform3ui', 'uniform4ui',
    'uniform1fv', 'uniform2fv', 'uniform3fv', 'uniform4fv',
    'uniform1iv', 'uniform2iv', 'uniform3iv', 'uniform4iv',
    'uniform1uiv', 'uniform2uiv', 'uniform3uiv', 'uniform4uiv',
    'uniformMatrix2fv', 'uniformMatrix3fv', 'uniformMatrix4fv',
    'uniformMatrix2x3fv', 'uniformMatrix2x4fv',
    'uniformMatrix3x2fv', 'uniformMatrix3x4fv',
    'uniformMatrix4x2fv', 'uniformMatrix4x3fv',
]);

const CAP_NAMES = ['DEPTH_TEST', 'STENCIL_TEST', 'CULL_FACE', 'BLEND', 'SCISSOR_TEST', 'POLYGON_OFFSET_FILL'];

function isArrayLike(value) {
    return Array.isArray(value) || (ArrayBuffer.isView(value) && !(value instanceof DataView));
}

function cloneArg(value) {
    if (Array.isArray(value)) return value.slice();
    if (isArrayLike(value)) {
        return typeof value.slice === 'function' ? value.slice() : new value.constructor(value);
    }
    return value;
}

function createShadow(gl) {
    return {
        framebuffer: null,
        program: null,
        vao: null,
        viewport: [0, 0, gl.canvas.width || 0, gl.canvas.height || 0],
        scissor: [0, 0, gl.canvas.width || 0, gl.canvas.height || 0],
        activeUnit: 0,
        textures: new Map(),
        caps: { DEPTH_TEST: false, STENCIL_TEST: false, CULL_FACE: false, BLEND: true, SCISSOR_TEST: false, POLYGON_OFFSET_FILL: false },
        depthFunc: gl.LESS,
        depthRange: [0, 1],
        depthMask: true,
        colorMask: [true, true, true, true],
        cullFace: gl.BACK,
        frontFace: gl.CCW,
        polygonOffset: [0, 0],
        blendSrcRGB: gl.ONE,
        blendDstRGB: gl.ONE_MINUS_SRC_ALPHA,
        blendSrcA: gl.ONE,
        blendDstA: gl.ONE_MINUS_SRC_ALPHA,
        blendEqRGB: gl.FUNC_ADD,
        blendEqA: gl.FUNC_ADD,
        blendColor: [0, 0, 0, 0],
        clearColor: [0, 0, 0, 0],
        clearDepth: 1,
        clearStencil: 0,
        stencilFunc: { front: [gl.ALWAYS, 0, 0xff], back: [gl.ALWAYS, 0, 0xff] },
        stencilMask: { front: 0xff, back: 0xff },
        stencilOp: {
            front: [gl.KEEP, gl.KEEP, gl.KEEP],
            back: [gl.KEEP, gl.KEEP, gl.KEEP],
        },
    };
}

// Snapshot of the GL state at frame start. Replay restores it first, because
// restoreHostState() resets the context to Scratch's defaults after each replay.
function snapshotShadow(shadow) {
    return {
        framebuffer: shadow.framebuffer,
        program: shadow.program,
        vao: shadow.vao,
        viewport: shadow.viewport.slice(),
        scissor: shadow.scissor.slice(),
        activeUnit: shadow.activeUnit,
        textures: new Map(shadow.textures),
        caps: { ...shadow.caps },
        depthFunc: shadow.depthFunc,
        depthRange: shadow.depthRange.slice(),
        depthMask: shadow.depthMask,
        colorMask: shadow.colorMask.slice(),
        cullFace: shadow.cullFace,
        frontFace: shadow.frontFace,
        polygonOffset: shadow.polygonOffset.slice(),
        blendSrcRGB: shadow.blendSrcRGB,
        blendDstRGB: shadow.blendDstRGB,
        blendSrcA: shadow.blendSrcA,
        blendDstA: shadow.blendDstA,
        blendEqRGB: shadow.blendEqRGB,
        blendEqA: shadow.blendEqA,
        blendColor: shadow.blendColor.slice(),
        clearColor: shadow.clearColor.slice(),
        clearDepth: shadow.clearDepth,
        clearStencil: shadow.clearStencil,
        stencilFunc: {
            front: shadow.stencilFunc.front.slice(),
            back: shadow.stencilFunc.back.slice(),
        },
        stencilMask: { front: shadow.stencilMask.front, back: shadow.stencilMask.back },
        stencilOp: {
            front: shadow.stencilOp.front.slice(),
            back: shadow.stencilOp.back.slice(),
        },
    };
}

function readShadow(gl) {
    const shadow = createShadow(gl);
    try {
        shadow.framebuffer = gl.getParameter(gl.FRAMEBUFFER_BINDING) ?? null;
        shadow.program = gl.getParameter(gl.CURRENT_PROGRAM) ?? null;
        if (gl.VERTEX_ARRAY_BINDING !== undefined) {
            shadow.vao = gl.getParameter(gl.VERTEX_ARRAY_BINDING) ?? null;
        }
        const viewport = gl.getParameter(gl.VIEWPORT);
        if (viewport && viewport.length === 4) shadow.viewport = Array.from(viewport);
        const scissor = gl.getParameter(gl.SCISSOR_BOX);
        if (scissor && scissor.length === 4) shadow.scissor = Array.from(scissor);
        const depthRange = gl.getParameter(gl.DEPTH_RANGE);
        if (depthRange && depthRange.length === 2) shadow.depthRange = Array.from(depthRange);
        for (const name of CAP_NAMES) shadow.caps[name] = gl.isEnabled(gl[name]);
        shadow.depthFunc = gl.getParameter(gl.DEPTH_FUNC);
        shadow.depthMask = gl.getParameter(gl.DEPTH_WRITEMASK);
        const colorMask = gl.getParameter(gl.COLOR_WRITEMASK);
        if (colorMask && colorMask.length === 4) shadow.colorMask = Array.from(colorMask);
        shadow.cullFace = gl.getParameter(gl.CULL_FACE_MODE);
        shadow.frontFace = gl.getParameter(gl.FRONT_FACE);
        const clearColor = gl.getParameter(gl.COLOR_CLEAR_VALUE);
        if (clearColor && clearColor.length === 4) shadow.clearColor = Array.from(clearColor);
        const blendColor = gl.getParameter(gl.BLEND_COLOR);
        if (blendColor && blendColor.length === 4) shadow.blendColor = Array.from(blendColor);
        shadow.clearDepth = gl.getParameter(gl.DEPTH_CLEAR_VALUE);
        shadow.clearStencil = gl.getParameter(gl.STENCIL_CLEAR_VALUE);
    } catch (e) {
        // A host fork may not expose every query; keep the defaults.
    }
    return shadow;
}

export class CommandRecorder {
    constructor(realGl) {
        this.realGl = realGl;
        this.proxy = this.createProxy();
        this.segment = null;
        this.lastFrame = null;
        this.replayedFrame = null;
        this.methodCache = null;
        this.shadow = readShadow(realGl);
        this.frameVariables = new Map();
        this.renderDelta = 0;
        this.lastRenderTime = 0;
        // Segment owned by an open C block; cleared every VM step so an
        // unbalanced C block can never lock out implicit commits.
        this.protectedSegment = null;
    }

    noteRenderFrame() {
        const now = performance.now();
        this.renderDelta = this.lastRenderTime > 0
            ? Math.max(0, (now - this.lastRenderTime) / 1000)
            : 1 / 60;
        this.lastRenderTime = now;
    }

    getRenderDelta() {
        return this.renderDelta;
    }

    setFrameVariable(name, value) {
        const segment = this.ensureSegment();
        if (!segment.frameWrites) segment.frameWrites = new Map();
        segment.frameWrites.set(String(name), Number(value));
    }

    commit() {
        const segment = this.segment;
        this.segment = null;
        if (!segment) return false;
        if (segment.frameWrites) {
            segment.frameWrites.forEach((value, name) => this.frameVariables.set(name, value));
            segment.frameWrites = null;
        }
        // A state-only segment isn't a frame; keep the previous one.
        if (!segment.hasOutput) return false;
        this.lastFrame = segment;
        return true;
    }

    getFrameVariable(name) {
        return this.frameVariables.get(String(name)) ?? 0;
    }

    getGl() {
        return this.proxy;
    }

    createProxy() {
        const real = this.realGl;
        const self = this;
        // Cache wrappers per method; property reads happen on every GL call.
        const outputWrappers = new Map();
        const stateWrappers = new Map();
        const boundWrappers = new WeakMap();

        function output(method) {
            let wrapper = outputWrappers.get(method);
            if (wrapper === undefined) {
                wrapper = function (...args) {
                    self.recordOutput(method, args);
                };
                outputWrappers.set(method, wrapper);
            }
            return wrapper;
        }

        function state(method) {
            let wrapper = stateWrappers.get(method);
            if (wrapper === undefined) {
                wrapper = function (...args) {
                    self.applyState(method, args);
                    return undefined;
                };
                stateWrappers.set(method, wrapper);
            }
            return wrapper;
        }

        function passthrough(fn) {
            let wrapper = boundWrappers.get(fn);
            if (wrapper === undefined) {
                wrapper = function (...args) {
                    return fn.apply(real, args);
                };
                boundWrappers.set(fn, wrapper);
            }
            return wrapper;
        }

        return new Proxy(real, {
            get(target, prop, receiver) {
                const value = Reflect.get(target, prop, receiver);
                if (typeof value !== 'function') return value;
                if (OUTPUT_METHODS.has(prop)) return output(prop);
                if (STATE_METHODS.has(prop)) return state(prop);
                return passthrough(value);
            },
        });
    }

    ensureSegment() {
        if (!this.segment) this.startSegment();
        return this.segment;
    }

    get inExplicitFrame() {
        return this.protectedSegment !== null && this.segment === this.protectedSegment;
    }

    // Reuse the step's empty segment so wrapping a step costs no extra snapshot.
    beginExplicitFrame() {
        if (!this.segment || this.segment.commands.length > 0) this.startSegment();
        this.protectedSegment = this.segment;
    }

    // Close the explicit frame and commit it.
    endExplicitFrame() {
        this.protectedSegment = null;
        return this.commit();
    }

    // Drop ownership without committing.
    releaseExplicitFrame() {
        this.protectedSegment = null;
    }

    startSegment() {
        this.protectedSegment = null;
        this.segment = {
            initialState: snapshotShadow(this.shadow),
            commands: [],
            hasOutput: false,
        };
        return this.segment;
    }

    applyState(method, args) {
        this.ensureSegment();
        this.updateShadow(method, args);
        // pushCommand copies array args; the real call below still gets the originals.
        this.pushCommand(method, args);
        return this.realGl[method](...args);
    }

    recordOutput(method, args) {
        const segment = this.ensureSegment();
        segment.hasOutput = true;
        this.pushCommand(method, args);
        // Not executed here; the draw is submitted during replay.
    }

    // Flat [method, args, ...] avoids a per-call object; array args are copied for replay.
    pushCommand(method, args) {
        const len = args.length;
        const stored = new Array(len);
        for (let i = 0; i < len; i++) {
            const arg = args[i];
            stored[i] = isArrayLike(arg) ? cloneArg(arg) : arg;
        }
        this.segment.commands.push(method, stored);
    }

    updateShadow(method, args) {
        const shadow = this.shadow;
        const gl = this.realGl;
        switch (method) {
            case 'bindFramebuffer':
                if (args[0] !== gl.READ_FRAMEBUFFER) shadow.framebuffer = args[1] ?? null;
                break;
            case 'viewport':
                shadow.viewport = [args[0], args[1], args[2], args[3]];
                break;
            case 'scissor':
                shadow.scissor = [args[0], args[1], args[2], args[3]];
                break;
            case 'depthRange':
                shadow.depthRange = [args[0], args[1]];
                break;
            case 'polygonOffset':
                shadow.polygonOffset = [args[0], args[1]];
                break;
            case 'useProgram':
                shadow.program = args[0] ?? null;
                break;
            case 'bindVertexArray':
                shadow.vao = args[0] ?? null;
                break;
            case 'activeTexture':
                shadow.activeUnit = Number(args[0]) - gl.TEXTURE0;
                break;
            case 'bindTexture': {
                const key = `${shadow.activeUnit}:${args[0]}`;
                if (args[1]) shadow.textures.set(key, args[1]);
                else shadow.textures.delete(key);
                break;
            }
            case 'enable':
                this.setCap(args[0], true);
                break;
            case 'disable':
                this.setCap(args[0], false);
                break;
            case 'depthFunc':
                shadow.depthFunc = args[0];
                break;
            case 'depthMask':
                shadow.depthMask = !!args[0];
                break;
            case 'colorMask':
                shadow.colorMask = [!!args[0], !!args[1], !!args[2], !!args[3]];
                break;
            case 'cullFace':
                shadow.cullFace = args[0];
                break;
            case 'frontFace':
                shadow.frontFace = args[0];
                break;
            case 'blendFunc':
                shadow.blendSrcRGB = shadow.blendSrcA = args[0];
                shadow.blendDstRGB = shadow.blendDstA = args[1];
                break;
            case 'blendFuncSeparate':
                shadow.blendSrcRGB = args[0];
                shadow.blendDstRGB = args[1];
                shadow.blendSrcA = args[2];
                shadow.blendDstA = args[3];
                break;
            case 'blendEquation':
                shadow.blendEqRGB = shadow.blendEqA = args[0];
                break;
            case 'blendEquationSeparate':
                shadow.blendEqRGB = args[0];
                shadow.blendEqA = args[1];
                break;
            case 'blendColor':
                shadow.blendColor = [args[0], args[1], args[2], args[3]];
                break;
            case 'clearColor':
                shadow.clearColor = [args[0], args[1], args[2], args[3]];
                break;
            case 'clearDepth':
                shadow.clearDepth = args[0];
                break;
            case 'clearStencil':
                shadow.clearStencil = args[0];
                break;
            case 'stencilFunc':
                shadow.stencilFunc.front = [args[0], args[1], args[2]];
                shadow.stencilFunc.back = [args[0], args[1], args[2]];
                break;
            case 'stencilFuncSeparate':
                if (args[0] !== gl.BACK) shadow.stencilFunc.front = [args[1], args[2], args[3]];
                if (args[0] !== gl.FRONT) shadow.stencilFunc.back = [args[1], args[2], args[3]];
                break;
            case 'stencilMask':
                shadow.stencilMask.front = args[0];
                shadow.stencilMask.back = args[0];
                break;
            case 'stencilMaskSeparate':
                if (args[0] === gl.FRONT) shadow.stencilMask.front = args[1];
                else if (args[0] === gl.BACK) shadow.stencilMask.back = args[1];
                else {
                    shadow.stencilMask.front = args[1];
                    shadow.stencilMask.back = args[1];
                }
                break;
            case 'stencilOp':
                shadow.stencilOp.front = [args[0], args[1], args[2]];
                shadow.stencilOp.back = [args[0], args[1], args[2]];
                break;
            case 'stencilOpSeparate':
                if (args[0] !== gl.BACK) shadow.stencilOp.front = [args[1], args[2], args[3]];
                if (args[0] !== gl.FRONT) shadow.stencilOp.back = [args[1], args[2], args[3]];
                break;
            default:
                break;
        }
    }

    setCap(cap, value) {
        const gl = this.realGl;
        for (const name of CAP_NAMES) {
            if (gl[name] === cap) {
                this.shadow.caps[name] = value;
                return;
            }
        }
    }

    hasNewFrame() {
        return !!this.lastFrame && this.lastFrame !== this.replayedFrame;
    }

    // targetFramebuffer redirects Vapor's "screen" (null bindings) into the
    // render target the host is drawing into, e.g. Gandi's stage FBO.
    replay(targetFramebuffer = null) {
        const frame = this.lastFrame;
        if (!frame) return false;
        const gl = this.realGl;
        try {
            this.applyShadow(frame.initialState, targetFramebuffer);
            const commands = frame.commands;
            if (commands) {
                const cache = this.methodCache || (this.methodCache = new Map());
                const remap = targetFramebuffer !== null;
                for (let i = 0; i < commands.length; i += 2) {
                    const method = commands[i];
                    const args = commands[i + 1];
                    if (remap && method === 'bindFramebuffer' && args[1] == null && args[0] !== gl.READ_FRAMEBUFFER) {
                        gl.bindFramebuffer(args[0], targetFramebuffer);
                        continue;
                    }
                    let fn = cache.get(method);
                    if (fn === undefined) {
                        fn = gl[method];
                        if (typeof fn !== 'function') continue;
                        cache.set(method, fn);
                    }
                    fn.apply(gl, args);
                }
            }
            this.replayedFrame = frame;
            return true;
        } catch (e) {
            console.error('Vapor3D: failed to replay the 3D frame', e);
            this.lastFrame = null;
            this.replayedFrame = null;
            return false;
        } finally {
            this.restoreHostState(targetFramebuffer);
        }
    }

    applyShadow(shadow, targetFramebuffer = null) {
        const gl = this.realGl;
        const framebuffer = targetFramebuffer !== null ? targetFramebuffer : shadow.framebuffer;
        gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
        if (framebuffer) {
            gl.viewport(shadow.viewport[0], shadow.viewport[1], shadow.viewport[2], shadow.viewport[3]);
        } else {
            gl.viewport(0, 0, gl.canvas.width, gl.canvas.height);
        }
        for (const name of CAP_NAMES) {
            if (shadow.caps[name]) gl.enable(gl[name]);
            else gl.disable(gl[name]);
        }
        gl.depthFunc(shadow.depthFunc);
        gl.depthRange(shadow.depthRange[0], shadow.depthRange[1]);
        gl.depthMask(shadow.depthMask);
        gl.colorMask(shadow.colorMask[0], shadow.colorMask[1], shadow.colorMask[2], shadow.colorMask[3]);
        gl.cullFace(shadow.cullFace);
        gl.frontFace(shadow.frontFace);
        gl.polygonOffset(shadow.polygonOffset[0], shadow.polygonOffset[1]);
        gl.scissor(shadow.scissor[0], shadow.scissor[1], shadow.scissor[2], shadow.scissor[3]);
        gl.blendFuncSeparate(shadow.blendSrcRGB, shadow.blendDstRGB, shadow.blendSrcA, shadow.blendDstA);
        gl.blendEquationSeparate(shadow.blendEqRGB, shadow.blendEqA);
        gl.blendColor(shadow.blendColor[0], shadow.blendColor[1], shadow.blendColor[2], shadow.blendColor[3]);
        gl.clearColor(shadow.clearColor[0], shadow.clearColor[1], shadow.clearColor[2], shadow.clearColor[3]);
        gl.clearDepth(shadow.clearDepth);
        gl.clearStencil(shadow.clearStencil);
        gl.stencilFuncSeparate(gl.FRONT, shadow.stencilFunc.front[0], shadow.stencilFunc.front[1], shadow.stencilFunc.front[2]);
        gl.stencilFuncSeparate(gl.BACK, shadow.stencilFunc.back[0], shadow.stencilFunc.back[1], shadow.stencilFunc.back[2]);
        gl.stencilMaskSeparate(gl.FRONT, shadow.stencilMask.front);
        gl.stencilMaskSeparate(gl.BACK, shadow.stencilMask.back);
        gl.stencilOpSeparate(gl.FRONT, shadow.stencilOp.front[0], shadow.stencilOp.front[1], shadow.stencilOp.front[2]);
        gl.stencilOpSeparate(gl.BACK, shadow.stencilOp.back[0], shadow.stencilOp.back[1], shadow.stencilOp.back[2]);
        for (const [key, texture] of shadow.textures) {
            const split = key.indexOf(':');
            const unit = Number(key.slice(0, split));
            const target = Number(key.slice(split + 1));
            gl.activeTexture(gl.TEXTURE0 + unit);
            gl.bindTexture(target, texture);
        }
        gl.useProgram(shadow.program);
        gl.bindVertexArray(shadow.vao);
        gl.activeTexture(gl.TEXTURE0 + shadow.activeUnit);
    }

    // Scratch's renderer only sets these once and then assumes they never change.
    restoreHostState(targetFramebuffer = null) {
        const gl = this.realGl;
        try {
            gl.bindFramebuffer(gl.FRAMEBUFFER, targetFramebuffer);
            gl.viewport(0, 0, gl.canvas.width, gl.canvas.height);
            gl.disable(gl.DEPTH_TEST);
            gl.disable(gl.STENCIL_TEST);
            gl.disable(gl.CULL_FACE);
            gl.disable(gl.SCISSOR_TEST);
            gl.disable(gl.POLYGON_OFFSET_FILL);
            gl.enable(gl.BLEND);
            gl.blendEquation(gl.FUNC_ADD);
            gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
            gl.blendColor(0, 0, 0, 0);
            gl.colorMask(true, true, true, true);
            gl.depthMask(true);
            gl.depthRange(0, 1);
            gl.frontFace(gl.CCW);
            gl.polygonOffset(0, 0);
            gl.scissor(0, 0, gl.canvas.width, gl.canvas.height);
            gl.clearDepth(1);
            gl.clearStencil(0);
            gl.stencilMask(0xff);
            gl.useProgram(null);
            gl.bindVertexArray(null);
            gl.activeTexture(gl.TEXTURE0);
            gl.bindTexture(gl.TEXTURE_2D, null);
            gl.bindTexture(gl.TEXTURE_CUBE_MAP, null);
            gl.bindRenderbuffer(gl.RENDERBUFFER, null);
            gl.bindBuffer(gl.ARRAY_BUFFER, null);
            gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, null);
            gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
            gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
            gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
        } catch (e) {
            // Never let state cleanup break the host's frame.
        }
    }

    reset() {
        this.protectedSegment = null;
        this.restoreHostState();
        this.segment = null;
        this.lastFrame = null;
        this.replayedFrame = null;
        this.frameVariables.clear();
        this.renderDelta = 0;
        this.lastRenderTime = 0;
        this.shadow = readShadow(this.realGl);
    }
}
