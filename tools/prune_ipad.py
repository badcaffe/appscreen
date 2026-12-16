#!/usr/bin/env python3
"""Keep only the iPad body from models/ipad-pro-13in-black-m4.glb.

* drops the Apple Pencil group and the Magic-Keyboard case group
* bakes all node transforms into vertex data
* re-orients the tablet upright (screen facing +Z, +Y up, long side along X)
* rebuilds a minimal, clean GLB (no unused accessors / meshes / textures)

Usage:
  python3 tools/prune_ipad.py <src.glb> <dst.glb> [--keep-node N]
"""
import argparse, hashlib, json, math, os, sys
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from glb_tool import GLB, build_glb, DTYPE, NCOMP

CT = {np.dtype(np.uint8): 5121, np.dtype(np.uint16): 5123,
      np.dtype(np.uint32): 5125, np.dtype(np.float32): 5126}


def unit(v):
    v = np.asarray(v, dtype=np.float64)
    return v / np.linalg.norm(v)


def build(src, dst, keep_node, orientation='landscape'):
    g = GLB(src)
    nodes = g.j['nodes']
    W = g.world_matrices()

    keep = g.subtree(keep_node)
    # mesh nodes = descendants that carry a mesh
    mesh_nodes = [i for i in keep if 'mesh' in nodes[i]]
    print(f"[1] keep subtree root={keep_node} ({nodes[keep_node].get('name')}) "
          f"nodes={len(keep)} mesh_nodes={len(mesh_nodes)}")

    # ---------- gather world-space geometry ----------
    items = []      # (node_idx, prim_index, prim, world_positions)
    allP = []
    for nid in mesh_nodes:
        M = W[nid]
        for pi, prim in enumerate(nodes[nid]['mesh'] and g.j['meshes'][nodes[nid]['mesh']]['primitives']):
            pos = g.accessor_np(prim['attributes']['POSITION']).astype(np.float64)
            wp = pos @ M[:3, :3].T + M[:3, 3]
            items.append((nid, pi, prim, wp))
            allP.append(wp)
    allP = np.vstack(allP)

    # ---------- device frame from the dominant plane normal ----------
    # every slab of the tablet is parallel; take the median of per-primitive
    # smallest-variance axes (robust to tiny parts)
    normals = []
    for nid, pi, prim, wp in items:
        if len(wp) < 200:
            continue
        Q = wp - wp.mean(0)
        w, v = np.linalg.eigh(np.cov(Q.T))
        span = [float(np.ptp(Q @ v[:, i])) for i in range(3)]
        if span[0] < 0.2 * span[1] and span[0] < 0.2 * span[2]:
            normals.append(v[:, 0] * np.sign(v[:, 0] @ np.array([1.0, 0, 0])))
    n = unit(np.mean(normals, axis=0))
    # the tablet's long side is along model z: force the frame orthogonal to it
    z_dev = unit(np.array([0.0, 0.0, 1.0]))
    n = unit(n - z_dev * (n @ z_dev))
    e_len = unit(z_dev - n * (z_dev @ n))
    e_short = np.cross(n, e_len)
    print(f"[2] plane normal n={np.round(n,4)}  long axis={np.round(e_len,4)}")

    # ---------- which side is the screen? ----------
    # the front is the flat, full-size panel that sits most positive along n
    best = None
    for nid, pi, prim, wp in items:
        q_n = wp @ n
        span_n = float(np.ptp(q_n))
        span_a = float(np.ptp(wp @ e_len))
        span_b = float(np.ptp(wp @ e_short))
        if span_n < 0.003 and span_a > 0.24 and span_b > 0.17:
            if best is None or q_n.max() > best[1]:
                best = (nid, float(q_n.max()))
    front_sign = 1.0
    print(f"[3] front-most flat panel node={best[0]} at n={best[1]:.5f}; n points front")
    n = n * front_sign

    # re-orient: +Y up, screen towards +Z
    up = -e_short if (-e_short) @ np.array([0, 1.0, 0]) > 0 else e_short
    z_axis = n                              # screen normal
    if orientation == 'landscape':
        y_axis = unit(up - z_axis * (up @ z_axis))   # short side vertical
    else:
        y_axis = unit(e_len - z_axis * (e_len @ z_axis))  # long side vertical
        if y_axis @ up < 0:
            y_axis = -y_axis
    x_axis = np.cross(y_axis, z_axis)
    R = np.stack([x_axis, y_axis, z_axis])  # rows -> canonical components
    assert abs(np.linalg.det(R) - 1.0) < 1e-6, 'rotation is not proper' 
    print(f"[4] orientation={orientation} rotation det={np.linalg.det(R):+.3f}\n     {np.round(R,4).tolist()}")

    # ---------- bake ----------
    c = (allP.min(0) + allP.max(0)) / 2.0
    baked_min = np.array([np.inf] * 3)
    baked_max = np.array([-np.inf] * 3)
    for nid, pi, prim, wp in items:
        q = (wp - c) @ R.T
        baked_min = np.minimum(baked_min, q.min(0))
        baked_max = np.maximum(baked_max, q.max(0))

    # ---------- assemble new glTF ----------
    out = {
        'asset': dict(g.j.get('asset', {}), generator='appscreen prune_ipad.py'),
        'scene': 0,
        'scenes': [{'name': 'iPad', 'nodes': [0]}],
        'nodes': [{'name': 'iPad_Pro_13_M4'}],
        'meshes': [],
        'accessors': [],
        'bufferViews': [],
        'buffers': [],
        'materials': [],
        'textures': [],
        'images': [],
        'samplers': [],
    }
    binparts = []

    def _total():
        return sum(len(b) for b in binparts)

    def add_view(data, target=None):
        # keep every view 4-byte aligned
        off = _total()
        pad = (4 - off % 4) % 4
        if pad:
            binparts.append(b'\x00' * pad)
        offset = off + pad
        bv = {'buffer': 0, 'byteOffset': offset, 'byteLength': len(data)}
        if target:
            bv['target'] = target
        out['bufferViews'].append(bv)
        binparts.append(bytes(data))
        return len(out['bufferViews']) - 1

    def add_accessor(arr, ctype, atype, target):
        dt = np.dtype(ctype)
        data = arr.astype(dt).tobytes()
        bv = add_view(data, target)
        acc = {'bufferView': bv, 'componentType': CT[np.dtype(dt)], 'count': int(arr.shape[0]),
               'type': atype}
        if atype == 'VEC3' and np.issubdtype(dt, np.floating):
            acc['min'] = [float(x) for x in arr.min(0)]
            acc['max'] = [float(x) for x in arr.max(0)]
        out['accessors'].append(acc)
        return len(out['accessors']) - 1

    mat_map, tex_map, img_map, smp_map = {}, {}, {}, {}

    def map_image(i):
        if i in img_map:
            return img_map[i]
        im = g.j['images'][i]
        rec = {k: v for k, v in im.items() if k not in ('bufferView', 'uri')}
        if 'bufferView' in im:
            bv = g.j['bufferViews'][im['bufferView']]
            start = bv.get('byteOffset', 0)
            data = g.bin[start:start + bv['byteLength']]
            rec['bufferView'] = add_view(data)
        elif 'uri' in im:
            rec['uri'] = im['uri']
        out['images'].append(rec)
        img_map[i] = len(out['images']) - 1
        return img_map[i]

    def map_sampler(i):
        if i in smp_map:
            return smp_map[i]
        out['samplers'].append(dict(g.j['samplers'][i]))
        smp_map[i] = len(out['samplers']) - 1
        return smp_map[i]

    def map_texture(i):
        if i in tex_map:
            return tex_map[i]
        t = g.j['textures'][i]
        rec = {k: v for k, v in t.items() if k not in ('source', 'sampler')}
        if 'source' in t:
            rec['source'] = map_image(t['source'])
        if 'sampler' in t:
            rec['sampler'] = map_sampler(t['sampler'])
        out['textures'].append(rec)
        tex_map[i] = len(out['textures']) - 1
        return tex_map[i]

    TEX_KEYS = ('baseColorTexture', 'metallicRoughnessTexture', 'normalTexture',
                'occlusionTexture', 'emissiveTexture', 'specularGlossinessTexture',
                'diffuseTexture', 'sheenColorTexture', 'clearcoatTexture',
                'transmissionTexture', 'thicknessTexture')

    def remap_tex_refs(obj):
        if isinstance(obj, dict):
            for k, v in list(obj.items()):
                if k in TEX_KEYS and isinstance(v, dict) and 'index' in v:
                    v['index'] = map_texture(v['index'])
                else:
                    remap_tex_refs(v)
        elif isinstance(obj, list):
            for v in obj:
                remap_tex_refs(v)

    def map_material(i):
        if i in mat_map:
            return mat_map[i]
        m = g.j['materials'][i] if i is not None else {}
        rec = json.loads(json.dumps(m))
        out['materials'].append(rec)
        idx = len(out['materials']) - 1
        mat_map[i] = idx
        remap_tex_refs(rec)
        return idx

    # ---- meshes ----
    for nid, pi, prim, wp in items:
        attrs = {}
        M = W[nid]
        Rr = M[:3, :3]
        for name, acc_i in prim['attributes'].items():
            a = g.j['accessors'][acc_i]
            arr = g.accessor_np(acc_i)
            if name == 'POSITION':
                q = (arr.astype(np.float64) @ Rr.T + M[:3, 3])
                q = (q - c) @ R.T
                attrs[name] = add_accessor(q, np.float32, a['type'], 34962)
            elif name == 'NORMAL':
                q = arr.astype(np.float64) @ Rr.T
                q = q @ R.T
                q = q / np.maximum(np.linalg.norm(q, axis=1, keepdims=True), 1e-12)
                attrs[name] = add_accessor(q, np.float32, a['type'], 34962)
            elif name == 'TANGENT':
                q = np.array(arr, dtype=np.float64)
                q[:, :3] = (q[:, :3] @ Rr.T) @ R.T
                attrs[name] = add_accessor(q, np.float32, a['type'], 34962)
            else:                      # TEXCOORD_0/1, COLOR_0, ...
                attrs[name] = add_accessor(np.array(arr),
                                           arr.dtype if a['componentType'] != 5126 else np.float32,
                                           a['type'], 34962)
        new_prim = {'attributes': {k: attrs[k] for k in sorted(attrs)}}
        if 'indices' in prim:
            idx = g.accessor_np(prim['indices']).reshape(-1)
            if idx.max() < 65535:
                new_prim['indices'] = add_accessor(idx.astype(np.uint16), np.uint16, 'SCALAR', 34963)
            else:
                new_prim['indices'] = add_accessor(idx.astype(np.uint32), np.uint32, 'SCALAR', 34963)
        if prim.get('mode') is not None:
            new_prim['mode'] = prim['mode']
        if 'material' in prim:
            new_prim['material'] = map_material(prim['material'])
        for ext in ('extensions', 'extras'):
            if ext in prim:
                new_prim[ext] = prim[ext]
        out['meshes'].append({'name': g.j['meshes'][nodes[nid]['mesh']].get('name', ''),
                              'primitives': [new_prim]})
        out['nodes'].append({'name': 'iPad_part_%02d' % (len(out['meshes'])),
                             'mesh': len(out['meshes']) - 1})
    out['nodes'][0]['children'] = list(range(1, len(out['nodes'])))

    blob = b''.join(binparts)
    out['buffers'] = [{'byteLength': len(blob)}]
    if 'extensionsUsed' in g.j:
        out['extensionsUsed'] = list(g.j['extensionsUsed'])
    if 'extensionsRequired' in g.j:
        out['extensionsRequired'] = list(g.j['extensionsRequired'])

    size = build_glb(out, blob, dst)
    md5 = hashlib.md5(open(dst, 'rb').read()).hexdigest()
    print(f"[5] wrote {dst}  {size/1e6:.2f} MB  md5={md5}")
    print(f"[6] dims (X long, Y up, Z screen) = "
          f"{(baked_max-baked_min)*1000} mm  "
          f"bbox {np.round(baked_min,4)} .. {np.round(baked_max,4)}")
    print(f"    nodes={len(out['nodes'])} meshes={len(out['meshes'])} "
          f"materials={len(out['materials'])} images={len(out['images'])} "
          f"accessors={len(out['accessors'])}")
    return out


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('src')
    ap.add_argument('dst')
    ap.add_argument('--keep-node', type=int, default=37)
    ap.add_argument('--orientation', default='portrait', choices=['portrait', 'landscape'])
    a = ap.parse_args()
    build(a.src, a.dst, a.keep_node, a.orientation)
