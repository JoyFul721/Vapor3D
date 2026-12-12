import { EngineBlocks, EngineMenus } from "./blocks/Engine_b.js";
import { GandiLayersBlocks } from "./blocks/GandiLayers_b.js";
import { SceneBlocks } from "./blocks/Scene_b.js";
import { LoaderBlocks } from "./blocks/Loader_b.js";
import { Math3DBlocks } from "./blocks/Math3D_b.js";
import { CubeCameraBlocks } from "./blocks/CubeCamera_b.js";
import { TextBlocks } from "./blocks/Text_b.js";
import { TimelineBlocks } from "./blocks/Timeline_b.js";
import { InspectorBlocks } from "./blocks/Inspector_b.js";

import { EngineHandlers } from "./handlers/Engine_h.js";
import { GandiLayersHandlers } from "./handlers/GandiLayers_h.js";
import { SceneHandlers } from "./handlers/Scene_h.js";
import { LoaderHandlers } from "./handlers/Loader_h.js";
import { Math3DHandlers } from "./handlers/Math3D_h.js";
import { CubeCameraHandlers } from "./handlers/CubeCamera_h.js";
import { TextHandlers } from "./handlers/Text_h.js";
import { TimelineHandlers } from "./handlers/Timeline_h.js";
import { InspectorHandlers } from "./handlers/Inspector_h.js";

import { CompilerPatcher } from "./compiler/Patcher.js";

import { Registry } from "./lib/Registry/Registry.js";
import { Math3D } from "./lib/index.js";
import { SafeArray } from "./lib/Tools/SafeArray.js";

import { VAPOR3D_VERSION } from "./version.js";

// import { CastBlocks } from "./blocks/Loader_b.js";
// import { CastHandlers } from "./handlers/Cast_h.js";

// 取消上面两行注释后改为 [...LoaderBlocks, ...CastBlocks] 以启用扩展性 cast Loader
const EnabledLoaderBlocks = LoaderBlocks;

(function (Scratch) {
    "use strict";

    // in general times you should never disable it
    const enableCompiler = true;

    console.log(`Vapor3D v${VAPOR3D_VERSION}`);

    if (!Scratch.extensions.unsandboxed)
        throw new Error("Vapor3D must run unsandboxed");

    const vm = Scratch.vm;
    const runtime = vm.runtime || Scratch.runtime;
    const Cast = Scratch.Cast;

    // For CCW

    if (vm && !vm.renderer && runtime.renderer) {
        console.log("Vapor3D CCW Environment Detected. Applying Shims...");

        vm.renderer = runtime.renderer;

        if (!vm.renderer.canvas) {
            Object.defineProperty(vm.renderer, "canvas", {
                get: function () {
                    return (
                        this._gl?.canvas ||
                        runtime._gl?.canvas ||
                        globalThis.document?.querySelector("canvas")
                    );
                },
                enumerable: true,
                configurable: true,
            });
        }
    } else {
        console.log("Vapor3D Standard TurboWarp Environment Detected.");
    }

    // 对于 ccw：从vm.runtime.renderer._gl.canvas  提前到  vm.renderer.canvas

    class Vapor3DExtension {
        constructor() {
            const registry = new Registry();
            this.engineHandlers = new EngineHandlers(Scratch, registry);
            this.gandiLayersHandlers = new GandiLayersHandlers(this.engineHandlers);
            this.sceneHandlers = new SceneHandlers(
                this.engineHandlers,
                registry,
            );
            this.loaderHandlers = new LoaderHandlers(
                this.engineHandlers,
                this.sceneHandlers,
                registry,
            );
            // this.castHandlers = new CastHandlers(this.loaderHandlers);
            this.mathHandlers = new Math3DHandlers();
            this.cubeCameraHandlers = new CubeCameraHandlers();
            this.textHandlers = new TextHandlers(
                this.engineHandlers,
                Cast,
                registry,
            );
            this.timelineHandlers = new TimelineHandlers(registry);
            this.inspectorHandlers = new InspectorHandlers(
                this.engineHandlers,
                this.sceneHandlers,
                this.timelineHandlers,
                registry,
            );

            if (enableCompiler) {
                try {
                    const compilerPatcher = new CompilerPatcher(
                        runtime,
                        // this function maybe broken in the later version of TurboWarp
                        // be careful to check if this is available.
                        Scratch.vm.exports.i_will_not_ask_for_help_when_these_break(),
                    );

                    compilerPatcher.inject("Math3D", Math3D);
                    compilerPatcher.inject("SafeArray", SafeArray);
                    compilerPatcher.inject("Vec3", (target, input) => {
                        if (input instanceof SafeArray) return input.underlying;

                        if (
                            typeof input === "string" &&
                            input.startsWith("[")
                        ) {
                            const array = SafeArray.createWithString(input);
                            return array ? array.underlying : Math3D.vec3_zerod;
                        }

                        const list = target.lookupVariableByNameAndType(
                            input,
                            "list",
                        );
                        return list
                            ? list.value.map(Number)
                            : Math3D.vec3_zerod;
                    });
                    compilerPatcher.inject("Mat4", (target, input) => {
                        if (input instanceof SafeArray) return input.underlying;

                        if (
                            typeof input === "string" &&
                            input.startsWith("[")
                        ) {
                            const array = SafeArray.createWithString(input);
                            return array
                                ? array.underlying
                                : Math3D.mat4_identity;
                        }

                        const list = target.lookupVariableByNameAndType(
                            input,
                            "list",
                        );
                        return list
                            ? list.value.map(Number)
                            : Math3D.mat4_identity;
                    });
                    compilerPatcher.inject("TRS", (target, input) => {
                        if (input instanceof SafeArray) return input.underlying;

                        if (
                            typeof input === "string" &&
                            input.startsWith("[")
                        ) {
                            const array = SafeArray.createWithString(input);
                            return array
                                ? array.underlying
                                : Math3D.trs_default;
                        }

                        const list = target.lookupVariableByNameAndType(
                            input,
                            "list",
                        );
                        return list
                            ? list.value.map(Number)
                            : Math3D.trs_default;
                    });

                    compilerPatcher.addBlocks(Math3DBlocks);

                    // inject our opcodes to the compiler
                    compilerPatcher.monkeyPatch();

                    console.log("Vapor3D: successfully patch compiler!");
                } catch (e) {
                    console.error("Vapor3D:", e);
                }
            } else {
                console.warn("Vapor3D: compiler support is disabled");
            }

            runtime.on("PROJECT_STOP_ALL", () => {
                console.log(
                    "Vapor3D: Project stopped. releasing all resources...",
                );

                this.sceneHandlers.Scene_DestroyAll();
                this.gl_ResetResources();

                /*
                if (this.engineHandlers.core) {
                    const gl = this.engineHandlers.core.gl;
                    gl.clearColor(0, 0, 0, 0);
                    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
                }
                */
            });

            // 绑定所有 Handler 方法到扩展实例
            const bindMethods = (instance) => {
                const proto = Object.getPrototypeOf(instance);
                Object.getOwnPropertyNames(proto).forEach((method) => {
                    if (
                        method !== "constructor" &&
                        typeof instance[method] === "function"
                    ) {
                        this[method] = instance[method].bind(instance);
                    }
                });
            };

            bindMethods(this.engineHandlers);
            bindMethods(this.gandiLayersHandlers);
            bindMethods(this.sceneHandlers);
            bindMethods(this.loaderHandlers);
            // bindMethods(this.castHandlers);
            bindMethods(this.inspectorHandlers);
            bindMethods(this.mathHandlers);
            bindMethods(this.cubeCameraHandlers);
            bindMethods(this.textHandlers);
            bindMethods(this.timelineHandlers);

            this.gl_ResetResources = () => {
                this.gandiLayersHandlers.clearLayers();
                this.engineHandlers.gl_ResetResources();
            };
        }

        getInfo() {
            return {
                id: "vapor3D",
                name: "Vapor 3D",
                color1: "#2f2f36",
                color2: "#2f2f36",
                hideFromPalette: true,
                // Labels and separators are only needed by the custom category
                // XML below. The host treats them as blocks and passes their
                // undefined text through xmlEscape, which breaks strict hosts.
                blocks: [
                    ...InspectorBlocks,
                    "---",
                    ...EngineBlocks,
                    "---",
                    ...GandiLayersBlocks,
                    "---",
                    ...SceneBlocks,
                    "---",
                    ...TimelineBlocks,
                    "---",
                    ...EnabledLoaderBlocks,
                    "---",
                    ...Math3DBlocks,
                    "---",
                    ...CubeCameraBlocks,
                    "---",
                    ...TextBlocks,
                ].filter(block => block && typeof block === 'object' && block.opcode),
                menus: {
                    ...EngineMenus,
                },
            };
        }
    }


    // 包映射，侧边栏分类注入
    const originalGetBlocksXML = vm.runtime.getBlocksXML;
    const escapeXML = value => String(value ?? '').replace(/[&<>"]/g, ch => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;'
    }[ch]));

    vm.runtime.getBlocksXML = function (target) {
        let res;
        try {
            res = originalGetBlocksXML.call(this, target);
        } catch (e) {
            console.warn('Vapor3D: failed to read the host block XML', e);
            return [];
        }

        if (!Array.isArray(res)) return res;

        // 注入失败时回退到 res
        try {
            if (!this._blockInfo || !Array.isArray(this._blockInfo)) return res;

            const ext = this._blockInfo.find(
                (info) => info && info.id === "vapor3D",
            );

            if (!ext || !Array.isArray(ext.blocks)) return res;

            const allBlocks = ext.blocks;

            // 定义子类别映射
            const groupDefinitions = [
                { name: "Inspector",  data: InspectorBlocks,  color: "#2f2f36", secondary: "#1e1e24" },
                { name: "Engine",     data: EngineBlocks,     color: "#2f2f36", secondary: "#1e1e24" },
                { name: "Gandi Layers", data: GandiLayersBlocks, color: "#2f2f36", secondary: "#1e1e24" },
                { name: "Scene",      data: SceneBlocks,      color: "#2f2f36", secondary: "#1e1e24" },
                { name: "Timeline",   data: TimelineBlocks,   color: "#2f2f36", secondary: "#1e1e24" },
                { name: "Loader",     data: EnabledLoaderBlocks, color: "#2f2f36", secondary: "#1e1e24" },
                { name: "CubeCamera", data: CubeCameraBlocks, color: "#2f2f36", secondary: "#1e1e24" },
                { name: "Math",       data: Math3DBlocks,     color: "#2f2f36", secondary: "#1e1e24" },
                { name: "Text",       data: TextBlocks,       color: "#2f2f36", secondary: "#1e1e24" },
            ];

            // temp
            const newCategories = [];

            // 构建每个子类别的 XML
            groupDefinitions.forEach((group) => {
                const groupXml = group.data
                    .map((def) => {
                        if (def === "---") return '<sep gap="36"/>';
                        if (
                            typeof def === "object" &&
                            def.blockType === "label"
                        ) {
                            return `<label text="${escapeXML(def.text)}"/>`;
                        }
                        if (def.opcode) {
                            const b = allBlocks.find(
                                (ab) =>
                                    ab &&
                                    ab.info &&
                                    ab.info.opcode === def.opcode,
                            );
                            if (!b) return "";
                            return b.xml || "";
                        }
                        return "";
                    })
                    .join("");

                if (groupXml) {
                    const categoryId = `v3d_cat_${group.name.toLowerCase().replaceAll(" ", "_")}`;
                    newCategories.push({
                        id: categoryId,
                        xml: `<category name="${escapeXML(group.name)}" id="${categoryId}" colour="${escapeXML(group.color)}" secondaryColour="${escapeXML(group.secondary)}">${groupXml}</category>`,
                    });
                }
            });

            if (newCategories.length === 0) return res;

            const result = res.map((item) => {
                if (item && item.id === "vapor3D") {
                    // 保留 Vapor 3D 的名字，但清空其内部积木
                    // 占位符，防止 ccw 发布检查时报错
                    return {
                        id: "vapor3D",
                        xml: `<category name="Vapor 3D" id="vapor3D" colour="#2f2f36" secondaryColour="#2f2f36"></category>`,
                    };
                }
                return item;
            });

            if (!result.some((item) => item && item.id === "vapor3D")) {
                return res;
            }

            return result.concat(newCategories);
        } catch (e) {
            return res;
        }
    };

    Scratch.extensions.register(new Vapor3DExtension());
})(Scratch);
