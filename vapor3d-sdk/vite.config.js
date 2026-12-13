import { defineConfig } from "vite";
import { resolve } from "node:path";
import { readFileSync } from "node:fs";

const { version } = JSON.parse(
    readFileSync(resolve(__dirname, "package.json"), "utf-8"),
);

// https://api.github.com/repos/JoyFul721/Vapor3D/contributors
const contributors = ["JoyFul721", "qwpxx", "IMG-F", "H2O-MERO"];

const banner = [
    "// Name: Vapor 3D",
    "// ID: vapor3D",
    "// Description: High-performance, programmable WebGL2 3D engine",
    `// By: ${contributors.map((u) => `${u} <https://github.com/${u}>`).join(", ")}`,
    "// License: MPL-2.0 AND MIT",
    `// Version: ${version}`,
    "",
].join("\n");

const bannerPlugin = {
    name: "vapor3d-banner",
    generateBundle(_, bundle) {
        for (const chunk of Object.values(bundle)) {
            if (chunk.type === "chunk") chunk.code = banner + chunk.code;
        }
    },
};

export default defineConfig({
    plugins: [bannerPlugin],
    define: {
        __VAPOR3D_VERSION__: JSON.stringify(version),
    },
    server: {
        port: 8000,
        cors: true,
    },
    build: {
        minify: true,

        lib: {
            entry: resolve(__dirname, "src/index.js"),
            name: "Vapor3D",
            fileName: () => "vapor3d.js",
            formats: ["iife"],
        },
        outDir: "dist",

        sourcemap: false,
    },
});
