// /handlers/Loader_h.js

import { TextureLoader } from '../lib/Loader/TextureLoader.js';
import { Loader } from '../lib/Loader/gltf/Loader.js';

export class LoaderHandlers {
    constructor(engineHandlers, sceneHandlers) {
        this.engine = engineHandlers;
        this.sceneHandlers = sceneHandlers;
        this.registry = engineHandlers.registry;
        this._textureLoader = null;
        this._gltfLoader = null;
    }

    _ensureLoaders() {
        if (this._gltfLoader) return;
        const gl = this.engine.core.gl;
        this._textureLoader = new TextureLoader(gl);
        this._gltfLoader = new Loader(gl, this.registry);
    }

    _getTextureLoader() {
        this._ensureLoaders();
        return this._textureLoader;
    }

    _getLoader() {
        this._ensureLoaders();
        return this._gltfLoader;
    }

    _attachContainer(container, targetScene) {
        if (!container?.rootNode) return -1;
        targetScene.addContainer(container.registryIndex);
        return container.registryIndex;
    }

    async Loader_load_glb({ SCENE_INDEX, NAME, U }) {
        const loader = this._getLoader();
        const targetScene = this.registry.get('scenes', SCENE_INDEX);
        if (!loader || !targetScene) return -2;
        
        try {
            const container = await loader.loadGLB(U, NAME);
            const index = this._attachContainer(container, targetScene);
            if (index < 0) return -1;

            console.log(`Vapor3D: AssetContainer "${NAME}" plugged into Scene ${SCENE_INDEX}:`, container);
            return index;
        } catch (e) {
            console.error("Vapor3D: GLB Load Error:", e);
            return -1;
        }
    }

    async Loader_apply_lightmap_metadata({ SCENE_INDEX, CONTAINER_INDEX, JSON }) {
        const loader = this._getLoader();
        const container = this.registry.get('containers', CONTAINER_INDEX);
        if (!loader || !container) return;

        const count = loader.applyLightmapMetadata(container, JSON);
        if (count > 0) {
            console.log(`Vapor3D: Loader applied lightmap metadata to ${count} meshes.`);
        }
    }

    async Loader_load_texture_url({ NAME, U }) {
        const loader = this._getTextureLoader();
        if (!loader) return -1;
        try {
            const tex = await loader.loadTexture(U);
            tex.name = NAME;
            const index = this.registry.allocate('textures', tex);
            this.engine.texturesMap.set(NAME, index);
            return index;
        } catch (e) {
            console.error("Vapor3D: Texture Load Error:", e);
            return -1;
        }
    }

    async Loader_load_texture_costume({ NAME, C }, util) {
        const loader = this._getTextureLoader();
        if (!loader) return -1;
        const costume = util.target.sprite.costumes.find(c => c.name === C);
        if (!costume) return -1;
        try {
            const tex = await loader.loadTextureFromSource(new Blob([costume.asset.data]));
            tex.name = NAME;
            const index = this.registry.allocate('textures', tex);
            this.engine.texturesMap.set(NAME, index);
            return index;
        } catch (e) {
            console.error("Vapor3D: Costume Load Error:", e);
            return -1;
        }
    }

    async Loader_load_ktx_url({ NAME, U }) {
        const loader = this._getTextureLoader();
        if (!loader) return -1;
        try {
            const tex = await loader.loadTextureKTX(U);
            tex.name = NAME;
            const index = this.registry.allocate('textures', tex);
            this.engine.texturesMap.set(NAME, index);
            return index;
        } catch (e) {
            console.error("Vapor3D: KTX Load Error:", e);
            return -1;
        }
    }

    async Loader_load_hdr_url({ NAME, U }) {
        const loader = this._getTextureLoader();
        if (!loader) return -1;
        try {
            const tex = await loader.loadHDRTexture(U);
            tex.name = NAME;
            const index = this.registry.allocate('textures', tex);
            this.engine.texturesMap.set(NAME, index);
            return index;
        } catch (e) {
            console.error("Vapor3D: HDR Load Error:", e);
            return -1;
        }
    }

    async Loader_load_dds_url({ NAME, U }) {
        const loader = this._getTextureLoader();
        if (!loader) return -1;
        try {
            const tex = await loader.loadTextureDDS(U);
            tex.name = NAME;
            const index = this.registry.allocate('textures', tex);
            this.engine.texturesMap.set(NAME, index);
            return index;
        } catch (e) {
            console.error("Vapor3D: DDS Load Error:", e);
            return -1;
        }
    }

    Loader_get_status() {
        const active = [];
        if (this._gltfLoader) active.push("glb");
        return active.length > 0 ? active.join("+") : "idle";
    }
}