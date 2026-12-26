import { CommandRecorder } from './CommandRecorder.js';

// Wraps Scratch's own WebGL2 context and routes render calls through the
// recorder, so a frame can be replayed inside the host draw pass.
export class Core {
    constructor(realGl, canvas) {
        this.realGl = realGl;
        this.canvas = canvas;
        this.recorder = new CommandRecorder(realGl);
        this.gl = this.recorder.getGl();

        realGl.getExtension('OES_texture_float_linear');
        realGl.getExtension('OES_texture_half_float_linear');
        realGl.getExtension('EXT_color_buffer_float');
        realGl.getExtension('EXT_texture_filter_anisotropic') ||
        realGl.getExtension('WEBKIT_EXT_texture_filter_anisotropic');
    }

    // Runs inside the host's draw pass, into the host's current render target.
    replay(targetFramebuffer) {
        return this.recorder.replay(targetFramebuffer);
    }

    // Ends the current frame segment.
    present() {
        return this.recorder.commit();
    }

    beginFrame() {
        this.recorder.startSegment();
    }

    beginExplicitFrame() {
        this.recorder.beginExplicitFrame();
    }

    endExplicitFrame() {
        return this.recorder.endExplicitFrame();
    }

    releaseExplicitFrame() {
        this.recorder.releaseExplicitFrame();
    }

    reset() {
        this.recorder.reset();
    }

    destroy() {
        this.recorder.reset();
    }

    // ================= State Management =================
    clear(maskMode) {
        const gl = this.gl;
        const mask = (maskMode === "ALL" || maskMode === undefined)
            ? (gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT)
            : gl[maskMode];
        gl.clear(mask);
    }
    setClearColor(r, g, b, a) { this.gl.clearColor(r, g, b, a); }
    setClearDepth(depth) { this.gl.clearDepth(depth); }
    setClearStencil(stencil) { this.gl.clearStencil(stencil); }
    enable(cap) { this.gl.enable(this.gl[cap]); }
    disable(cap) { this.gl.disable(this.gl[cap]); }
    cullFace(mode) { this.gl.cullFace(this.gl[mode]); }
    frontFace(mode) { this.gl.frontFace(this.gl[mode]); }
    scissor(x, y, w, h) { this.gl.scissor(x, y, w, h); }
    depthMask(state) { this.gl.depthMask(state); }
    depthFunc(func) { this.gl.depthFunc(this.gl[func]); }
    depthRange(near, far) { this.gl.depthRange(near, far); }
    polygonOffset(factor, units) { this.gl.polygonOffset(factor, units); }
    colorMask(r, g, b, a) { this.gl.colorMask(r, g, b, a); }
    blendFuncSeparate(srgb, drgb, sa, da) { this.gl.blendFuncSeparate(this.gl[srgb], this.gl[drgb], this.gl[sa], this.gl[da]); }
    blendEquation(mode) { this.gl.blendEquation(this.gl[mode]); }
    blendEquationSeparate(rgb, alpha) { this.gl.blendEquationSeparate(this.gl[rgb], this.gl[alpha]); }
    blendColor(r, g, b, a) { this.gl.blendColor(r, g, b, a); }
    stencilOp(face, sf, zf, zp) { this.gl.stencilOpSeparate(this.gl[face], this.gl[sf], this.gl[zf], this.gl[zp]); }
    stencilFunc(face, func, ref, mask) { this.gl.stencilFuncSeparate(this.gl[face], this.gl[func], ref, mask); }
    stencilMask(mask) { this.gl.stencilMask(mask); }
}