import { SafeArray } from "./SafeArray";

export class Utils {
    static parseInput(input, util) {
        if (input instanceof SafeArray) return input;

        if (typeof input === "string" && input.startsWith("[")) {
            return SafeArray.createWithString(input);
        }
        const target = util?.target;
        if (!target) return null;
        const byId = target.lookupVariableById?.(String(input));
        const list = byId?.type === "list" ? byId : target.lookupVariableByNameAndType(input, "list");
        return list ? SafeArray.createWithArray(list.value.map(Number)) : null;
    }

    static async fetchBinary(url) {
        if (url.startsWith("data:")) {
            const b64 = url.split(",").pop();
            const binStr = atob(b64);
            const bytes = new Uint8Array(binStr.length);
            for (let i = 0; i < binStr.length; i++)
                bytes[i] = binStr.charCodeAt(i);
            return bytes;
        }
        const response = await fetch(url);
        if (!response.ok)
            throw new Error(`Vapor3D: HTTP error! status: ${response.status}`);
        return new Uint8Array(await response.arrayBuffer());
    }

    static getGLTypeConfig(gl, typeStr) {
        if (!gl) return null;
        const key = String(typeStr).toUpperCase().trim().replace(/^GL_/, "");
        const map = {
            FLOAT: {
                glType: gl.FLOAT,
                ArrayType: Float32Array,
                min: -Infinity,
                max: Infinity,
                integer: false,
            },
            BYTE: {
                glType: gl.BYTE,
                ArrayType: Int8Array,
                min: -128,
                max: 127,
                integer: true,
            },
            SHORT: {
                glType: gl.SHORT,
                ArrayType: Int16Array,
                min: -32768,
                max: 32767,
                integer: true,
            },
            UNSIGNED_BYTE: {
                glType: gl.UNSIGNED_BYTE,
                ArrayType: Uint8Array,
                min: 0,
                max: 255,
                integer: true,
            },
            UNSIGNED_SHORT: {
                glType: gl.UNSIGNED_SHORT,
                ArrayType: Uint16Array,
                min: 0,
                max: 65535,
                integer: true,
            },
            INT: {
                glType: gl.INT,
                ArrayType: Int32Array,
                min: -2147483648,
                max: 2147483647,
                integer: true,
            },
            UNSIGNED_INT: {
                glType: gl.UNSIGNED_INT,
                ArrayType: Uint32Array,
                min: 0,
                max: 4294967295,
                integer: true,
            },
        };
        return map[key] || null;
    }

    static getFormatConfig(gl, formatStr) {
        if (!gl) return null;
        const key = String(formatStr).toUpperCase().trim();
        const map = {
            RGB8: {
                internal: gl.RGB8,
                format: gl.RGB,
                type: gl.UNSIGNED_BYTE,
                arrayType: Uint8Array,
            },
            RGBA8: {
                internal: gl.RGBA8,
                format: gl.RGBA,
                type: gl.UNSIGNED_BYTE,
                arrayType: Uint8Array,
            },

            R16F: {
                internal: gl.R16F,
                format: gl.RED,
                type: gl.HALF_FLOAT,
                arrayType: Uint16Array,
            },
            RG16F: {
                internal: gl.RG16F,
                format: gl.RG,
                type: gl.HALF_FLOAT,
                arrayType: Uint16Array,
            },
            RGB16F: {
                internal: gl.RGB16F,
                format: gl.RGB,
                type: gl.HALF_FLOAT,
                arrayType: Uint16Array,
            },
            RGBA16F: {
                internal: gl.RGBA16F,
                format: gl.RGBA,
                type: gl.HALF_FLOAT,
                arrayType: Uint16Array,
            },

            R32F: {
                internal: gl.R32F,
                format: gl.RED,
                type: gl.FLOAT,
                arrayType: Float32Array,
            },
            RGB32F: {
                internal: gl.RGB32F,
                format: gl.RGB,
                type: gl.FLOAT,
                arrayType: Float32Array,
            },
            RGBA32F: {
                internal: gl.RGBA32F,
                format: gl.RGBA,
                type: gl.FLOAT,
                arrayType: Float32Array,
            },

            R11G11B10F: {
                internal: gl.R11F_G11F_B10F,
                format: gl.RGB,
                type: gl.UNSIGNED_INT_10F_11F_11F_REV,
                arrayType: Uint32Array,
            },

            DEPTH_COMPONENT24: {
                internal: gl.DEPTH_COMPONENT24,
                format: gl.DEPTH_COMPONENT,
                type: gl.UNSIGNED_INT,
                arrayType: Uint32Array,
            },
            DEPTH24_STENCIL8: {
                internal: gl.DEPTH24_STENCIL8,
                format: gl.DEPTH_STENCIL,
                type: gl.UNSIGNED_INT_24_8,
                arrayType: null,
            },
        };
        return map[key] || null;
    }

    // 解析 DDS 头部与 mipmap 数据，返回块的格式描述
    static parseDDS(buffer) {
        const bytes =
            buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
        if (bytes.byteLength < 128)
            throw new Error("Vapor3D: Not a valid DDS file");

        const dv = new DataView(
            bytes.buffer,
            bytes.byteOffset,
            bytes.byteLength,
        );
        const magic = String.fromCharCode(
            bytes[0],
            bytes[1],
            bytes[2],
            bytes[3],
        );
        if (magic !== "DDS ")
            throw new Error("Vapor3D: Not a valid DDS file");
        if (dv.getUint32(4, true) !== 124)
            throw new Error("Vapor3D: Invalid DDS header size");

        const height = dv.getUint32(12, true);
        const width = dv.getUint32(16, true);
        const mipCount = Math.max(1, dv.getUint32(28, true));
        const fourCC = dv.getUint32(84, true);

        let format = null;
        let blockSize = 0;
        let srgb = false;
        let signed = false;
        let offset = 128;

        if (fourCC === 0x30315844) {
            // DX10 扩展头
            if (bytes.byteLength < 148)
                throw new Error("Vapor3D: Truncated DDS DX10 header");

            const dxgi = dv.getUint32(128, true);
            const resourceDimension = dv.getUint32(132, true);
            const miscFlag = dv.getUint32(136, true);
            const arraySize = dv.getUint32(140, true);

            if (resourceDimension === 4)
                throw new Error("Vapor3D: DDS 3D textures are not supported");
            if (miscFlag & 0x4 || arraySize > 1)
                throw new Error("Vapor3D: DDS cube/array textures are not supported");

            const desc = Utils.DDS_DXGI_FORMATS[dxgi];
            if (!desc)
                throw new Error(`Vapor3D: Unsupported DDS DXGI format ${dxgi}`);

            ({ format, blockSize } = desc);
            srgb = !!desc.srgb;
            signed = !!desc.signed;
            offset = 148;
        } else {
            const desc = Utils.DDS_FOURCC_FORMATS[fourCC];
            if (!desc)
                throw new Error(
                    `Vapor3D: Unsupported DDS FOURCC 0x${fourCC.toString(16)}`,
                );

            ({ format, blockSize } = desc);
            signed = !!desc.signed;
        }

        const mipmaps = [];
        let pos = offset;
        let mipWidth = width;
        let mipHeight = height;

        for (let level = 0; level < mipCount; level++) {
            const blocksWide = Math.max(1, Math.ceil(mipWidth / 4));
            const blocksHigh = Math.max(1, Math.ceil(mipHeight / 4));
            const byteLength = blocksWide * blocksHigh * blockSize;

            if (pos + byteLength > bytes.byteLength)
                throw new Error(
                    `Vapor3D: Truncated DDS data at mip level ${level}`,
                );

            mipmaps.push({
                level,
                width: mipWidth,
                height: mipHeight,
                data: new Uint8Array(
                    bytes.buffer,
                    bytes.byteOffset + pos,
                    byteLength,
                ),
            });
            pos += byteLength;
            mipWidth = Math.max(1, mipWidth >> 1);
            mipHeight = Math.max(1, mipHeight >> 1);
        }

        return { width, height, format, blockSize, srgb, signed, mipmaps };
    }

    static parseKTX(buffer) {
        const bytes = new Uint8Array(buffer);
        const identifier = [
            0xab, 0x4b, 0x54, 0x58, 0x20, 0x31, 0x31, 0xbb, 0x0d, 0x0a, 0x1a,
            0x0a,
        ];
        for (let i = 0; i < 12; i++) {
            if (bytes[i] !== identifier[i])
                throw new Error("Vapor3D: Not a valid KTX 1.0 file");
        }

        const dv = new DataView(buffer);
        const littleEndian = dv.getUint32(12, true) === 0x04030201;

        const glType = dv.getUint32(16, littleEndian);
        const glFormat = dv.getUint32(24, littleEndian);
        const glInternalFormat = dv.getUint32(28, littleEndian);
        const pixelWidth = dv.getUint32(36, littleEndian);
        const pixelHeight = dv.getUint32(40, littleEndian);
        const numberOfFaces = dv.getUint32(52, littleEndian);
        let numberOfMipmapLevels = dv.getUint32(56, littleEndian);
        const bytesOfKeyValueData = dv.getUint32(60, littleEndian);

        if (numberOfFaces !== 6)
            throw new Error("Vapor3D: KTX must be a Cubemap");
        if (numberOfMipmapLevels === 0) numberOfMipmapLevels = 1;

        let offset = 64 + bytesOfKeyValueData;
        const mipmaps = [];

        for (let mip = 0; mip < numberOfMipmapLevels; mip++) {
            const imageSize = dv.getUint32(offset, littleEndian);
            offset += 4;
            for (let face = 0; face < numberOfFaces; face++) {
                const faceBuffer = buffer.slice(offset, offset + imageSize);
                let dataArray;
                if (glType === 5126) dataArray = new Float32Array(faceBuffer);
                else if (glType === 5131 || glType === 36193)
                    dataArray = new Uint16Array(faceBuffer);
                else dataArray = new Uint8Array(faceBuffer);

                mipmaps.push({
                    level: mip,
                    face: face,
                    width: Math.max(1, pixelWidth >> mip),
                    height: Math.max(1, pixelHeight >> mip),
                    data: dataArray,
                });
                offset += imageSize;
                offset = (offset + 3) & ~3;
            }
            offset = (offset + 3) & ~3;
        }
        return {
            glInternalFormat,
            glFormat,
            glType,
            numberOfMipmapLevels,
            mipmaps,
        };
    }

    static parseHDR(buffer) {
        const view = new DataView(buffer);
        let pos = 0;

        const readLine = () => {
            let str = "";
            while (pos < buffer.byteLength) {
                const char = String.fromCharCode(view.getUint8(pos++));
                if (char === "\n") break;
                str += char;
            }
            return str;
        };

        let line = readLine();
        if (!line.startsWith("#?"))
            throw new Error("Vapor3D: Invalid HDR format");

        while (pos < buffer.byteLength) {
            line = readLine();
            if (line.startsWith("-Y") || line.startsWith("+Y")) break;
        }

        const parts = line.split(/\s+/);
        const height = parseInt(parts[1]);
        const width = parseInt(parts[3]);

        const floatData = new Float32Array(width * height * 3);
        let floatOffset = 0;

        for (let y = 0; y < height; y++) {
            const rgbe = new Uint8Array(4);
            rgbe[0] = view.getUint8(pos++);
            rgbe[1] = view.getUint8(pos++);
            rgbe[2] = view.getUint8(pos++);
            rgbe[3] = view.getUint8(pos++);

            // If New RLE
            const isNewRLE =
                rgbe[0] === 2 && rgbe[1] === 2 && !(rgbe[2] & 0x80);

            if (!isNewRLE) {
                // 非压缩格式
                const convertToFloat = (r, g, b, e) => {
                    if (e === 0) return [0, 0, 0];
                    const f = Math.pow(2.0, e - 128) / 256.0;
                    return [r * f, g * f, b * f];
                };
                let res = convertToFloat(rgbe[0], rgbe[1], rgbe[2], rgbe[3]);
                floatData[floatOffset++] = res[0];
                floatData[floatOffset++] = res[1];
                floatData[floatOffset++] = res[2];

                for (let x = 1; x < width; x++) {
                    const r = view.getUint8(pos++);
                    const g = view.getUint8(pos++);
                    const b = view.getUint8(pos++);
                    const e = view.getUint8(pos++);
                    res = convertToFloat(r, g, b, e);
                    floatData[floatOffset++] = res[0];
                    floatData[floatOffset++] = res[1];
                    floatData[floatOffset++] = res[2];
                }
            } else {
                // New RLE
                const scanline = new Uint8Array(4 * width);
                let scanOffset = 0;

                for (let channel = 0; channel < 4; channel++) {
                    const channelEnd = (channel + 1) * width;
                    while (scanOffset < channelEnd) {
                        let code = view.getUint8(pos++);
                        if (code > 128) {
                            let count = code - 128;
                            let val = view.getUint8(pos++);
                            while (count-- > 0) scanline[scanOffset++] = val;
                        } else {
                            let count = code;
                            while (count-- > 0)
                                scanline[scanOffset++] = view.getUint8(pos++);
                        }
                    }
                }
                for (let x = 0; x < width; x++) {
                    const r = scanline[x];
                    const g = scanline[x + width];
                    const b = scanline[x + 2 * width];
                    const e = scanline[x + 3 * width];

                    if (e > 0) {
                        const f = Math.pow(2.0, e - 136);
                        floatData[floatOffset++] = r * f;
                        floatData[floatOffset++] = g * f;
                        floatData[floatOffset++] = b * f;
                    } else {
                        floatData[floatOffset++] = 0;
                        floatData[floatOffset++] = 0;
                        floatData[floatOffset++] = 0;
                    }
                }
            }
        }

        return { width, height, data: floatData };
    }
}

// DDS FOURCC
Utils.DDS_FOURCC_FORMATS = {
    0x31545844: { format: "bc1", blockSize: 8 }, // DXT1
    0x33545844: { format: "bc2", blockSize: 16 }, // DXT3
    0x35545844: { format: "bc3", blockSize: 16 }, // DXT5
    0x31495441: { format: "bc4", blockSize: 8 }, // ATI1
    0x32495441: { format: "bc5", blockSize: 16 }, // ATI2
    0x55344342: { format: "bc4", blockSize: 8 }, // BC4U
    0x53344342: { format: "bc4", blockSize: 8, signed: true }, // BC4S
    0x55354342: { format: "bc5", blockSize: 16 }, // BC5U
    0x53354342: { format: "bc5", blockSize: 16, signed: true }, // BC5S
};

// DDS DX10  DXGI_FORMAT
Utils.DDS_DXGI_FORMATS = {
    71: { format: "bc1", blockSize: 8 },
    72: { format: "bc1", blockSize: 8, srgb: true },
    74: { format: "bc2", blockSize: 16 },
    75: { format: "bc2", blockSize: 16, srgb: true },
    77: { format: "bc3", blockSize: 16 },
    78: { format: "bc3", blockSize: 16, srgb: true },
    80: { format: "bc4", blockSize: 8 },
    81: { format: "bc4", blockSize: 8, signed: true },
    83: { format: "bc5", blockSize: 16 },
    84: { format: "bc5", blockSize: 16, signed: true },
    95: { format: "bc6h", blockSize: 16 },
    96: { format: "bc6h", blockSize: 16, signed: true },
    98: { format: "bc7", blockSize: 16 },
    99: { format: "bc7", blockSize: 16, srgb: true },
};
