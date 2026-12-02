export const GandiLayersBlocks = [
    {
        opcode: "Layer_Create",
        blockType: "command",
        text: "create 3D layer [NAME] in level [LEVEL] priority [PRIORITY]",
        arguments: {
            NAME: { type: "string", defaultValue: "World" },
            LEVEL: { type: "string", defaultValue: "3D" },
            PRIORITY: { type: "number", defaultValue: 0 },
        },
    },
    {
        opcode: "Layer_SetOrder",
        blockType: "command",
        text: "move 3D layer [NAME] to level [LEVEL] priority [PRIORITY]",
        arguments: {
            NAME: { type: "string", defaultValue: "World" },
            LEVEL: { type: "string", defaultValue: "3D" },
            PRIORITY: { type: "number", defaultValue: 0 },
        },
    },
    {
        opcode: "Layer_Present",
        blockType: "command",
        text: "present screen frame to 3D layer [NAME]",
        arguments: { NAME: { type: "string", defaultValue: "World" } },
    },
    {
        opcode: "Layer_PresentLatest",
        blockType: "command",
        text: "present latest screen frame when 3D layer [NAME] is drawn",
        arguments: { NAME: { type: "string", defaultValue: "World" } },
    },
    {
        opcode: "Layer_PresentIfChanged",
        blockType: "command",
        text: "present screen frame to 3D layer [NAME] if revision [REVISION] changed",
        arguments: {
            NAME: { type: "string", defaultValue: "World" },
            REVISION: { type: "string", defaultValue: "1" },
        },
    },
    {
        opcode: "Layer_NeedsFrame",
        blockType: "Boolean",
        text: "does 3D layer [NAME] need frame for revision [REVISION]?",
        arguments: {
            NAME: { type: "string", defaultValue: "World" },
            REVISION: { type: "string", defaultValue: "1" },
        },
    },
    {
        opcode: "Layer_PresentRegion",
        blockType: "command",
        text: "present screen region x [X] y [Y] width [WIDTH] height [HEIGHT] to 3D layer [NAME]",
        arguments: {
            X: { type: "number", defaultValue: 0 },
            Y: { type: "number", defaultValue: 0 },
            WIDTH: { type: "number", defaultValue: 128 },
            HEIGHT: { type: "number", defaultValue: 128 },
            NAME: { type: "string", defaultValue: "World" },
        },
    },
    {
        opcode: "Layer_ShareFrame",
        blockType: "command",
        text: "share current 3D frame from layer [SOURCE] to layer [TARGET]",
        arguments: {
            SOURCE: { type: "string", defaultValue: "World" },
            TARGET: { type: "string", defaultValue: "Copy" },
        },
    },
    {
        opcode: "Layer_Destroy",
        blockType: "command",
        text: "destroy 3D layer [NAME]",
        arguments: { NAME: { type: "string", defaultValue: "World" } },
    },
];
