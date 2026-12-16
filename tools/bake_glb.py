#!/usr/bin/env python3
"""Generic GLB surgery: drop subtrees, bake transforms, normalize scale/center.

Example (drop the Apple Pencil meshes of the 11" iPad, scale by body width):

  python3 tools/bake_glb.py models/ipad-pro-11inch.glb out.glb \
      --drop-nodes 63,64,67,69,72,74,76,78,80,82,84 \
      --fit-axis x --fit-mm 178.5 --center
"""
import argparse, hashlib, json, os, sys
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from glb_tool import GLB, build_glb

CT = {np.dtype(np.uint8): 5121, np.dtype(np.uint16): 5123,
      np.dtype(np.uint32): 5125, np.dtype(np.float32): 5126}


def run(src, dst, drop_nodes, fit_axis=None, fit_mm=None, scale=None, center=True):
    g = GLB(src)
    nodes = g.j['nodes']
    W = g.world_matrices()

    dropped = set()
    for n in drop_nodes:
        dropped.update(g.subtree(n))
    keep_mesh_nodes = [i for i in W
                       if i not in dropped and 'mesh' in nodes[i]]
    keep_mesh_nodes.sort()
    print(f"[1] dropped {len(dropped)} nodes, keep {len(keep_mesh_nodes)} mesh nodes")

    items = []
    for nid in keep_mesh_nodes:
        M = W[nid]
        for pi, prim in enumerate(g.j['meshes'][nodes[nid]['mesh']]['primitives']):
            P = g.accessor_np(prim['attributes']['POSITION']).astype(np.float64)
            Pw = P @ M[:3, :3].T + M[:3, 3]
            items.append((nid, pi, prim, Pw))
    allP = np.vstack([it[3] for it in items])
    mn, mx = allP.min(0), allP.max(0)
    size = mx - mn
    print(f"[2] bbox before: size={np.round(size,4)}  min={np.round(mn,3)} max={np.round(mx,3)}")

    if scale is None:
        ax = 'xyz'.index(fit_axis)
        scale = (fit_mm / 1000.0) / size[ax]
    print(f"[3] scale={scale:.6f}  (fit {fit_axis}={fit_mm} mm)")

    c = (mn + mx) / 2.0 if center else np.zeros(3)
    off = -c * scale

    out = {
        'asset': dict(g.j.get('asset', {}), generator='appscreen bake_glb.py'),
        'scene': 0,
        'scenes': [{'name': 'Scene', 'nodes': [0]}],
        'nodes': [{'name': 'root'}],
        'meshes': [], 'accessors': [], 'bufferViews': [], 'buffers': [],
        'materials': [], 'textures': [], 'images': [], 'samplers': [],
    }
    binparts = []

    def _total():
        return sum(len(b) for b in binparts)

    def add_view(data, target=None):
        off_ = _total()
        pad = (4 - off_ % 4) % 4
        if pad:
            binparts.append(b'\x00' * pad)
        offset = off_ + pad
        bv = {'buffer': 0, 'byteOffset': offset, 'byteLength': len(data)}
        if target:
            bv['target'] = target
        out['bufferViews'].append(bv)
        binparts.append(bytes(data))
        return len(out['bufferViews']) - 1

    def add_accessor(arr, ctype, atype, target, with_bounds=False):
        dt = np.dtype(ctype)
        bv = add_view(arr.astype(dt).tobytes(), target)
        acc = {'bufferView': bv, 'componentType': CT[np.dtype(dt)],
               'count': int(arr.shape[0]), 'type': atype}
        if with_bounds:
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
            st = bv.get('byteOffset', 0)
            rec['bufferView'] = add_view(g.bin[st:st + bv['byteLength']])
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

    def remap(obj):
        if isinstance(obj, dict):
            for k, v in list(obj.items()):
                if k in TEX_KEYS and isinstance(v, dict) and 'index' in v:
                    v['index'] = map_texture(v['index'])
                else:
                    remap(v)
        elif isinstance(obj, list):
            for v in obj:
                remap(v)

    def map_material(i):
        if i is None:
            return None
        if i in mat_map:
            return mat_map[i]
        rec = json.loads(json.dumps(g.j['materials'][i]))
        out['materials'].append(rec)
        idx = len(out['materials']) - 1
        mat_map[i] = idx
        remap(rec)
        return idx

    for nid, pi, prim, Pw in items:
        M = W[nid]
        R3 = M[:3, :3]
        attrs = {}
        for name, acc_i in prim['attributes'].items():
            a = g.j['accessors'][acc_i]
            arr = g.accessor_np(acc_i)
            if name == 'POSITION':
                q = (arr.astype(np.float64) @ R3.T + M[:3, 3]) * scale + off
                attrs[name] = add_accessor(q, np.float32, a['type'], 34962, True)
            elif name == 'NORMAL':
                q = (arr.astype(np.float64) @ R3.T)
                q /= np.maximum(np.linalg.norm(q, axis=1, keepdims=True), 1e-12)
                attrs[name] = add_accessor(q, np.float32, a['type'], 34962)
            elif name == 'TANGENT':
                q = np.array(arr, dtype=np.float64)
                q[:, :3] = q[:, :3] @ R3.T
                q[:, :3] /= np.maximum(np.linalg.norm(q[:, :3], axis=1, keepdims=True), 1e-12)
                attrs[name] = add_accessor(q, np.float32, a['type'], 34962)
            else:
                attrs[name] = add_accessor(np.array(arr),
                                           np.float32 if a['componentType'] == 5126 else np.dtype(
                                               {5121: np.uint8, 5123: np.uint16, 5125: np.uint32}[a['componentType']]),
                                           a['type'], 34962)
        new_prim = {'attributes': {k: attrs[k] for k in sorted(attrs)}}
        if 'indices' in prim:
            idx = g.accessor_np(prim['indices']).reshape(-1)
            ct = np.uint16 if idx.max() < 65535 else np.uint32
            new_prim['indices'] = add_accessor(idx.astype(ct), ct, 'SCALAR', 34963)
        if prim.get('mode') is not None:
            new_prim['mode'] = prim['mode']
        if 'material' in prim:
            new_prim['material'] = map_material(prim['material'])
        for ext in ('extensions', 'extras'):
            if ext in prim:
                new_prim[ext] = prim[ext]
        out['meshes'].append({'name': g.j['meshes'][nodes[nid]['mesh']].get('name', ''),
                              'primitives': [new_prim]})
        out['nodes'].append({'name': nodes[nid].get('name', 'mesh') + '_baked',
                             'mesh': len(out['meshes']) - 1})
    out['nodes'][0]['children'] = list(range(1, len(out['nodes'])))

    blob = b''.join(binparts)
    out['buffers'] = [{'byteLength': len(blob)}]
    for k in ('extensionsUsed', 'extensionsRequired'):
        if k in g.j:
            out[k] = list(g.j[k])

    size_out = build_glb(out, blob, dst)

    # report
    mn2 = np.array([1e9] * 3)
    mx2 = np.array([-1e9] * 3)
    for m in out['meshes']:
        for pr in m['primitives']:
            a = out['accessors'][pr['attributes']['POSITION']]
            mn2 = np.minimum(mn2, a['min'])
            mx2 = np.maximum(mx2, a['max'])
    print(f"[4] wrote {dst}  {size_out/1e6:.2f} MB  md5={hashlib.md5(open(dst,'rb').read()).hexdigest()}")
    print(f"[5] bbox after: size_mm={np.round((mx2-mn2)*1000,1)}  center_mm={np.round((mn2+mx2)/2*1000,1)}")
    print(f"    nodes={len(out['nodes'])} meshes={len(out['meshes'])} materials={len(out['materials'])} "
          f"images={len(out['images'])} tris={sum(out['accessors'][pr['indices']]['count']//3 for m in out['meshes'] for pr in m['primitives'])}")
    return out


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('src')
    ap.add_argument('dst')
    ap.add_argument('--drop-nodes', default='')
    ap.add_argument('--fit-axis', default=None, choices=['x', 'y', 'z'])
    ap.add_argument('--fit-mm', type=float, default=None)
    ap.add_argument('--scale', type=float, default=None)
    ap.add_argument('--no-center', action='store_true')
    a = ap.parse_args()
    drop = [int(x) for x in a.drop_nodes.split(',') if x.strip()]
    run(a.src, a.dst, drop, a.fit_axis, a.fit_mm, a.scale, not a.no_center)
