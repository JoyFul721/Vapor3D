// Records Vapor render commands and replays the last frame segment inside
// Scratch's own draw pass.
//
// Draws/clears are deferred and submitted once per frame. State calls apply
// immediately (so uploads see the right bindings) and are recorded for replay.
// Only the last segment committed in a VM step is kept. Identical segments
// leave a clean host stage untouched.

const FNV_OFFSET = 0x811c9dc5;
const FNV_PRIME = 16777619;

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

const CAP_NAMES = ['DEPTH_TEST', 'STENCIL_TEST', 'CULL_FACE', 'BLEND', 'SCISSOR_TEST'];

const bits64 = new Float64Array(1);
const bits32 = new Uint32Array(bits64.buffer);

function mixNumber(hash, value) {
    bits64[0] = value;
    hash = Math.imul(hash ^ bits32[0], FNV_PRIME) >>> 0;
    hash = Math.imul(hash ^ bits32[1], FNV_PRIME) >>> 0;
    return hash;
}

function mixInt(hash, value) {
    return Math.imul(hash ^ (value | 0), FNV_PRIME) >>> 0;
}

function mixString(hash, text) {
    for (let i = 0; i < text.length; i++) {
        hash = Math.imul(hash ^ text.charCodeAt(i), FNV_PRIME) >>> 0;
    }
    return hash;
}

function isArrayLike(value) {
    return Array.isArray(value) || (ArrayBuffer.isView(value) && !(value instanceof DataView));
}

function sameArgument(a, b) {
    if (Object.is(a, b)) return true;
    if (!isArrayLike(a) || !isArrayLike(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
        if (!Object.is(a[i], b[i])) return false;
    }
    return true;
}

function sameCommands(a, b) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
        const left = a[i];
        const right = b[i];
        if (left.method !== right.method || left.args.length !== right.args.length) return false;
        for (let j = 0; j < left.args.length; j++) {
            if (!sameArgument(left.args[j], right.args[j])) return false;
        }
    }
    return true;
}

function createShadow(gl) {
    return {
        framebuffer: null,
        program: null,
        vao: null,
        viewport: [0, 0, gl.canvas.width || 0, gl.canvas.height || 0],
        activeUnit: 0,
        textures: new Map(),
        caps: { DEPTH_TEST: false, STENCIL_TEST: false, CULL_FACE: false, BLEND: true, SCISSOR_TEST: false },
        depthFunc: gl.LESS,
        depthMask: true,
        colorMask: [true, true, true, true],
        cullFace: gl.BACK,
        frontFace: gl.CCW,
        blendSrcRGB: gl.ONE,
        blendDstRGB: gl.ONE_MINUS_SRC_ALPHA,
        blendSrcA: gl.ONE,
        blendDstA: gl.ONE_MINUS_SRC_ALPHA,
        blendEqRGB: gl.FUNC_ADD,
        blendEqA: gl.FUNC_ADD,
        clearColor: [0, 0, 0, 0],
        stencilFunc: { front: [gl.ALWAYS, 0, 0xff], back: [gl.ALWAYS, 0, 0xff] },
        stencilMask: { front: 0xff, back: 0xff },
        stencilOp: {
            front: [gl.KEEP, gl.KEEP, gl.KEEP],
            back: [gl.KEEP, gl.KEEP, gl.KEEP],
        },
    };
}

function cloneShadow(shadow) {
    return {
        framebuffer: shadow.framebuffer,
        program: shadow.program,
        vao: shadow.vao,
        viewport: shadow.viewport.slice(),
        activeUnit: shadow.activeUnit,
        textures: new Map(shadow.textures),
        caps: { ...shadow.caps },
        depthFunc: shadow.depthFunc,
        depthMask: shadow.depthMask,
        colorMask: shadow.colorMask.slice(),
        cullFace: shadow.cullFace,
        frontFace: shadow.frontFace,
        blendSrcRGB: shadow.blendSrcRGB,
        blendDstRGB: shadow.blendDstRGB,
        blendSrcA: shadow.blendSrcA,
        blendDstA: shadow.blendDstA,
        blendEqRGB: shadow.blendEqRGB,
        blendEqA: shadow.blendEqA,
        clearColor: shadow.clearColor.slice(),
        stencilFunc: {
            front: shadow.stencilFunc.front.slice(),
            back: shadow.stencilFunc.back.slice(),
        },
        stencilMask: { ...shadow.stencilMask },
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
        for (const name of CAP_NAMES) shadow.caps[name] = gl.isEnabled(gl[name]);
        shadow.depthFunc = gl.getParameter(gl.DEPTH_FUNC);
        shadow.depthMask = gl.getParameter(gl.DEPTH_WRITEMASK);
        const colorMask = gl.getParameter(gl.COLOR_WRITEMASK);
        if (colorMask && colorMask.length === 4) shadow.colorMask = Array.from(colorMask);
        shadow.cullFace = gl.getParameter(gl.CULL_FACE_MODE);
        shadow.frontFace = gl.getParameter(gl.FRONT_FACE);
        const clearColor = gl.getParameter(gl.COLOR_CLEAR_VALUE);
        if (clearColor && clearColor.length === 4) shadow.clearColor = Array.from(clearColor);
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
        this.objectIds = new WeakMap();
        this.nextObjectId = 1;
        this.shadow = readShadow(realGl);
    }

    refId(object) {
        if (!object) return 0;
        const type = typeof object;
        if (type !== 'object' && type !== 'function') {
            return mixString(FNV_OFFSET, String(object)) || 1;
        }
        let id = this.objectIds.get(object);
        if (id === undefined) {
            id = this.nextObjectId++;
            this.objectIds.set(object, id);
        }
        return id;
    }

    getGl() {
        return this.proxy;
    }

    createProxy() {
        const real = this.realGl;
        const self = this;
        return new Proxy(real, {
            get(target, prop, receiver) {
                const value = Reflect.get(target, prop, receiver);
                if (typeof value !== 'function') return value;
                if (OUTPUT_METHODS.has(prop)) {
                    return function (...args) {
                        self.recordOutput(prop, args);
                    };
                }
                if (STATE_METHODS.has(prop)) {
                    return function (...args) {
                        self.applyState(prop, args);
                        return undefined;
                    };
                }
                return function (...args) {
                    return value.apply(target, args);
                };
            },
        });
    }

    ensureSegment() {
        this.segment ??= {
            initialState: cloneShadow(this.shadow),
            commands: [],
            initialStateHash: undefined,
            hasOutput: false,
        };
        return this.segment;
    }

    startSegment() {
        this.segment = null;
    }

    applyState(method, args) {
        this.ensureSegment();
        this.updateShadow(method, args);
        this.pushCommand(method, args);
        return this.realGl[method](...args);
    }

    recordOutput(method, args) {
        const segment = this.ensureSegment();
        segment.hasOutput = true;
        this.pushCommand(method, args);
        // Deliberately not executed here: the draw is replayed once per frame.
    }

    pushCommand(method, args) {
        // Proxy calls supply a fresh rest array. Only array-valued arguments
        // need a snapshot, since callers can change them before replay.
        let snapshot = args;
        for (let i = 0; i < args.length; i++) {
            const arg = args[i];
            if (!isArrayLike(arg)) continue;
            if (snapshot === args) snapshot = args.slice();
            snapshot[i] = typeof arg.slice === 'function' ? arg.slice() : new arg.constructor(arg);
        }
        this.segment.commands.push({ method, args: snapshot });
    }

    getInitialStateHash(frame) {
        frame.initialStateHash ??= this.hashShadow(frame.initialState);
        return frame.initialStateHash;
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
            case 'clearColor':
                shadow.clearColor = [args[0], args[1], args[2], args[3]];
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

    hashShadow(shadow) {
        let hash = FNV_OFFSET;
        hash = mixInt(hash, this.refId(shadow.framebuffer));
        hash = mixInt(hash, this.refId(shadow.program));
        hash = mixInt(hash, this.refId(shadow.vao));
        for (let i = 0; i < shadow.viewport.length; i++) hash = mixNumber(hash, shadow.viewport[i]);
        for (const name of CAP_NAMES) hash = mixInt(hash, shadow.caps[name] ? 1 : 0);
        hash = mixInt(hash, shadow.depthFunc);
        hash = mixInt(hash, shadow.depthMask ? 1 : 0);
        for (let i = 0; i < shadow.colorMask.length; i++) hash = mixInt(hash, shadow.colorMask[i] ? 1 : 0);
        hash = mixInt(hash, shadow.cullFace);
        hash = mixInt(hash, shadow.frontFace);
        hash = mixInt(hash, shadow.blendSrcRGB);
        hash = mixInt(hash, shadow.blendDstRGB);
        hash = mixInt(hash, shadow.blendSrcA);
        hash = mixInt(hash, shadow.blendDstA);
        for (let i = 0; i < shadow.clearColor.length; i++) hash = mixNumber(hash, shadow.clearColor[i]);
        const textures = [...shadow.textures.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
        for (const [key, texture] of textures) {
            hash = mixString(hash, key);
            hash = mixInt(hash, this.refId(texture));
        }
        return hash;
    }

    commit() {
        const segment = this.segment;
        this.segment = null;
        // A segment with state changes but no draws is not a frame. Keeping the
        // previous frame avoids wiping the 3D scene when a script touches GL
        // state outside its draw loop.
        if (!segment || !segment.hasOutput) return false;
        this.lastFrame = segment;
        return true;
    }

    hasNewFrame() {
        const { lastFrame, replayedFrame } = this;
        if (!lastFrame || lastFrame === replayedFrame) return false;
        // The host only needs a comparison when its stage is otherwise clean.
        return !replayedFrame
            || !sameCommands(lastFrame.commands, replayedFrame.commands)
            || this.getInitialStateHash(lastFrame) !== this.getInitialStateHash(replayedFrame);
    }

    replay() {
        const frame = this.lastFrame;
        if (!frame) return false;
        try {
            this.applyShadow(frame.initialState);
            const gl = this.realGl;
            if (!frame.initialState.framebuffer) {
                gl.viewport(0, 0, gl.canvas.width, gl.canvas.height);
            }
            const commands = frame.commands;
            for (let i = 0; i < commands.length; i++) {
                const command = commands[i];
                const fn = gl[command.method];
                if (typeof fn !== 'function') continue;
                fn.apply(gl, command.args);
            }
            this.replayedFrame = frame;
            return true;
        } catch (e) {
            console.error('Vapor3D: failed to replay the 3D frame', e);
            this.lastFrame = null;
            this.replayedFrame = null;
            return false;
        } finally {
            this.restoreHostState();
        }
    }

    applyShadow(shadow) {
        const gl = this.realGl;
        if (shadow.framebuffer !== undefined) gl.bindFramebuffer(gl.FRAMEBUFFER, shadow.framebuffer);
        for (const name of CAP_NAMES) {
            if (shadow.caps[name]) gl.enable(gl[name]);
            else gl.disable(gl[name]);
        }
        gl.depthFunc(shadow.depthFunc);
        gl.depthMask(shadow.depthMask);
        gl.colorMask(shadow.colorMask[0], shadow.colorMask[1], shadow.colorMask[2], shadow.colorMask[3]);
        gl.cullFace(shadow.cullFace);
        gl.frontFace(shadow.frontFace);
        gl.blendFuncSeparate(shadow.blendSrcRGB, shadow.blendDstRGB, shadow.blendSrcA, shadow.blendDstA);
        gl.blendEquationSeparate(shadow.blendEqRGB, shadow.blendEqA);
        gl.clearColor(shadow.clearColor[0], shadow.clearColor[1], shadow.clearColor[2], shadow.clearColor[3]);
        gl.stencilFuncSeparate(gl.FRONT, shadow.stencilFunc.front[0], shadow.stencilFunc.front[1], shadow.stencilFunc.front[2]);
        gl.stencilFuncSeparate(gl.BACK, shadow.stencilFunc.back[0], shadow.stencilFunc.back[1], shadow.stencilFunc.back[2]);
        gl.stencilMaskSeparate(gl.FRONT, shadow.stencilMask.front);
        gl.stencilMaskSeparate(gl.BACK, shadow.stencilMask.back);
        gl.stencilOpSeparate(gl.FRONT, shadow.stencilOp.front[0], shadow.stencilOp.front[1], shadow.stencilOp.front[2]);
        gl.stencilOpSeparate(gl.BACK, shadow.stencilOp.back[0], shadow.stencilOp.back[1], shadow.stencilOp.back[2]);
        gl.activeTexture(gl.TEXTURE0 + shadow.activeUnit);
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
    restoreHostState() {
        const gl = this.realGl;
        try {
            gl.bindFramebuffer(gl.FRAMEBUFFER, null);
            gl.viewport(0, 0, gl.canvas.width, gl.canvas.height);
            gl.disable(gl.DEPTH_TEST);
            gl.disable(gl.STENCIL_TEST);
            gl.disable(gl.CULL_FACE);
            gl.disable(gl.SCISSOR_TEST);
            gl.enable(gl.BLEND);
            gl.blendEquation(gl.FUNC_ADD);
            gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
            gl.colorMask(true, true, true, true);
            gl.depthMask(true);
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
        this.restoreHostState();
        this.segment = null;
        this.lastFrame = null;
        this.replayedFrame = null;
        this.shadow = readShadow(this.realGl);
    }
}
