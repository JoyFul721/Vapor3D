import { StageLayers } from '../lib/Engine/StageLayers.js';

export class GandiLayersHandlers {
    constructor(engineHandlers) {
        this.engineHandlers = engineHandlers;
        this.stageLayers = null;
    }

    Layer_Create({ NAME, LEVEL, PRIORITY }) {
        const engine = this.engineHandlers;
        const { renderer, runtime } = engine.vm;
        if (!renderer?.layerManager?.rootFolder) return;
        engine.gl_Init();
        if (!engine.ensureAttached()) return;
        this.stageLayers ??= new StageLayers(renderer, engine.core,
            () => runtime.requestRedraw?.());
        this.stageLayers.create(String(NAME ?? '').trim(), String(LEVEL ?? '').trim(), Number(PRIORITY));
    }

    Layer_SetOrder({ NAME, LEVEL, PRIORITY }) {
        this.stageLayers?.setOrder(String(NAME ?? '').trim(), String(LEVEL ?? '').trim(), Number(PRIORITY));
    }

    Layer_Present({ NAME }) {
        this.stageLayers?.present(String(NAME ?? '').trim());
    }

    Layer_PresentLatest({ NAME }) {
        this.stageLayers?.presentLatest(String(NAME ?? '').trim());
    }

    Layer_PresentIfChanged({ NAME, REVISION }) {
        this.stageLayers?.present(String(NAME ?? '').trim(), String(REVISION ?? ''));
    }

    Layer_NeedsFrame({ NAME, REVISION }) {
        return this.stageLayers?.needsFrame(String(NAME ?? '').trim(), String(REVISION ?? '')) ?? false;
    }

    Layer_PresentRegion({ NAME, X, Y, WIDTH, HEIGHT }) {
        this.stageLayers?.present(String(NAME ?? '').trim(), undefined,
            [Number(X), Number(Y), Number(WIDTH), Number(HEIGHT)]);
    }

    Layer_ShareFrame({ SOURCE, TARGET }) {
        this.stageLayers?.shareFrame(String(SOURCE ?? '').trim(), String(TARGET ?? '').trim());
    }

    Layer_Destroy({ NAME }) {
        this.stageLayers?.destroy(String(NAME ?? '').trim());
    }

    clearLayers() {
        this.stageLayers?.clear();
    }
}
