import { Core, Shader, VAO, Texture2D, TextureCube, Framebuffer, Stencilbuffer, Utils } from '../lib/index.js';
import { SafeArray } from '../lib/Tools/SafeArray.js';
import { installFrameHook } from '../lib/Engine/FrameHook.js';

const MAX_CACHED_MATRICES = 32;
const MAX_MATRIX_TEXT_LENGTH = 2048;

export class EngineHandlers {
    constructor(Scratch, registry) {
        this.vm = Scratch.vm;
        this.runtime = this.vm.runtime || Scratch.runtime;
        this.registry = registry;
        this.core = null;
        this.activeShader = null;
        this.matrixTextCache = new Map();

        this.scene = null;

        // 存储 name -> index 映射，用于 Inspector 查询
        this.shadersMap = new Map();
        this.vaosMap = new Map();
        this.texturesMap = new Map();
        this.fbosMap = new Map();
        this.stencilBuffersMap = new Map();
    }


    tex_getCostumes() {
        try {
            const target = this.vm.runtime.getEditingTarget();
            if (!target || !target.getCostumes) return ["NONE"];
            return target.getCostumes().map(c => c.name);
        } catch (e) {
            return ["NONE"];
        }
    }

    getAllLists() {
        try {
            const stage = this.vm.runtime.getTargetForStage();
            const editingTarget = this.vm.editingTarget || stage;
            const lists = ["NONE"];

            if (editingTarget && editingTarget.variables) {
                Object.values(editingTarget.variables)
                    .filter(v => v.type === 'list')
                    .forEach(v => lists.push(v.name));
            }
            if (stage && stage !== editingTarget && stage.variables) {
                Object.values(stage.variables)
                    .filter(v => v.type === 'list')
                    .forEach(v => {
                        if (!lists.includes(v.name)) lists.push(v.name);
                    });
            }
            return lists;
        } catch (e) {
            return ["NONE"];
        }
    }

    getListVariable(name, util) {
        const target = util?.target || this.vm.editingTarget || this.vm.runtime.getTargetForStage();
        if (!target) return null;
        const key = String(name);
        // Scratch resolves local variables before stage variables, including on clones.
        const byId = target.lookupVariableById?.(key);
        if (byId?.type === 'list') return byId;
        const byName = target.lookupVariableByNameAndType?.(key, 'list');
        return byName?.type === 'list' ? byName : null;
    }

    getListData(name, util) {
        return this.getListVariable(name, util)?.value ?? null;
    }

    _writeList(listVar, values) {
        listVar.value = values;
        listVar._monitorUpToDate = false;
    }

    _getBufferTypeInfo(gl, glType) {
        const map = {
            [gl.FLOAT]: { ArrayType: Float32Array, bytesPerElement: 4 },
            [gl.UNSIGNED_BYTE]: { ArrayType: Uint8Array, bytesPerElement: 1 },
            [gl.BYTE]: { ArrayType: Int8Array, bytesPerElement: 1 },
            [gl.UNSIGNED_SHORT]: { ArrayType: Uint16Array, bytesPerElement: 2 },
            [gl.SHORT]: { ArrayType: Int16Array, bytesPerElement: 2 },
            [gl.UNSIGNED_INT]: { ArrayType: Uint32Array, bytesPerElement: 4 },
            [gl.INT]: { ArrayType: Int32Array, bytesPerElement: 4 },
        };
        return map[glType] || null;
    }
    
    Core_Init() {
        if (this.core) return true;
        const renderer = this.vm.renderer;
        const gl = renderer && (renderer.gl || renderer._gl);
        if (!gl) return false;

        if (typeof WebGL2RenderingContext === 'undefined' || !(gl instanceof WebGL2RenderingContext)) {
            throw new Error(
                'Vapor3D requires a WebGL2 context.',
            );
        }

        this.core = new Core(gl, gl.canvas);
        this.frameHook = installFrameHook(renderer, this.runtime, this.core);
        if (gl.canvas && typeof gl.canvas.addEventListener === 'function') {
            gl.canvas.addEventListener('webglcontextlost', () => {
                try {
                    this.core?.reset();
                } catch (e) {}
            });
        }
        return true;
    }

    Core_ResetAll() {
        this.core?.reset();
        for (const map of [this.shadersMap, this.vaosMap, this.texturesMap, this.fbosMap, this.stencilBuffersMap]) {
            map.clear();
        }
        this.activeShader = null;
        this.matrixTextCache.clear();
        if (this._readbackFbo && this._readbackGl) {
            this._readbackGl.deleteFramebuffer(this._readbackFbo);
        }
        this._readbackFbo = null;
        this._readbackGl = null;
        this.scene?.Scene_DestroyAll();
        this.registry?.clear?.();
    }

    Core_Frame(_, util) {
        if (!this.core) return;
        if (util.stackFrame.frameOpen) {
            // Exit C block: end the explicit frame.
            util.stackFrame.frameOpen = false;
            this.core.endExplicitFrame();
        } else {
            // Enter C block: take over the frame boundary.
            util.stackFrame.frameOpen = true;
            this.core.beginExplicitFrame();
            util.startBranch(1, true);
        }
    }

    Core_SetFrameVar({ NAME, VALUE }) {
        this.core?.recorder.setFrameVariable(NAME, VALUE);
    }
    Core_GetFrameVar({ NAME }) {
        return this.core ? this.core.recorder.getFrameVariable(NAME) : 0;
    }
    Core_GetDelta() {
        return this.core ? this.core.recorder.getRenderDelta() : 0;
    }

    Core_GetCanvasSize({ SIZE }) {
        const c = this.core && this.core.canvas;
        if (!c) return -1;
        return SIZE === "height" ? c.height : c.width;
    }

    // Shader
    Shader_Create({ NAME, VS, FS }) {
        if (!this.core) return -1;
        const shader = new Shader(this.core.gl, VS, FS, NAME);
        if (!shader.program) return -1;
        const index = this.registry.allocate('shaders', shader);
        this.shadersMap.set(NAME, index);
        return index;
    }
    Shader_Use({ INDEX }) {
        const shader = this.registry.get('shaders', INDEX);
        if (!shader) return;
        shader.use();
        this.activeShader = shader;
    }
    Shader_SetMat4({ INDEX, NAME, VAL }, util) {
        const shader = this.registry.get('shaders', INDEX);
        if (!shader) return;

        if (VAL instanceof SafeArray) {
            const input = VAL.underlying;
            if (input?.length === 16) shader.setMat4(NAME, input);
            return;
        }

        // A Scratch list can change between consecutive draws.
        const literal = typeof VAL === 'string' && VAL.startsWith('[');
        const cacheable = literal && VAL.length <= MAX_MATRIX_TEXT_LENGTH;
        let values = cacheable ? this.matrixTextCache.get(VAL) : undefined;
        if (!values) {
            const parsed = Utils.parseInput(VAL, util);
            if (!parsed) return;
            const input = parsed.underlying;
            if (!input) return;
            values = ArrayBuffer.isView(input) ? input : new Float32Array(input);
            if (cacheable && values.length === 16) {
                const cache = this.matrixTextCache;
                if (cache.size >= MAX_CACHED_MATRICES) {
                    cache.delete(cache.keys().next().value);
                }
                cache.set(VAL, values);
            }
        }
        shader.setMat4(NAME, values);
    }
    Shader_SetVec4({ INDEX, NAME, X, Y, Z, W }) {
        const shader = this.registry.get('shaders', INDEX);
        if (!shader) return;
        shader.setVec4(NAME, X, Y, Z, W);
    }
    Shader_SetVec3({ INDEX, NAME, X, Y, Z }) {
        const shader = this.registry.get('shaders', INDEX);
        if (!shader) return;
        shader.setVec3(NAME, X, Y, Z);
    }
    Shader_SetVec2({ INDEX, NAME, X, Y }) {
        const shader = this.registry.get('shaders', INDEX);
        if (!shader) return;
        shader.setVec2(NAME, X, Y);
    }
    Shader_SetFloat({ INDEX, NAME, V }) {
        const shader = this.registry.get('shaders', INDEX);
        if (!shader) return;
        shader.setFloat(NAME, V);
    }
    Shader_SetInt({ INDEX, NAME, V }) {
        const shader = this.registry.get('shaders', INDEX);
        if (!shader) return;
        shader.setInt(NAME, V);
    }
    Shader_SetBool({ INDEX, NAME, V }) {
        const shader = this.registry.get('shaders', INDEX);
        if (!shader) return;
        shader.setInt(NAME, Boolean(Number(V)) ? 1 : 0);
    }
    Shader_SetArray({ INDEX, NAME, LIST, TYPE = "float" }, util) {
        const shader = this.registry.get('shaders', INDEX);
        if (!shader) return;
        const listData = this.getListData(LIST, util);
        if (!listData?.length) return console.warn(`Vapor3D: List "${LIST}" is empty or not found`);
        const numbers = listData.map(Number);
        if (numbers.some(v => !Number.isFinite(v))) return console.error(`Vapor3D: List "${LIST}" contains invalid numbers`);

        const config = {
            float: { kind: 'f', ArrayType: Float32Array },
            int: { kind: 'i', ArrayType: Int32Array },
            uint: { kind: 'ui', ArrayType: Uint32Array },
        }[TYPE];
        if (!config?.ArrayType) return console.error(`Vapor3D: Invalid TYPE="${TYPE}"`);

        const values = config.kind === 'f' ? numbers : numbers.map(v => Math.trunc(v));
        shader.setUniformArray(NAME, new config.ArrayType(values), config.kind);
    }
    Shader_Destroy({ INDEX }) {
        const idx = Number(INDEX);
        const shader = this.registry.get('shaders', idx);
        if (!shader) return;

        if (this.activeShader === shader) {
            this.core?.gl.useProgram(null);
            this.activeShader = null;
        }

        this.registry.dispose('shaders', idx);
        for (const [name, value] of this.shadersMap) if (value === idx) this.shadersMap.delete(name);
    }

    // Framebuffer
    FBO_Create({ NAME }) {
        if (!this.core) return -1;
        const fbo = new Framebuffer(this.core.gl);
        fbo.name = NAME;
        const index = this.registry.allocate('fbos', fbo);
        this.fbosMap.set(NAME, index);
        return index;
    }
    FBO_AttachTexture({ INDEX, TEX, SLOT }) {
        const fbo = this.registry.get('fbos', INDEX);
        const tex = this.registry.get('textures', TEX);
        if (!fbo || !tex) return;
        fbo.attachTexture(tex, SLOT);
    }
    FBO_AttachCubeTexture({ INDEX, TEX, FACE_INDEX, SLOT }) {
        const fbo = this.registry.get('fbos', INDEX);
        const tex = this.registry.get('textures', TEX);
        if (!fbo || !(tex instanceof TextureCube)) return;
        fbo.attachCubeFace(tex, FACE_INDEX, SLOT);
    }
    FBO_Detach({ INDEX, SLOT }) {
        const fbo = this.registry.get('fbos', INDEX);
        if (!fbo) return;
        fbo.detach(SLOT);
    }

    Stencil_Create({ NAME, W, H, FORMAT = 'STENCIL_INDEX8' }) {
        if (!this.core) return -1;
        const sb = new Stencilbuffer(this.core.gl);
        if (!sb.id) return -1;
        sb.name = NAME;
        sb.allocate(W, H, FORMAT);
        const index = this.registry.allocate('stencilBuffers', sb);
        this.stencilBuffersMap.set(NAME, index);
        return index;
    }
    Stencil_Destroy({ INDEX }) {
        const idx = Number(INDEX);
        if (!this.registry.get('stencilBuffers', idx)) return;
        this.registry.dispose('stencilBuffers', idx);
        for (const [name, value] of this.stencilBuffersMap) if (value === idx) this.stencilBuffersMap.delete(name);
    }
    FBO_AttachStencil({ INDEX, STENCIL_INDEX }) {
        const fbo = this.registry.get('fbos', INDEX);
        const stencil = this.registry.get('stencilBuffers', STENCIL_INDEX);
        if (!fbo || !stencil) return;

        const point = this.core.gl[stencil.attachmentPoint];
        this.core.gl.bindFramebuffer(this.core.gl.FRAMEBUFFER, fbo.id);
        this.core.gl.framebufferRenderbuffer(
            this.core.gl.FRAMEBUFFER, point, this.core.gl.RENDERBUFFER, stencil.id
        );
        this.core.gl.bindFramebuffer(this.core.gl.FRAMEBUFFER, null);
    }
    FBO_DetachStencil({ INDEX }) {
        const fbo = this.registry.get('fbos', INDEX);
        if (!fbo) return;
        fbo.detachStencilBuffer();
    }
    FBO_Bind({ INDEX }) {
        if (!this.core) return;
        const { gl } = this.core;
        const fbo = this.registry.get('fbos', INDEX);
        if (fbo) {
            fbo.bind();
        } else {
            Framebuffer.bindScreen(gl);
        }
    }
    FBO_ViewportToSize({ INDEX }) {
        if (!this.core) return;
        if (Number(INDEX) === -1) {
            const { gl, canvas } = this.core;
            gl.viewport(0, 0, canvas.width, canvas.height);
            return;
        }
        const fbo = this.registry.get('fbos', INDEX);
        if (!fbo) return console.warn(`Vapor3D: FBO ${INDEX} not found`);
        if (fbo.width <= 0 || fbo.height <= 0) {
            return console.warn(`Vapor3D: FBO ${INDEX} has no stored resolution`);
        }
        this.core.gl.viewport(0, 0, fbo.width, fbo.height);
    }
    FBO_Destroy({ INDEX }) {
        const idx = Number(INDEX);
        const fbo = this.registry.get('fbos', idx);
        if (!fbo) return;
        this.registry.dispose('fbos', idx);
        for (const [name, value] of this.fbosMap) if (value === idx) this.fbosMap.delete(name);
    }

    // VAO
    VAO_CreateEmpty({ NAME }) {
        if (!this.core) return -1;
        const vao = new VAO(this.core.gl);
        vao.name = NAME;
        const index = this.registry.allocate('vaos', vao);
        this.vaosMap.set(NAME, index);
        return index;
    }
    VAO_AddBuffer({ INDEX, LIST, LOC, SIZE, TYPE = "GL_FLOAT" }, util) {
        const vao = this.registry.get('vaos', INDEX);
        if (!vao) return console.warn(`Vapor3D: VAO ${INDEX} not found`);

        const listData = this.getListData(LIST, util);
        if (!listData?.length) return console.warn(`Vapor3D: List "${LIST}" is empty or not found`);
        if (!Number.isInteger(SIZE) || SIZE < 1) return console.error(`Vapor3D: Invalid SIZE=${SIZE}`);
        if (listData.length % SIZE !== 0) return console.error(`Vapor3D: ${listData.length} items cannot be divided evenly by SIZE=${SIZE}`);

        const typeInfo = Utils.getGLTypeConfig(vao.gl, TYPE);
        if (!typeInfo) return console.error(`Vapor3D: Invalid TYPE="${TYPE}"`);

        const numbers = listData.map(Number);
        if (numbers.some(v => !Number.isFinite(v))) return console.error(`Vapor3D: List "${LIST}" contains invalid numbers`);

        // 范围检查
        if (typeInfo.integer) {
            const bad = numbers.find(v => v < typeInfo.min || v > typeInfo.max);
            if (bad !== undefined) return console.error(`Vapor3D: Value ${bad} out of range for ${TYPE} (${typeInfo.min}..${typeInfo.max})`);
        }

        // 整数类型截断小数
        const values = typeInfo.integer ? numbers.map(v => Math.trunc(v)) : numbers;
        const dataArray = new typeInfo.ArrayType(values);
        const loc = Number(LOC);
        if (!vao.updateBuffer(dataArray, loc)) {
            vao.addBuffer(dataArray, loc, SIZE, typeInfo.glType);
        }
    }

    VAO_UpdateBuffer({ INDEX, LIST, LOC, TYPE = "GL_FLOAT" }, util) {
        const vao = this.registry.get('vaos', INDEX);
        if (!vao) return console.warn(`Vapor3D: VAO ${INDEX} not found`);

        const loc = Number(LOC);
        const rec = vao.vertexAttribs.get(loc);
        if (!rec) return console.warn(`Vapor3D: VAO ${INDEX} has no vertex buffer at location ${loc}`);

        const listData = this.getListData(LIST, util);
        if (!listData?.length) return console.warn(`Vapor3D: List "${LIST}" is empty or not found`);

        const typeInfo = Utils.getGLTypeConfig(vao.gl, TYPE);
        if (!typeInfo) return console.error(`Vapor3D: Invalid TYPE="${TYPE}"`);
        if (typeInfo.glType !== rec.type) {
            return console.error(`Vapor3D: TYPE="${TYPE}" does not match the buffer type at location ${loc}`);
        }
        if (listData.length % rec.size !== 0) {
            return console.error(`Vapor3D: ${listData.length} items cannot be divided evenly by buffer size=${rec.size}`);
        }

        const numbers = listData.map(Number);
        if (numbers.some(v => !Number.isFinite(v))) return console.error(`Vapor3D: List "${LIST}" contains invalid numbers`);

        if (typeInfo.integer) {
            const bad = numbers.find(v => v < typeInfo.min || v > typeInfo.max);
            if (bad !== undefined) return console.error(`Vapor3D: Value ${bad} out of range for ${TYPE} (${typeInfo.min}..${typeInfo.max})`);
        }

        const values = typeInfo.integer ? numbers.map(v => Math.trunc(v)) : numbers;
        const dataArray = new typeInfo.ArrayType(values);
        vao.updateBuffer(dataArray, loc);
    }
    
    VAO_SetIndices({ INDEX, LIST, TYPE = "GL_UNSIGNED_SHORT" }, util) {
        const vao = this.registry.get('vaos', INDEX);
        if (!vao) return console.warn(`Vapor3D: VAO ${INDEX} not found`);

        const listData = this.getListData(LIST, util);
        if (!listData?.length) return console.warn(`Vapor3D: List "${LIST}" is empty or not found`);

        const typeInfo = Utils.getGLTypeConfig(vao.gl, TYPE);
        if (!typeInfo) return console.error(`Vapor3D: Invalid TYPE="${TYPE}"`);

        const numbers = listData.map(Number);
        if (numbers.some(v => !Number.isFinite(v))) return console.error(`Vapor3D: List "${LIST}" contains invalid numbers`);

        if (typeInfo.integer) {
            const bad = numbers.find(v => v < typeInfo.min || v > typeInfo.max);
            if (bad !== undefined) return console.error(`Vapor3D: Value ${bad} out of range for ${TYPE} (${typeInfo.min}..${typeInfo.max})`);
        }

        const values = numbers.map(v => Math.trunc(v));
        const dataArray = new typeInfo.ArrayType(values);
        vao.setIndices(dataArray, typeInfo.glType);
    }
    VAO_WriteBufferToList({ INDEX, LOC, LIST }, util) {
        const vao = this.registry.get('vaos', INDEX);
        if (!vao) return console.warn(`Vapor3D: VAO ${INDEX} not found`);

        const listVar = this.getListVariable(LIST, util);
        if (!listVar) return console.warn(`Vapor3D: List "${LIST}" not found`);

        const loc = Number(LOC);
        const rec = vao.vertexAttribs.get(loc) || vao.instanceAttribs.get(loc);
        if (!rec) return console.warn(`Vapor3D: VAO ${INDEX} has no buffer at location ${loc}`);

        const gl = vao.gl;
        const typeInfo = this._getBufferTypeInfo(gl, rec.type);
        if (!typeInfo) return console.warn(`Vapor3D: Unsupported buffer type 0x${(rec.type ?? 0).toString(16)} at location ${loc}`);

        const dst = new typeInfo.ArrayType(Math.floor(rec.capacity / typeInfo.bytesPerElement));
        const prevBuffer = gl.getParameter(gl.ARRAY_BUFFER_BINDING);
        gl.bindBuffer(gl.ARRAY_BUFFER, rec.vbo);
        gl.getBufferSubData(gl.ARRAY_BUFFER, 0, dst);
        gl.bindBuffer(gl.ARRAY_BUFFER, prevBuffer);
        this._writeList(listVar, dst);
    }
    VAO_CreateScreenQuad({ NAME }) {
        if (!this.core) return -1;
        const vao = VAO.createScreenQuad(this.core.gl);
        vao.name = NAME;
        const index = this.registry.allocate('vaos', vao);
        this.vaosMap.set(NAME, index);
        return index;
    }
    VAO_CreateCube({ NAME }) {
        if (!this.core) return -1;
        const vao = VAO.createCube(this.core.gl);
        vao.name = NAME;
        const index = this.registry.allocate('vaos', vao);
        this.vaosMap.set(NAME, index);
        return index;
    }
    VAO_CreateSphere({ NAME, LAT, LON }) {
        if (!this.core) return -1;
        const vao = VAO.createSphere(this.core.gl, LAT, LON);
        vao.name = NAME;
        const index = this.registry.allocate('vaos', vao);
        this.vaosMap.set(NAME, index);
        return index;
    }
    VAO_Draw({ INDEX, COUNT, MODE }) {
        const vao = this.registry.get('vaos', INDEX);
        if (!vao) return;
        vao.draw(MODE, COUNT);
    }
    // Instance
    VAO_SetInstanceBuffer({ INDEX, LIST, LOC, SIZE, TYPE = "GL_FLOAT", DIVISOR = 1 }, util) {
        const vao = this.registry.get('vaos', INDEX);
        if (!vao) return console.warn(`Vapor3D: VAO ${INDEX} not found`);

        const listData = this.getListData(LIST, util);
        if (!listData?.length) return console.warn(`Vapor3D: List "${LIST}" is empty or not found`);
        if (!Number.isInteger(SIZE) || SIZE < 1) return console.error(`Vapor3D: Invalid SIZE=${SIZE}`);
        if (listData.length % SIZE !== 0) return console.error(`Vapor3D: ${listData.length} items cannot be divided evenly by SIZE=${SIZE}`);

        const typeInfo = Utils.getGLTypeConfig(vao.gl, TYPE);
        if (!typeInfo) return console.error(`Vapor3D: Invalid TYPE="${TYPE}"`);

        const numbers = listData.map(Number);
        if (numbers.some(v => !Number.isFinite(v))) return console.error(`Vapor3D: List "${LIST}" contains invalid numbers`);

        if (typeInfo.integer) {
            const bad = numbers.find(v => v < typeInfo.min || v > typeInfo.max);
            if (bad !== undefined) return console.error(`Vapor3D: Value ${bad} out of range for ${TYPE} (${typeInfo.min}..${typeInfo.max})`);
        }

        const values = typeInfo.integer ? numbers.map(v => Math.trunc(v)) : numbers;
        const dataArray = new typeInfo.ArrayType(values);
        const loc = Number(LOC);
        const divisor = Math.max(0, Math.trunc(Number(DIVISOR) || 0));

        for (const [base, rec] of vao.instanceAttribs) {
            if (rec.isMatrix && loc >= base && loc < base + 4)
                return console.error(`Vapor3D: Location ${loc} is occupied by a mat4 instance buffer`);
        }

        if (!vao.updateInstanceBuffer(dataArray, loc, { size: SIZE, type: typeInfo.glType, divisor })) {
            vao.addInstanceBuffer(dataArray, loc, SIZE, typeInfo.glType, divisor);
        }
    }
    VAO_SetInstanceMatrix4({ INDEX, LIST, LOC }, util) {
        const vao = this.registry.get('vaos', INDEX);
        if (!vao) return console.warn(`Vapor3D: VAO ${INDEX} not found`);

        const listData = this.getListData(LIST, util);
        if (!listData?.length) return console.warn(`Vapor3D: List "${LIST}" is empty or not found`);
        if (listData.length % 16 !== 0)
            return console.error(`Vapor3D: ${listData.length} items cannot be divided evenly by 16 (mat4)`);

        const numbers = listData.map(Number);
        if (numbers.some(v => !Number.isFinite(v))) return console.error(`Vapor3D: List "${LIST}" contains invalid numbers`);

        const data = new Float32Array(numbers);
        const loc = Number(LOC);
        for (let i = 0; i < 4; i++) {
            const rec = vao.instanceAttribs.get(loc + i);
            if (rec && !(i === 0 && rec.isMatrix))
                return console.error(`Vapor3D: Location ${loc + i} is already used by another instance buffer`);
        }
        if (!vao.updateInstanceBuffer(data, loc)) {
            vao.addInstanceMatrix4(data, loc);
        }
    }
    VAO_DrawInstanced({ INDEX, COUNT, MODE, INSTANCES }) {
        const vao = this.registry.get('vaos', INDEX);
        if (!vao) return;
        vao.drawInstanced(MODE, Number(COUNT) || -1, Number(INSTANCES) || -1);
    }

    VAO_Destroy({ INDEX }) {
        const idx = Number(INDEX);
        const vao = this.registry.get('vaos', idx);
        if (!vao) return;
        this.registry.dispose('vaos', idx);
        for (const [name, value] of this.vaosMap) if (value === idx) this.vaosMap.delete(name);
    }

    // Texture
    // Scene 中的贴图也可用这类积木
    Texture_CreateEmpty({ NAME, W, H, FORMAT }) {
        if (!this.core) return -1;
        const conf = Utils.getFormatConfig(this.core.gl, FORMAT);
        const tex = new Texture2D(this.core.gl);
        tex.name = NAME;
        tex.uploadEmpty(W, H, conf.internal, conf.format, conf.type);
        const index = this.registry.allocate('textures', tex);
        this.texturesMap.set(NAME, index);
        return index;
    }
    Texture_CreateEmptyCubemap({ NAME, SIZE, FORMAT }) {
        if (!this.core) return -1;
        const conf = Utils.getFormatConfig(this.core.gl, FORMAT);
        const tex = new TextureCube(this.core.gl);
        tex.name = NAME;
        tex.uploadEmpty(SIZE, conf.internal, conf.format, conf.type);
        const index = this.registry.allocate('textures', tex);
        this.texturesMap.set(NAME, index);
        return index;
    }
    Texture_UpdateFromList({ INDEX, LIST, TYPE }, util) {
        const texture = this.registry.get('textures', INDEX);
        if (!texture) return console.warn(`Vapor3D: Texture ${INDEX} not found`);

        const listData = this.getListData(LIST, util);
        if (!listData?.length) return console.warn(`Vapor3D: List "${LIST}" is empty or not found`);

        const formatInfo = Utils.getFormatConfig(texture.gl, TYPE);
        if (!formatInfo) return console.error(`Vapor3D: Invalid TYPE="${TYPE}"`);

        if (!texture.id || !texture.width || !texture.height)
            return console.error("Vapor3D: Texture is not initialized");
        if (texture.internalFormat !== formatInfo.internal)
            return console.error(`Vapor3D: Texture format mismatch, expected ${TYPE}`);

        const gl = texture.gl;
        const channels = formatInfo.format === gl.RED ? 1
            : formatInfo.format === gl.RG ? 2
            : formatInfo.format === gl.RGB ? 3
            : 4; // RGBA

        const expectedLength = texture.width * texture.height * channels;
        if (listData.length !== expectedLength)
            return console.error(`Vapor3D: Invalid list length, expected ${expectedLength}, got ${listData.length}`);

        const numbers = listData.map(Number);
        if (numbers.some(v => !Number.isFinite(v)))
            return console.error(`Vapor3D: List "${LIST}" contains invalid numbers`);

        // 无符号字节范围检查
        if (formatInfo.arrayType === Uint8Array) {
            const bad = numbers.find(v => !Number.isInteger(v) || v < 0 || v > 255);
            if (bad !== undefined) return console.error(`Vapor3D: Value ${bad} out of range for ${TYPE} (0..255)`);
        }

        // 整数类型截断
        const values = formatInfo.arrayType === Uint8Array ? numbers.map(v => Math.trunc(v)) : numbers;
        const dataArray = new formatInfo.arrayType(values);
        texture.updateFromList(dataArray, formatInfo);
    }
    Texture_WritePixelsToList({ INDEX, LIST }, util) {
        const texture = this.registry.get('textures', INDEX);
        if (!texture) return console.warn(`Vapor3D: Texture ${INDEX} not found`);

        const listVar = this.getListVariable(LIST, util);
        if (!listVar) return console.warn(`Vapor3D: List "${LIST}" not found`);

        if (!texture.id || !texture.width || !texture.height)
            return console.warn(`Vapor3D: Texture ${INDEX} is not initialized`);
        if (texture.target !== texture.gl.TEXTURE_2D)
            return console.warn(`Vapor3D: Texture ${INDEX} readPixels only supports TEXTURE_2D`);

        const gl = texture.gl;
        if (!gl.readPixels || !gl.createFramebuffer)
            return console.warn("Vapor3D: readPixels is not supported by this WebGL context");
        const formatInfo = this._findFormatInfo(gl, texture.internalFormat);
        if (!formatInfo)
            return console.warn(`Vapor3D: Texture ${INDEX} format is not readable (0x${(texture.internalFormat ?? 0).toString(16)})`);

        const channels = formatInfo.format === gl.RED ? 1
            : formatInfo.format === gl.RG ? 2
            : formatInfo.format === gl.RGB ? 3
            : 4;
        const isFloat = formatInfo.type === gl.FLOAT || formatInfo.type === gl.HALF_FLOAT;
        if (!isFloat && formatInfo.type !== gl.UNSIGNED_BYTE)
            return console.warn(`Vapor3D: Texture ${INDEX} format type cannot be read back`);

        const pixels = isFloat
            ? new Float32Array(texture.width * texture.height * channels)
            : new Uint8Array(texture.width * texture.height * channels);
        const prevFbo = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING);

        if (!this._readbackFbo || this._readbackGl !== gl) {
            this._readbackFbo = gl.createFramebuffer();
            this._readbackGl = gl;
        }
        const fbo = this._readbackFbo;
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, fbo);
        gl.framebufferTexture2D(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture.id, 0);
        const readType = formatInfo.type === gl.HALF_FLOAT ? gl.FLOAT : formatInfo.type;
        gl.readPixels(0, 0, texture.width, texture.height, formatInfo.format, readType, pixels);
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, prevFbo);

        this._writeList(listVar, pixels);
    }
    _findFormatInfo(gl, internalFormat) {
        // 支持写回的格式
        for (const key of ["RGB8", "RGBA8", "R16F", "RG16F", "RGB16F", "RGBA16F", "R32F", "RG32F", "RGB32F", "RGBA32F"]) {
            const info = Utils.getFormatConfig(gl, key);
            if (info && info.internal === internalFormat) return info;
        }
        return null;
    }
    Texture_Bind({ INDEX, UNIT }) {
        const tex = this.registry.get('textures', INDEX);
        if (!tex) return;

        const unit = Number(UNIT);
        if (!Number.isInteger(unit) || unit < 0) return;

        tex.bind(unit);
    }
    Texture_BindCube({ INDEX, UNIT }) {
        const tex = this.registry.get('textures', INDEX);
        if (!tex) return;

        const unit = Number(UNIT);
        if (!Number.isInteger(unit) || unit < 0) return;

        tex.bind(unit);
    }
    Texture_SetFilter({ INDEX, MIN_MODE, MAG_MODE }) {
        const tex = this.registry.get('textures', INDEX);
        if (!tex) return;
        tex.setFilter(MIN_MODE, MAG_MODE);
    }
    Texture_SetAnisotropy({ INDEX, LEVEL }) {
        const tex = this.registry.get('textures', INDEX);
        if (!tex) return;
        tex.setAnisotropy(LEVEL);
    }
    Texture_SetWrap({ INDEX, MODE }) {
        const tex = this.registry.get('textures', INDEX);
        if (!tex) return;
        tex.setWrap('S', MODE);
        tex.setWrap('T', MODE);
    }
    Texture_GenerateMipmap({ INDEX }) {
        const tex = this.registry.get('textures', INDEX);
        if (!tex) return;
        tex.generateMipmap();
    }
    Texture_Destroy({ INDEX }) {
        const idx = Number(INDEX);
        const tex = this.registry.get('textures', idx);
        if (!tex) return;
        this.registry.dispose('textures', idx);
        for (const [name, value] of this.texturesMap) if (value === idx) this.texturesMap.delete(name);
    }

    // GL state
    gl_Clear({ BIT }) {
        if (!this.core) return;
        this.core.clear(BIT);
    }
    gl_SetClearColor({ R, G, B, A }) {
        if (!this.core) return;
        this.core.setClearColor(R, G, B, A);
    }
    gl_SetClearDepth({ DEPTH }) {
        if (!this.core) return;
        this.core.setClearDepth(DEPTH);
    }
    gl_SetClearStencil({ STENCIL }) {
        if (!this.core) return;
        this.core.setClearStencil(STENCIL);
    }
    gl_Viewport({ X, Y, WIDTH, HEIGHT }) {
        if (!this.core) return;
        this.core.gl.viewport(X, Y, WIDTH, HEIGHT);
    }
    gl_Scissor({ X, Y, WIDTH, HEIGHT }) {
        if (!this.core) return;
        this.core.scissor(X, Y, WIDTH, HEIGHT);
    }
    gl_Enable({ CAP }) {
        if (!this.core) return;
        this.core.enable(CAP);
    }
    gl_Disable({ CAP }) {
        if (!this.core) return;
        this.core.disable(CAP);
    }
    gl_CullFace({ MODE }) {
        if (!this.core) return;
        this.core.cullFace(MODE);
    }
    gl_FrontFace({ MODE }) {
        if (!this.core) return;
        this.core.frontFace(MODE);
    }
    gl_ColorMask({ R, G, B, A, STATE }) {
        if (!this.core) return;
        const toBool = value => value === true || value === 'true';
        if (STATE !== undefined) {
            const state = toBool(STATE);
            this.core.colorMask(state, state, state, state);
            return;
        }
        this.core.colorMask(toBool(R), toBool(G), toBool(B), toBool(A));
    }
    gl_BlendFuncSeparate({ SRGB, DRGB, SA, DA }) {
        if (!this.core) return;
        this.core.blendFuncSeparate(SRGB, DRGB, SA, DA);
    }
    gl_BlendEquation({ MODE }) {
        if (!this.core) return;
        this.core.blendEquation(MODE);
    }
    gl_BlendEquationSeparate({ RGB, ALPHA }) {
        if (!this.core) return;
        this.core.blendEquationSeparate(RGB, ALPHA);
    }
    gl_BlendColor({ R, G, B, A }) {
        if (!this.core) return;
        this.core.blendColor(R, G, B, A);
    }
    gl_DepthMask({ STATE }) {
        if (!this.core) return;
        this.core.depthMask(STATE === 'true');
    }
    gl_DepthFunc({ FUNC }) {
        if (!this.core) return;
        this.core.depthFunc(FUNC);
    }
    gl_DepthRange({ NEAR, FAR }) {
        if (!this.core) return;
        this.core.depthRange(NEAR, FAR);
    }
    gl_PolygonOffset({ FACTOR, UNITS }) {
        if (!this.core) return;
        this.core.polygonOffset(FACTOR, UNITS);
    }
    gl_StencilMask({ MASK }) {
        if (!this.core) return;
        this.core.stencilMask(parseInt(MASK) || 0xFF);
    }
    gl_StencilOp({ FACE, SF, DF, DP }) {
        if (!this.core) return;
        this.core.stencilOp(FACE, SF, DF, DP);
    }
    gl_StencilFunc({ FACE, FUNC, REF, MASK }) {
        if (!this.core) return;
        this.core.stencilFunc(FACE, FUNC, parseInt(REF) || 0, parseInt(MASK) || 0xFF);
    }
}