export const GlbBlocks = [
    { blockType: "label", text: "GLB" },
    {
        opcode: "Loader_LoadGLB",
        blockType: "reporter",
        text: "Loader.loadGLB [U] to Scene [SCENE_INDEX] as [NAME]",
        arguments: {
            U: { type: "string", defaultValue: "https://cdn.jsdelivr.net/gh/KhronosGroup/glTF-Sample-Assets@main/Models/WaterBottle/glTF-Binary/WaterBottle.glb" },
            SCENE_INDEX: { type: "number", defaultValue: 0 },
            NAME: { type: "string", defaultValue: "sample" }
        }
    },

];

// CAST 扩展积木
export const CastBlocks = [
    { blockType: "label", text: "CAST" },
    {
        opcode: "Loader_LoadCAST",
        blockType: "reporter",
        text: "Loader.loadCAST [U] to Scene [SCENE_INDEX] as [NAME]",
        arguments: {
            U: { type: "string", defaultValue: "https://example.com/model.cast" },
            SCENE_INDEX: { type: "number", defaultValue: 0 },
            NAME: { type: "string", defaultValue: "sample" }
        }
    },
];

export const TextureBlocks = [
    { blockType: "label", text: "Texture" },
    {
        opcode: "Loader_LoadTextureFromURL",
        blockType: "reporter",
        text: "Loader.loadTextureFromURL [U] [NAME]",
        arguments: {
            U: { type: "string", defaultValue: "https://example.com/texture.png" },
            NAME: { type: "string", defaultValue: "texURL1" }
        }
    },
    {
        opcode: "Loader_LoadTextureFromCostume",
        blockType: "reporter",
        text: "Loader.loadTextureFromCostume [C] [NAME]",
        arguments: {
            C: { type: "string", menu: "costumeMenu" },
            NAME: { type: "string", defaultValue: "texCostume1" }
        }
    },
    {
        opcode: "Loader_LoadKTX",
        blockType: "reporter",
        text: "Loader.loadKTX [U] [NAME]",
        arguments: {
            U: { type: "string", defaultValue: "https://example.com/env.ktx" },
            NAME: { type: "string", defaultValue: "envMap1" }
        }
    },
    {
        opcode: "Loader_LoadHDR",
        blockType: "reporter",
        text: "Loader.loadHDR [U] [NAME]",
        arguments: {
            U: { type: "string", defaultValue: "https://example.com/env.hdr" },
            NAME: { type: "string", defaultValue: "lightmap1" }
        }
    },

    {
        opcode: "Loader_LoadDDS",
        blockType: "reporter",
        text: "Loader.loadDDS [U] [NAME]",
        arguments: {
            U: { type: "string", defaultValue: "https://example.com/texture.dds" },
            NAME: { type: "string", defaultValue: "texDDS1" }
        }
    },

];

export const LightmapBlocks = [
    { blockType: "label", text: "Lightmap Data" },
    {
        opcode: "Loader_ApplyLightmapMeta",
        blockType: "command",
        text: "Loader.applyLightmapMeta [JSON] to Container [CONTAINER_INDEX]",
        arguments: {
            JSON: { type: "string", defaultValue: '{"items":[]}' },
            CONTAINER_INDEX: { type: "number", defaultValue: 0 }
        }
    },
];

export const JobBlocks = [
    { blockType: "label", text: "Job" },
    {
        opcode: "Loader_JobGet",
        blockType: "reporter",
        text: "Job [ID] [ATTR]",
        arguments: {
            ID: { type: "number", defaultValue: 0 },
            ATTR: { type: "string", menu: "Loader_JobAttr" }
        }
    },
    {
        opcode: "Loader_JobClear",
        blockType: "command",
        text: "Loader.JobClear"
    },
];

export const LoaderBlocks = [
    ...GlbBlocks,
    ...TextureBlocks,
    ...JobBlocks,
    ...LightmapBlocks,

    "---", "---",
];