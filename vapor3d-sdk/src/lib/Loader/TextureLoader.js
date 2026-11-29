// /lib/Loader/TextureLoader.js

import { Texture2D, TextureCube, resolveCompressedFormat } from '../Engine/Textures.js';
import { Utils } from '../Tools/Utils.js';

const DECOMPRESS_VS = `#version 300 es
in vec2 aPos;
out vec2 vUv;
void main() {
    vUv = aPos * 0.5 + 0.5;
    gl_Position = vec4(aPos, 0.0, 1.0);
}`;

// 压缩纹理采样出来是线性值，sRGB 源手动编码回 sRGB 再写入 RGBA8
const DECOMPRESS_FS = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;
uniform sampler2D uTex;
uniform int uEncodeSrgb;
vec3 linearToSrgb(vec3 c) {
    c = clamp(c, 0.0, 1.0);
    return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
}
void main() {
    vec4 c = texture(uTex, vUv);
    if (uEncodeSrgb == 1) c.rgb = linearToSrgb(c.rgb);
    outColor = c;
}`;

export class TextureLoader {
    constructor(gl) {
        this.gl = gl;
        this._decompressProgram = null;
    }

    /** 
     * 从 ImageBitmap / Canvas / Blob 创建 Texture2D 
     */
    createFromImageSource(source, { mipmaps = false } = {}) {
        const tex = new Texture2D(this.gl);
        tex.uploadImageBitmap(source);
        if (mipmaps) {
            tex.generateMipmap();
            tex.setFilter('LINEAR_MIPMAP_LINEAR', 'LINEAR');
        }
        return tex;
    }

    async loadTexture(url) {
        const data = await Utils.fetchBinary(url);
        const bitmap = await createImageBitmap(new Blob([data]));
        return this.createFromImageSource(bitmap);
    }

    async loadTextureFromSource(source) {
        const bitmap = await createImageBitmap(source);
        return this.createFromImageSource(bitmap);
    }

    // KTX 1.0
    async loadTextureKTX(url) {
        const data = await Utils.fetchBinary(url);
        const ktxData = Utils.parseKTX(data.buffer);
        const tex = new TextureCube(this.gl);
        tex.uploadKTX(ktxData);
        return tex;
    }

    // HDR
    async loadHDRTexture(url) {
        const data = await Utils.fetchBinary(url);
        const hdrData = Utils.parseHDR(data.buffer);
        const tex = new Texture2D(this.gl);
        tex.uploadHDR(hdrData);
        return tex;
    }

    // DDS (BC1~BC7)
    // decompress: true 时用 GPU 解码为 RGBA8
    async loadTextureDDS(url, { decompress = true, mipmaps = true } = {}) {
        const data = await Utils.fetchBinary(url);
        const ddsData = Utils.parseDDS(data);

        if (!decompress) {
            const tex = new Texture2D(this.gl);
            tex.uploadDDS(ddsData);
            if (ddsData.mipmaps.length === 1) {
                console.warn(
                    `Vapor3D: DDS "${url}" has a single mip level and is kept compressed; ` +
                    "compressed textures cannot generate mipmaps at runtime. " +
                    "Enable decompress or bake the mip chain into the file.",
                );
            }
            return tex;
        }

        const { width, height, pixels, srgb } = this._decompressDDSLevel0(ddsData);
        const tex = new Texture2D(this.gl);
        tex.uploadPixels(width, height, pixels, { srgb });
        if (mipmaps) tex.generateMipmap();
        tex.setFilter(mipmaps ? 'LINEAR_MIPMAP_LINEAR' : 'LINEAR', 'LINEAR');
        tex.setWrap('S', 'REPEAT');
        tex.setWrap('T', 'REPEAT');
        return tex;
    }

    _getDecompressProgram() {
        if (this._decompressProgram) return this._decompressProgram;
        const gl = this.gl;
        const compile = (type, src) => {
            const shader = gl.createShader(type);
            gl.shaderSource(shader, src);
            gl.compileShader(shader);
            if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
                const log = gl.getShaderInfoLog(shader);
                gl.deleteShader(shader);
                throw new Error(`Vapor3D: DDS decompress shader compile failed: ${log}`);
            }
            return shader;
        };
        const vs = compile(gl.VERTEX_SHADER, DECOMPRESS_VS);
        const fs = compile(gl.FRAGMENT_SHADER, DECOMPRESS_FS);
        const program = gl.createProgram();
        gl.attachShader(program, vs);
        gl.attachShader(program, fs);
        gl.linkProgram(program);
        gl.deleteShader(vs);
        gl.deleteShader(fs);
        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
            const log = gl.getProgramInfoLog(program);
            gl.deleteProgram(program);
            throw new Error(`Vapor3D: DDS decompress program link failed: ${log}`);
        }
        this._decompressProgram = program;
        return program;
    }


    _decompressDDSLevel0(dds) {
        const gl = this.gl;
        const level0 = dds.mipmaps[0];
        const width = level0.width;
        const height = level0.height;
        const internalFormat = resolveCompressedFormat(gl, dds);

        const prevFbo = gl.getParameter(gl.FRAMEBUFFER_BINDING);
        const prevViewport = gl.getParameter(gl.VIEWPORT);
        const prevProgram = gl.getParameter(gl.CURRENT_PROGRAM);
        const prevVao = gl.getParameter(gl.VERTEX_ARRAY_BINDING);
        const prevArrayBuffer = gl.getParameter(gl.ARRAY_BUFFER_BINDING);
        const prevActiveUnit = gl.getParameter(gl.ACTIVE_TEXTURE);
        gl.activeTexture(gl.TEXTURE0);
        const prevTex0 = gl.getParameter(gl.TEXTURE_BINDING_2D);
        const caps = {};
        for (const cap of ['DEPTH_TEST', 'BLEND', 'CULL_FACE', 'SCISSOR_TEST']) {
            caps[cap] = gl.isEnabled(gl[cap]);
        }

        let srcTex = null;
        let dstTex = null;
        let fbo = null;
        let vao = null;
        let vbo = null;
        const pixels = new Uint8Array(width * height * 4);

        try {
            srcTex = gl.createTexture();
            gl.bindTexture(gl.TEXTURE_2D, srcTex);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
            gl.compressedTexImage2D(
                gl.TEXTURE_2D, 0, internalFormat, width, height, 0, level0.data,
            );

            dstTex = gl.createTexture();
            gl.bindTexture(gl.TEXTURE_2D, dstTex);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
            gl.texImage2D(
                gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0,
                gl.RGBA, gl.UNSIGNED_BYTE, null,
            );

            fbo = gl.createFramebuffer();
            gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
            gl.framebufferTexture2D(
                gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, dstTex, 0,
            );
            const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
            if (status !== gl.FRAMEBUFFER_COMPLETE) {
                throw new Error(
                    `Vapor3D: Cannot decompress DDS, framebuffer incomplete (0x${status.toString(16)})`,
                );
            }

            const program = this._getDecompressProgram();
            gl.useProgram(program);

            vao = gl.createVertexArray();
            gl.bindVertexArray(vao);
            vbo = gl.createBuffer();
            gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
            gl.bufferData(
                gl.ARRAY_BUFFER,
                new Float32Array([-1, -1, 3, -1, -1, 3]),
                gl.STATIC_DRAW,
            );
            const posLoc = gl.getAttribLocation(program, 'aPos');
            gl.enableVertexAttribArray(posLoc);
            gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);

            gl.activeTexture(gl.TEXTURE0);
            gl.bindTexture(gl.TEXTURE_2D, srcTex);
            gl.uniform1i(gl.getUniformLocation(program, 'uTex'), 0);
            gl.uniform1i(gl.getUniformLocation(program, 'uEncodeSrgb'), dds.srgb ? 1 : 0);

            gl.disable(gl.DEPTH_TEST);
            gl.disable(gl.BLEND);
            gl.disable(gl.CULL_FACE);
            gl.disable(gl.SCISSOR_TEST);
            gl.viewport(0, 0, width, height);
            gl.drawArrays(gl.TRIANGLES, 0, 3);

            gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        } finally {
            if (vbo) gl.deleteBuffer(vbo);
            if (vao) gl.deleteVertexArray(vao);
            if (fbo) gl.deleteFramebuffer(fbo);
            if (dstTex) gl.deleteTexture(dstTex);
            if (srcTex) gl.deleteTexture(srcTex);

            gl.bindFramebuffer(gl.FRAMEBUFFER, prevFbo);
            gl.viewport(prevViewport[0], prevViewport[1], prevViewport[2], prevViewport[3]);
            gl.bindVertexArray(prevVao);
            gl.bindBuffer(gl.ARRAY_BUFFER, prevArrayBuffer);
            gl.useProgram(prevProgram);
            gl.activeTexture(gl.TEXTURE0);
            gl.bindTexture(gl.TEXTURE_2D, prevTex0);
            gl.activeTexture(prevActiveUnit);
            for (const cap of Object.keys(caps)) {
                if (caps[cap]) gl.enable(gl[cap]);
                else gl.disable(gl[cap]);
            }
        }

        return { width, height, pixels, srgb: !!dds.srgb };
    }
}
