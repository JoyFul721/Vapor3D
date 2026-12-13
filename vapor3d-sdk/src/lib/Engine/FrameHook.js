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

    // Touching, silhouette and stamp passes use another draw list or projection.
    function isMainPass(rendererInstance, drawables, projection) {
        return drawables === rendererInstance._drawList
            && projection === rendererInstance._projection;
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
        return originalDraw.apply(this, args);
    }

    function hookedDrawThese(drawables, drawMode, projection, opts) {
        // Gandi's first stage pass ends at its post-processing boundary and
        // draws to an offscreen target. Replay in the final screen pass.
        const gandiOffscreenPass = this._gandiShaderManager?.isSupported &&
            opts?.endIndex !== undefined && opts?.startIndex === undefined;
        if (!gandiOffscreenPass && isMainPass(this, drawables, projection)) {
            try {
                // Replay every draw so the frame persists.
                core.replay();
            } catch (e) {
                console.error('Vapor3D: frame injection failed', e);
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
