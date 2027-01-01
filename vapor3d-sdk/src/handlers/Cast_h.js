// /handlers/Cast_h.js

import { CastLoader } from "../lib/Loader/cast/CastLoader.js";

export class CastHandlers {
    constructor(loaderHandlers) {
        this.loaderHandlers = loaderHandlers;
        this.engine = loaderHandlers.engine;
        this.registry = loaderHandlers.registry;
        this._castLoader = null;
    }

    _getCastLoader() {
        if (!this._castLoader) {
            this._castLoader = new CastLoader(this.engine.core.gl, this.registry);
        }
        return this._castLoader;
    }
    /**
     * 含 modl 的 cast -> 构建 Container 并挂到 Scene，返回 Container Index
     * 只有 anim 的 cast -> 动画独立注册到 Scene，返回第一个动画的 Registry Index
     */
    Loader_LoadCAST({ SCENE_INDEX, NAME, U }) {
        return this.loaderHandlers._startJob("container", NAME, async (job) => {
            const loader = this._getCastLoader();
            const targetScene = this.registry.get('scenes', SCENE_INDEX);
            if (!loader || !targetScene) throw new Error("Invalid loader or scene");

            job.phase = "fetch";
            const result = await loader.loadCast(U, NAME);
            if (!result) throw new Error("Failed to load CAST");

            job.phase = "assemble";
            job.percent = 90;

            if (result.container) {
                const index = this.loaderHandlers._attachContainer(result.container, targetScene);
                if (index < 0) throw new Error("Failed to attach container");
                console.log(`Vapor3D: AssetContainer "${NAME}" plugged into Scene ${SCENE_INDEX}:`, result.container);
                return index;
            }

            // animation-only
            for (const index of result.animations) targetScene.addAnimation(index);
            return result.animations[0] ?? -1;
        });
    }
}
