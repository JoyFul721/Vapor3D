const BC_FORMATS = {
    bc1: {
        unorm: 0x83f1, // COMPRESSED_RGBA_S3TC_DXT1_EXT
        srgb: 0x8c4d, // COMPRESSED_SRGB_ALPHA_S3TC_DXT1_EXT
        ext: "WEBGL_compressed_texture_s3tc",
        srgbExt: "WEBGL_compressed_texture_s3tc_srgb",
    },
    bc2: {
        unorm: 0x83f2,
        srgb: 0x8c4e,
        ext: "WEBGL_compressed_texture_s3tc",
        srgbExt: "WEBGL_compressed_texture_s3tc_srgb",
    },
    bc3: {
        unorm: 0x83f3,
        srgb: 0x8c4f,
        ext: "WEBGL_compressed_texture_s3tc",
        srgbExt: "WEBGL_compressed_texture_s3tc_srgb",
    },
    bc4: {
        unorm: 0x8dbb, // COMPRESSED_RED_RGTC1_EXT
        signed: 0x8dbc, // COMPRESSED_SIGNED_RED_RGTC1_EXT
        ext: ["WEBGL_compressed_texture_rgtc", "EXT_texture_compression_rgtc"],
    },
    bc5: {
        unorm: 0x8dbd, // COMPRESSED_RG_RGTC2_EXT
        signed: 0x8dbe, // COMPRESSED_SIGNED_RG_RGTC2_EXT
        ext: ["WEBGL_compressed_texture_rgtc", "EXT_texture_compression_rgtc"],
    },
    bc6h: {
        unorm: 0x8e8f, // COMPRESSED_RGB_BPTC_UNSIGNED_FLOAT_EXT
        signed: 0x8e8e, // COMPRESSED_RGB_BPTC_SIGNED_FLOAT_EXT
        ext: ["EXT_texture_compression_bptc", "WEBGL_compressed_texture_bptc"],
    },
    bc7: {
        unorm: 0x8e8c, // COMPRESSED_RGBA_BPTC_UNORM_EXT
        srgb: 0x8e8d, // COMPRESSED_SRGB_ALPHA_BPTC_UNORM_EXT
        ext: ["EXT_texture_compression_bptc", "WEBGL_compressed_texture_bptc"],
        srgbExt: ["EXT_texture_compression_bptc", "WEBGL_compressed_texture_bptc"],
    },
};

function hasExtension(gl, ext) {
    if (!ext) return false;
    if (Array.isArray(ext)) return ext.some((name) => !!gl.getExtension(name));
    return !!gl.getExtension(ext);
}

function resolveBCFormat(gl, { format, srgb, signed }) {
    const desc = BC_FORMATS[format];
    if (!desc) throw new Error(`Vapor3D: Unsupported compressed texture format "${format}"`);
    if (!hasExtension(gl, desc.ext)) {
        throw new Error(
            `Vapor3D: Compressed texture format "${format}" is not supported by this device`,
        );
    }

    if (signed && desc.signed) return desc.signed;
    if (srgb && desc.srgb) {
        if (hasExtension(gl, desc.srgbExt)) return desc.srgb;
        console.warn(
            `Vapor3D: sRGB ${format} textures are not supported, falling back to linear.`,
        );
    }
    return desc.unorm;
}

export function resolveCompressedFormat(gl, dds) {
    return resolveBCFormat(gl, dds);
}

export class Texture {
    constructor(gl) {
        this.name = null;
        this.gl = gl;
        this.id = gl.createTexture();
        this.target = gl.TEXTURE_2D;
        this.internalFormat = null;
        this.width = 0;
        this.height = 0;

        this.registryIndex = -1;
    }

    bind(unit = 0) {
        this.gl.activeTexture(this.gl.TEXTURE0 + unit);
        this.gl.bindTexture(this.target, this.id);
    }

    setFilter(minMode, magMode) {
        this.bind();
        this.gl.texParameteri(this.target, this.gl.TEXTURE_MIN_FILTER, this.gl[minMode]);
        this.gl.texParameteri(this.target, this.gl.TEXTURE_MAG_FILTER, this.gl[magMode]);
    }

    setWrap(axis, mode) {
        this.bind();
        const axisMap = { "S": this.gl.TEXTURE_WRAP_S, "T": this.gl.TEXTURE_WRAP_T, "R": this.gl.TEXTURE_WRAP_R };
        const modeMap = { "REPEAT": this.gl.REPEAT, "CLAMP_TO_EDGE": this.gl.CLAMP_TO_EDGE, "MIRRORED_REPEAT": this.gl.MIRRORED_REPEAT };
        this.gl.texParameteri(this.target, axisMap[axis], modeMap[mode]);
    }

    generateMipmap() {
        this.bind();
        this.gl.generateMipmap(this.target);
    }

    destroy() { this.gl.deleteTexture(this.id); }
}

export class Texture2D extends Texture {
    constructor(gl) {
        super(gl);
        this.target = gl.TEXTURE_2D;
    }

    uploadEmpty(w, h, internalFormat, format, type) {
        this.bind();
        this.gl.texImage2D(this.target, 0, internalFormat, w, h, 0, format, type, null);
        this.width = w; this.height = h;
        this.internalFormat = internalFormat;
        this.setFilter("LINEAR", "LINEAR");
        this.setWrap("S", "CLAMP_TO_EDGE");
        this.setWrap("T", "CLAMP_TO_EDGE");
    }

    uploadImageBitmap(bitmap) {
        this.bind();
        this.gl.texImage2D(this.target, 0, this.gl.RGBA, this.gl.RGBA, this.gl.UNSIGNED_BYTE, bitmap);
        this.width = bitmap.width; this.height = bitmap.height;
        this.internalFormat = this.gl.RGBA8;
        this.setFilter("LINEAR", "LINEAR");
        this.setWrap("S", "REPEAT");
        this.setWrap("T", "REPEAT");
    }

    uploadData(width, height, data, internalFormat = this.gl.RGBA, format = this.gl.RGBA, type = this.gl.UNSIGNED_BYTE) {
        this.bind();
        const gl = this.gl;
        if (width === 1 && height === 1) {
            gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
        }
        gl.texImage2D(
            this.target,
            0,
            internalFormat,
            width,
            height,
            0,
            format,
            type,
            data
        );
        this.width = width;
        this.height = height;
        this.internalFormat = internalFormat;
        if (width === 1 && height === 1) {
            gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
        }
        this.setFilter("NEAREST", "NEAREST");
        this.setWrap("S", "CLAMP_TO_EDGE");
        this.setWrap("T", "CLAMP_TO_EDGE");
    }
    
    updateFromList(data, formatInfo) {
        const gl = this.gl;
        this.bind();
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
        gl.texSubImage2D(this.target, 0, 0, 0, this.width, this.height, formatInfo.format, formatInfo.type, data);
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    }

    uploadHDR(hdr) {
        this.bind();
        const gl = this.gl;
        // 默认 RGB16F
        gl.texImage2D(
            gl.TEXTURE_2D,
            0,
            gl.RGB16F,
            hdr.width,
            hdr.height,
            0,
            gl.RGB,
            gl.FLOAT,
            hdr.data
        );
        this.width = hdr.width;
        this.height = hdr.height;
        this.internalFormat = gl.RGB16F;
        this.setFilter("LINEAR", "LINEAR");
        this.setWrap("S", "CLAMP_TO_EDGE");
        this.setWrap("T", "CLAMP_TO_EDGE");
    }

    uploadDDS(dds) {
        const gl = this.gl;
        const internalFormat = resolveBCFormat(gl, dds);
        this.bind();

        for (const mip of dds.mipmaps) {
            gl.compressedTexImage2D(
                this.target,
                mip.level,
                internalFormat,
                mip.width,
                mip.height,
                0,
                mip.data,
            );
        }

        this.width = dds.width;
        this.height = dds.height;
        this.internalFormat = internalFormat;

        gl.texParameteri(this.target, gl.TEXTURE_MAX_LEVEL, dds.mipmaps.length - 1);
        gl.texParameteri(
            this.target,
            gl.TEXTURE_MIN_FILTER,
            dds.mipmaps.length > 1 ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR,
        );
        gl.texParameteri(this.target, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        this.setWrap("S", "REPEAT");
        this.setWrap("T", "REPEAT");
    }

    uploadPixels(width, height, pixels, { srgb = false } = {}) {
        const gl = this.gl;
        const internalFormat = srgb ? gl.SRGB8_ALPHA8 : gl.RGBA8;
        this.bind();
        gl.texImage2D(
            this.target,
            0,
            internalFormat,
            width,
            height,
            0,
            gl.RGBA,
            gl.UNSIGNED_BYTE,
            pixels,
        );
        this.width = width;
        this.height = height;
        this.internalFormat = internalFormat;
    }
}

export class TextureCube extends Texture {
    constructor(gl) {
        super(gl);
        this.target = gl.TEXTURE_CUBE_MAP;
    }

    uploadEmpty(size, internalFormat, format, type) {
        this.bind();
        for (let i = 0; i < 6; i++) {
            this.gl.texImage2D(this.gl.TEXTURE_CUBE_MAP_POSITIVE_X + i, 0, internalFormat, size, size, 0, format, type, null);
        }
        this.width = size; this.height = size;
        this.setFilter("NEAREST", "NEAREST");
        this.setWrap("S", "CLAMP_TO_EDGE");
        this.setWrap("T", "CLAMP_TO_EDGE");
        this.setWrap("R", "CLAMP_TO_EDGE");
    }

    uploadKTX(ktx) {
        this.bind();
        this.gl.pixelStorei(this.gl.UNPACK_ALIGNMENT, 4);
        ktx.mipmaps.forEach(mip => {
            this.gl.texImage2D(this.gl.TEXTURE_CUBE_MAP_POSITIVE_X + mip.face, mip.level, ktx.glInternalFormat, mip.width, mip.height, 0, ktx.glFormat, ktx.glType, mip.data);
        });
        const mipCount = ktx.numberOfMipmapLevels;
        this.gl.texParameteri(this.target, this.gl.TEXTURE_MAX_LEVEL, mipCount - 1);
        this.gl.texParameteri(this.target, this.gl.TEXTURE_MIN_FILTER, (mipCount > 1) ? this.gl.LINEAR_MIPMAP_LINEAR : this.gl.LINEAR);
        this.gl.texParameteri(this.target, this.gl.TEXTURE_MAG_FILTER, this.gl.LINEAR);
        this.setWrap("S", "CLAMP_TO_EDGE"); this.setWrap("T", "CLAMP_TO_EDGE"); this.setWrap("R", "CLAMP_TO_EDGE");
    }
}