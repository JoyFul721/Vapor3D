import assert from "node:assert/strict";
import test from "node:test";
import { EngineBlocks } from "../src/blocks/Engine_b.js";
import { VAO } from "../src/lib/Engine/VAO.js";

function createGL() {
    let nextBufferId = 0;
    const calls = { bufferData: [], bufferSubData: [], createBuffer: 0 };
    return {
        ARRAY_BUFFER: 0x8892,
        STATIC_DRAW: 0x88E4,
        FLOAT: 0x1406,
        UNSIGNED_SHORT: 0x1403,
        calls,
        createVertexArray: () => ({}),
        bindVertexArray() {},
        createBuffer() {
            calls.createBuffer++;
            return { id: nextBufferId++ };
        },
        bindBuffer() {},
        bufferData(...args) {
            calls.bufferData.push(args);
        },
        bufferSubData(...args) {
            calls.bufferSubData.push(args);
        },
        enableVertexAttribArray() {},
        vertexAttribPointer() {},
        deleteBuffer() {},
        deleteVertexArray() {}
    };
}

test("updateBuffer updates existing data and reallocates when it exceeds capacity", () => {
    const gl = createGL();
    const vao = new VAO(gl);
    vao.addBuffer(new Float32Array([0, 1, 2, 3, 4, 5]), 0, 3);

    assert.equal(vao.updateBuffer(new Float32Array([6, 7, 8]), 0), true);
    assert.equal(gl.calls.bufferSubData.length, 1);
    assert.equal(vao.defaultCount, 1);
    assert.equal(gl.calls.createBuffer, 1);

    assert.equal(vao.updateBuffer(new Float32Array([0, 1, 2, 3, 4, 5, 6, 7, 8]), 0), true);
    assert.equal(gl.calls.bufferData.length, 2);
    assert.equal(vao.vertexAttribs.get(0).capacity, 9 * Float32Array.BYTES_PER_ELEMENT);
    assert.equal(vao.defaultCount, 3);
    assert.equal(gl.calls.createBuffer, 1);
});

test("updateBuffer returns false when the location has no vertex buffer", () => {
    const vao = new VAO(createGL());

    assert.equal(vao.updateBuffer(new Float32Array([1, 2, 3]), 0), false);
});

test("extension defines an explicit VAO buffer update block", () => {
    const block = EngineBlocks.find(({ opcode }) => opcode === "VAO_UpdateBuffer");

    assert.ok(block);
    assert.equal(block.blockType, "command");
    assert.deepEqual(Object.keys(block.arguments), ["INDEX", "LIST", "LOC", "TYPE"]);
});
