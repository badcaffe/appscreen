#!/usr/bin/env python3
"""Minimal glTF/GLB reader + pruning writer (no external deps on gltf libs).

Only supports what this repo's models use: single buffer, no interleaving
beyond tight packing, plain float/int accessors.
"""
import json, struct, math
import numpy as np

COMP = {5120: ('b', 1), 5121: ('B', 1), 5122: ('h', 2), 5123: ('H', 2),
        5125: ('I', 4), 5126: ('f', 4)}
NCOMP = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4, 'MAT4': 16}
DTYPE = {5120: np.int8, 5121: np.uint8, 5122: np.int16, 5123: np.uint16,
         5125: np.uint32, 5126: np.float32}


class GLB:
    def __init__(self, path):
        self.path = path
        with open(path, 'rb') as f:
            magic, ver, total = struct.unpack('<III', f.read(12))
            assert magic == 0x46546C67, 'not a GLB'
            self.version = ver
            self.extra_chunks = []
            self.json = None
            self.bin = b''
            while True:
                hdr = f.read(8)
                if len(hdr) < 8:
                    break
                clen, ctype = struct.unpack('<II', hdr)
                data = f.read(clen)
                if ctype == 0x4E4F534A:
                    self.json = json.loads(data)
                elif ctype == 0x004E4942:
                    self.bin = data
                else:
                    self.extra_chunks.append((ctype, data))
        self.j = self.json

    # ---- accessors -------------------------------------------------
    def raw(self, bufferView, byte_offset, nbytes):
        bv = self.j['bufferViews'][bufferView]
        start = bv.get('byteOffset', 0) + byte_offset
        return self.bin[start:start + nbytes]

    def accessor_bytes(self, idx):
        a = self.j['accessors'][idx]
        bv = self.j['bufferViews'][a['bufferView']]
        dt = DTYPE[a['componentType']]
        n = NCOMP[a['type']]
        esize = np.dtype(dt).itemsize * n
        stride = bv.get('byteStride') or esize
        count = a['count']
        base = bv.get('byteOffset', 0) + a.get('byteOffset', 0)
        if stride == esize:
            return self.bin[base:base + count * esize]
        out = bytearray()
        for i in range(count):
            s = base + i * stride
            out += self.bin[s:s + esize]
        return bytes(out)

    def accessor_np(self, idx):
        a = self.j['accessors'][idx]
        dt = DTYPE[a['componentType']]
        n = NCOMP[a['type']]
        arr = np.frombuffer(self.accessor_bytes(idx), dtype=dt).reshape(-1, n)
        return arr

    # ---- transforms ------------------------------------------------
    def node_matrix(self, node):
        if 'matrix' in node:
            return np.array(node['matrix'], dtype=np.float64).reshape(4, 4).T
        m = np.eye(4)
        t = node.get('translation', [0, 0, 0])
        r = node.get('rotation', [0, 0, 0, 1])  # xyzw
        s = node.get('scale', [1, 1, 1])
        x, y, z, w = r
        R = np.array([
            [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
            [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
            [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
        ])
        m[:3, :3] = R @ np.diag(s)
        m[:3, 3] = t
        return m

    def world_matrices(self):
        out = {}
        nodes = self.j['nodes']

        def walk(i, parent):
            m = parent @ self.node_matrix(nodes[i])
            out[i] = m
            for c in nodes[i].get('children', []):
                walk(c, m)

        for r in self.j['scenes'][self.j.get('scene', 0)]['nodes']:
            walk(r, np.eye(4))
        return out

    def subtree(self, root_idx):
        out = []
        nodes = self.j['nodes']

        def walk(i):
            out.append(i)
            for c in nodes[i].get('children', []):
                walk(c)
        walk(root_idx)
        return out

    # ---- primitive iteration --------------------------------------
    def primitives(self, node_idx):
        n = self.j['nodes'][node_idx]
        if 'mesh' not in n:
            return
        mesh = self.j['meshes'][n['mesh']]
        for prim in mesh['primitives']:
            yield n['mesh'], prim


def build_glb(gltf, bindata, path):
    js = json.dumps(gltf, separators=(',', ':')).encode('utf-8')
    js += b' ' * ((4 - len(js) % 4) % 4)
    bindata = bytes(bindata)
    bindata += b'\x00' * ((4 - len(bindata) % 4) % 4)
    total = 12 + 8 + len(js) + 8 + len(bindata)
    with open(path, 'wb') as f:
        f.write(struct.pack('<III', 0x46546C67, 2, total))
        f.write(struct.pack('<II', len(js), 0x4E4F534A))
        f.write(js)
        f.write(struct.pack('<II', len(bindata), 0x004E4942))
        f.write(bindata)
    return total
