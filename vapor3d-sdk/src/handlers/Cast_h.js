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
    async Loader_load_cast({ SCENE_INDEX, NAME, U }) {
        const loader = this._getCastLoader();
        const targetScene = this.registry.get('scenes', SCENE_INDEX);
        if (!loader || !targetScene) return -2;

        try {
            const result = await loader.loadCast(U, NAME);
            if (!result) return -1;

            if (result.container) {
                const index = this.loaderHandlers._attachContainer(result.container, targetScene);
                if (index >= 0) {
                    console.log(`Vapor3D: AssetContainer "${NAME}" plugged into Scene ${SCENE_INDEX}:`, result.container);
                }
                return index;
            }

            for (const index of result.animations) targetScene.addAnimation(index);
            return result.animations[0] ?? -1;
        } catch (e) {
            console.error("Vapor3D: CAST Load Error:", e);
            return -1;
        }
    }
}
