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
        this.jobs = {};
        this._jobSeq = 0;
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

    // start a background job and return its id
    _startJob(type, name, runner) {
        const id = this._jobSeq++;
        const job = {
            id,
            type,
            state: "loading",
            phase: "fetch",
            percent: 0,
            resultIndex: -1,
            error: "",
            name: name ?? ""
        };
        this.jobs[id] = job;

        (async () => {
            try {
                const resultIndex = await runner(job);
                job.resultIndex = resultIndex;
                job.percent = 100;
                job.phase = "assemble";
                job.state = "done";
            } catch (e) {
                let msg = String(e?.message ?? e);
                if (!msg.startsWith("Vapor3D")) msg = `Vapor3D: ${msg}`;
                job.state = "error";
                job.error = msg;
                console.error(`Vapor3D: Job ${id} (${name}) failed:`, e);
            }
        })();

        return id;
    }

    Loader_LoadGLB({ SCENE_INDEX, NAME, U }) {
        return this._startJob("container", NAME, async (job) => {
            const loader = this._getLoader();
            const targetScene = this.registry.get('scenes', SCENE_INDEX);
            if (!loader || !targetScene) throw new Error("Invalid loader or scene");

            const container = await loader.loadGLB(U, NAME, {
                onProgress: (f) => {
                    job.percent = Math.max(job.percent, Math.round(f * 70));
                },
                onPhase: (phase) => {
                    job.phase = phase;
                    if (phase === "parse") job.percent = Math.max(job.percent, 70);
                    else if (phase === "assemble") job.percent = Math.max(job.percent, 90);
                }
            });

            const index = this._attachContainer(container, targetScene);
            if (index < 0) throw new Error("Failed to attach container");

            console.log(`Vapor3D: AssetContainer "${NAME}" plugged into Scene ${SCENE_INDEX}:`, container);
            return index;
        });
    }

    async Loader_ApplyLightmapMeta({ SCENE_INDEX, CONTAINER_INDEX, JSON }) {
        const loader = this._getLoader();
        const container = this.registry.get('containers', CONTAINER_INDEX);
        if (!loader || !container) return;

        const count = loader.applyLightmapMetadata(container, JSON);
        if (count > 0) {
            console.log(`Vapor3D: Loader applied lightmap metadata to ${count} meshes.`);
        }
    }

    Loader_LoadTextureFromURL({ NAME, U }) {
        return this._startJob("texture", NAME, async (job) => {
            const loader = this._getTextureLoader();
            if (!loader) throw new Error("TextureLoader unavailable");
            const tex = await loader.loadTexture(U);
            job.phase = "assemble";
            job.percent = 90;
            tex.name = NAME;
            const index = this.registry.allocate('textures', tex);
            this.engine.texturesMap.set(NAME, index);
            return index;
        });
    }

    Loader_LoadTextureFromCostume({ NAME, C }, util) {
        // 同步读取 costume
        const costume = util.target.sprite.costumes.find(c => c.name === C);
        return this._startJob("texture", NAME, async (job) => {
            if (!costume) throw new Error(`Costume not found: ${C}`);
            const loader = this._getTextureLoader();
            if (!loader) throw new Error("TextureLoader unavailable");
            const tex = await loader.loadTextureFromSource(new Blob([costume.asset.data]));
            job.phase = "assemble";
            job.percent = 90;
            tex.name = NAME;
            const index = this.registry.allocate('textures', tex);
            this.engine.texturesMap.set(NAME, index);
            return index;
        });
    }

    Loader_LoadKTX({ NAME, U }) {
        return this._startJob("texture", NAME, async (job) => {
            const loader = this._getTextureLoader();
            if (!loader) throw new Error("TextureLoader unavailable");
            const tex = await loader.loadTextureKTX(U);
            job.phase = "assemble";
            job.percent = 90;
            tex.name = NAME;
            const index = this.registry.allocate('textures', tex);
            this.engine.texturesMap.set(NAME, index);
            return index;
        });
    }

    Loader_LoadHDR({ NAME, U }) {
        return this._startJob("texture", NAME, async (job) => {
            const loader = this._getTextureLoader();
            if (!loader) throw new Error("TextureLoader unavailable");
            const tex = await loader.loadHDRTexture(U);
            job.phase = "assemble";
            job.percent = 90;
            tex.name = NAME;
            const index = this.registry.allocate('textures', tex);
            this.engine.texturesMap.set(NAME, index);
            return index;
        });
    }

    Loader_LoadDDS({ NAME, U }) {
        return this._startJob("texture", NAME, async (job) => {
            const loader = this._getTextureLoader();
            if (!loader) throw new Error("TextureLoader unavailable");
            const tex = await loader.loadTextureDDS(U);
            job.phase = "assemble";
            job.percent = 90;
            tex.name = NAME;
            const index = this.registry.allocate('textures', tex);
            this.engine.texturesMap.set(NAME, index);
            return index;
        });
    }

    // Jobs
    Loader_JobGet({ ID, ATTR }) {
        const job = this.jobs[ID];
        if (!job) return (ATTR === "percent" || ATTR === "result") ? -1 : "";
        switch (ATTR) {
            case "state":   return job.state;
            case "phase":   return job.phase;
            case "percent": return job.percent;
            case "result":  return job.resultIndex;
            case "error":   return job.error;
            case "type":    return job.type;
            case "name":    return job.name;
            default:        return "";
        }
    }

    Loader_JobClear() {
        for (const id in this.jobs) {
            if (this.jobs[id].state !== "loading") delete this.jobs[id];
        }
    }

    Loader_ResetJobs() {
        this.jobs = {};
        this._jobSeq = 0;
    }

    Loader_get_status() {
        const active = Object.values(this.jobs).filter(j => j.state === "loading").length;
        if (active > 0) return `loading:${active}`;
        return "idle";
    }
}