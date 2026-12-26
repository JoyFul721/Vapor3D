// Replays the Vapor frame inside Scratch's draw pass: after the stage clear,
// before sprites, so the 3D scene sits underneath them.
const HOOK_KEY = '__vapor3d_frame_hook__';

export function installFrameHook(renderer, runtime, core) {
    if (!renderer || typeof renderer.draw !== 'function' || typeof renderer._drawThese !== 'function' || !core) {
        return null;
    }
    if (renderer[HOOK_KEY]) return renderer[HOOK_KEY];
    if (!Array.isArray(renderer._drawList) || !renderer._projection) {
        console.warn('Vapor3D: renderer internals not found; 3D frames will not be composited.');
    }

    const originalDraw = renderer.draw;
    const originalDrawThese = renderer._drawThese;

    let drawDepth = 0;
    let replayedInDraw = false;
    const depthReady = new WeakSet();

    // Touching, silhouette and stamp passes use another draw list or projection.
    function isMainPass(rendererInstance, drawables, projection) {
        return drawables === rendererInstance._drawList
            && projection === rendererInstance._projection;
    }

    // Gandi draws the stage into an offscreen framebuffer before its
    // post-processing and sprite passes, so Vapor must render into whatever
    // target the host is drawing into. That keeps Vapor under the sprites and
    // inside the post-processing chain.
    function resolveTarget(rendererInstance) {
        const gl = rendererInstance.gl || rendererInstance._gl;
        if (!gl || typeof gl.getParameter !== 'function') return null;
        let target = null;
        try {
            target = gl.getParameter(gl.FRAMEBUFFER_BINDING) || null;
        } catch (e) {
            return null;
        }
        if (target) ensureDepth(gl, rendererInstance, target);
        return target;
    }

    // Vapor scenes rely on depth/stencil; host FBOs (like Gandi's stage FBO)
    // may only have a color attachment. Attach one once per framebuffer object.
    function ensureDepth(gl, rendererInstance, framebuffer) {
        if (depthReady.has(framebuffer)) return;
        depthReady.add(framebuffer);
        // gandi3 makes `fbo` a getter with side effects (marks the scene texture
        // as read, which disables its direct-draw path); only read plain fields.
        const fbo = rendererInstance._fbo || readOwnFbo(rendererInstance);
        const own = fbo && fbo.framebuffer === framebuffer;
        const width = (own && fbo.width) || gl.canvas?.width || 1;
        const height = (own && fbo.height) || gl.canvas?.height || 1;
        try {
            const prevFb = gl.getParameter(gl.FRAMEBUFFER_BINDING);
            gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
            const type = gl.getFramebufferAttachmentParameter(
                gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.FRAMEBUFFER_ATTACHMENT_OBJECT_TYPE);
            if (type === gl.NONE) {
                const rb = gl.createRenderbuffer();
                gl.bindRenderbuffer(gl.RENDERBUFFER, rb);
                gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH24_STENCIL8, width, height);
                gl.framebufferRenderbuffer(
                    gl.FRAMEBUFFER, gl.DEPTH_STENCIL_ATTACHMENT, gl.RENDERBUFFER, rb);
                gl.bindRenderbuffer(gl.RENDERBUFFER, null);
            }
            gl.bindFramebuffer(gl.FRAMEBUFFER, prevFb);
        } catch (e) {
            // Leave the host framebuffer as it was.
        }
    }

    function readOwnFbo(rendererInstance) {
        const desc = Object.getOwnPropertyDescriptor(rendererInstance, 'fbo');
        return desc && Object.prototype.hasOwnProperty.call(desc, 'value') ? desc.value : null;
    }

    function hookedDraw(...args) {
        // Commit the last VM step before the draw pass reads it, unless a C
        // block owns the boundary.
        try {
            if (!core.recorder.inExplicitFrame) core.recorder.commit();
        } catch (e) {
            // never break the host renderer
        }
        // Scratch skips draw() unless dirty.
        this.dirty = true;
        try {
            core.recorder.noteRenderFrame();
        } catch (e) {}
        replayedInDraw = false;
        drawDepth++;
        try {
            return originalDraw.apply(this, args);
        } finally {
            drawDepth--;
        }
    }

    function hookedDrawThese(drawables, drawMode, projection, opts) {
        if (isMainPass(this, drawables, projection)) {
            // Gandi splits one draw into an offscreen pass and a screen pass;
            // replay once per draw, before the first pass draws its sprites.
            if (drawDepth === 0 || !replayedInDraw) {
                replayedInDraw = true;
                try {
                    core.replay(resolveTarget(this));
                } catch (e) {
                    console.error('Vapor3D: frame injection failed', e);
                }
            }
        }
        return originalDrawThese.call(this, drawables, drawMode, projection, opts);
    }

    renderer.draw = hookedDraw;
    renderer._drawThese = hookedDrawThese;

    const onBeforeExecute = () => {
        try {
            // Protection never outlives a VM step.
            core.recorder.startSegment();
        } catch (e) {}
    };
    const onAfterExecute = () => {
        try {
            // Drop stale C block protection; always produce a frame.
            if (core.recorder.inExplicitFrame) core.recorder.releaseExplicitFrame();
            core.recorder.commit();
            core.recorder.restoreHostState();
        } catch (e) {}
    };

    const canListen = runtime && typeof runtime.on === 'function';
    if (canListen) {
        runtime.on('BEFORE_EXECUTE', onBeforeExecute);
        runtime.on('AFTER_EXECUTE', onAfterExecute);
    }

    const hook = {
        dispose() {
            if (renderer.draw === hookedDraw) delete renderer.draw;
            if (renderer._drawThese === hookedDrawThese) delete renderer._drawThese;
            if (canListen && typeof runtime.off === 'function') {
                runtime.off('BEFORE_EXECUTE', onBeforeExecute);
                runtime.off('AFTER_EXECUTE', onAfterExecute);
            }
            delete renderer[HOOK_KEY];
        },
    };

    renderer[HOOK_KEY] = hook;
    return hook;
}

export function uninstallFrameHook(renderer) {
    const hook = renderer && renderer[HOOK_KEY];
    if (hook) hook.dispose();
}
