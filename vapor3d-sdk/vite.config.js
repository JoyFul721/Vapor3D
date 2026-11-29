import { defineConfig } from "vite";
import { resolve } from "node:path";
import { readFileSync } from "node:fs";

const { version } = JSON.parse(
    readFileSync(resolve(__dirname, "package.json"), "utf-8"),
);

export default defineConfig({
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
