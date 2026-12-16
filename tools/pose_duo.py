#!/usr/bin/env python3
"""Pose the folding phone (models/iphone-duo.glb) at an arbitrary open angle.

The source scene holds four copies of the same phone (two flat, two folded
~111 deg).  This script takes ONE of them, rebuilds the pose from its flat
half + hinge, and writes a clean single-device GLB:

  x  -> width (hinge axis is along this axis after reframing)
  y  -> height
  z  -> thickness, screen facing +Z

Usage:
  python3 tools/pose_duo.py models/iphone-duo.glb out.glb --angle 120
  python3 tools/pose_duo.py ... --angle 180 --crease 0.035
"""
import argparse, hashlib, json, os, sys
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from glb_tool import GLB, build_glb

CT = {np.dtype(np.uint8): 5121, np.dtype(np.uint16): 5123,
      np.dtype(np.uint32): 5125, np.dtype(np.float32): 5126}


def smoothstep(t):
    t = np.clip(t, 0.0, 1.0)
    return t * t * (3 - 2 * t)


def rot2(x, y, ang):
    c, s = np.cos(ang), np.sin(ang)
    return x * c - y * s, x * s + y * c


def gather(g, inst):
    """Return per-primitive dicts with vertices/normals/tangents/uv in instance frame."""
    L = np.linalg.inv(g.world_matrices()[inst])
    W = g.world_matrices()
    nodes = g.j['nodes']
    out = []
    for nid in g.subtree(inst):
        if 'mesh' not in nodes[nid]:
            continue
        M = L @ W[nid]
        R3 = M[:3, :3]
        for pi, prim in enumerate(g.j['meshes'][nodes[nid]['mesh']]['primitives']):
            P = g.accessor_np(prim['attributes']['POSITION']).astype(np.float64)
            Pw = P @ R3.T + M[:3, 3]
            rec = {'node': nid, 'prim': prim, 'P': Pw,
                   'idx': g.accessor_np(prim['indices']).reshape(-1) if 'indices' in prim else None}
            if 'NORMAL' in prim['attributes']:
                N = g.accessor_np(prim['attributes']['NORMAL']).astype(np.float64)
                rec['N'] = N @ R3.T
            for k in ('TEXCOORD_0', 'TEXCOORD_1'):
                if k in prim['attributes']:
                    rec[k] = np.array(g.accessor_np(prim['attributes'][k]))
            if 'TANGENT' in prim['attributes']:
                T = np.array(g.accessor_np(prim['attributes']['TANGENT']), dtype=np.float64)
                T[:, :3] = T[:, :3] @ R3.T
                rec['TANGENT'] = T
            out.append(rec)
    return out


def pose(items, open_deg, crease, hinge_x=0.0):
    """Fold everything with y<0 about the z-axis line through (hinge_x, 0)."""
    phi = np.radians(180.0 - open_deg)        # fold amount, closed = 180 deg
    alpha = -phi                              # matches the author's -69.19 deg at 111 deg
    for it in items:
        P = it['P'].copy()
        ymin, ymax = P[:, 1].min(), P[:, 1].max()
        if ymax <= 1e-7:                       # right half: full rotation
            ang = np.full(len(P), alpha)
        elif ymin >= -1e-7:                    # left half: untouched
            ang = np.zeros(len(P))
        elif (ymax - ymin) < 0.06:             # hinge cover: rigid at half angle
            ang = np.full(len(P), alpha * 0.5)
        else:                                  # flexible display: bend
            # full rotation on the folding half (y<-crease), none on y>+crease
            u = (crease - P[:, 1]) / (2 * crease)
            ang = alpha * smoothstep(u)
        P[:, 0] -= hinge_x
        nx, ny = rot2(P[:, 0], P[:, 1], ang)
        P[:, 0], P[:, 1] = nx + hinge_x, ny
        it['P'] = P
        if 'N' in it:
            N = it['N']
            nx, ny = rot2(N[:, 0], N[:, 1], ang)
            N = np.stack([nx, ny, N[:, 2]], 1)
            it['N'] = N / np.maximum(np.linalg.norm(N, axis=1, keepdims=True), 1e-12)
        if 'TANGENT' in it:
            T = it['TANGENT']
            nx, ny = rot2(T[:, 0], T[:, 1], ang)
            T[:, 0], T[:, 1] = nx, ny
            it['TANGENT'] = T
    return items


def emit(g, items, dst, scale=None, target_long_m=0.160, center=True):
    # canonical frame: screen faces +Z, UI-up along Y, device long side along X
    # (the source screen content is authored with its "up" along local -z)
    RF = np.array([[0., 1., 0.], [0., 0., -1.], [-1., 0., 0.]])
    allP = np.vstack([(it['P'] @ RF.T) for it in items])
    mn, mx = allP.min(0), allP.max(0)
    if scale is None:
        scale = target_long_m / max(mx[0] - mn[0], mx[1] - mn[1])
    off = -(mn + mx) / 2 * scale if center else np.zeros(3)

    out = {
        'asset': dict(g.j.get('asset', {}), generator='appscreen pose_duo.py'),
        'scene': 0, 'scenes': [{'name': 'Scene', 'nodes': [0]}],
        'nodes': [{'name': 'iPhone_Duo'}],
        'meshes': [], 'accessors': [], 'bufferViews': [], 'buffers': [],
        'materials': [], 'textures': [], 'images': [], 'samplers': [],
    }
    blob = []

    def add_view(data, target=None):
        off_ = sum(len(b) for b in blob)
        pad = (4 - off_ % 4) % 4
        if pad:
            blob.append(b'\x00' * pad)
        bv = {'buffer': 0, 'byteOffset': off_ + pad, 'byteLength': len(data)}
        if target:
            bv['target'] = target
        out['bufferViews'].append(bv)
        blob.append(bytes(data))
        return len(out['bufferViews']) - 1

    def add_acc(arr, ctype, atype, target, bounds=False):
        dt = np.dtype(ctype)
        bv = add_view(arr.astype(dt).tobytes(), target)
        acc = {'bufferView': bv, 'componentType': CT[np.dtype(dt)], 'count': int(arr.shape[0]), 'type': atype}
        if bounds:
            acc['min'] = [float(x) for x in arr.min(0)]
            acc['max'] = [float(x) for x in arr.max(0)]
        out['accessors'].append(acc)
        return len(out['accessors']) - 1

    mat_map, tex_map, img_map, smp_map = {}, {}, {}, {}

    def m_image(i):
        if i in img_map:
            return img_map[i]
        im = g.j['images'][i]
        rec = {k: v for k, v in im.items() if k not in ('bufferView', 'uri')}
        if 'bufferView' in im:
            bv = g.j['bufferViews'][im['bufferView']]
            s = bv.get('byteOffset', 0)
            rec['bufferView'] = add_view(g.bin[s:s + bv['byteLength']])
        elif 'uri' in im:
            rec['uri'] = im['uri']
        out['images'].append(rec)
        img_map[i] = len(out['images']) - 1
        return img_map[i]

    def m_sampler(i):
        if i in smp_map:
            return smp_map[i]
        out['samplers'].append(dict(g.j['samplers'][i]))
        smp_map[i] = len(out['samplers']) - 1
        return smp_map[i]

    def m_texture(i):
        if i in tex_map:
            return tex_map[i]
        t = g.j['textures'][i]
        rec = {k: v for k, v in t.items() if k not in ('source', 'sampler')}
        if 'source' in t:
            rec['source'] = m_image(t['source'])
        if 'sampler' in t:
            rec['sampler'] = m_sampler(t['sampler'])
        out['textures'].append(rec)
        tex_map[i] = len(out['textures']) - 1
        return tex_map[i]

    TEX = ('baseColorTexture', 'metallicRoughnessTexture', 'normalTexture', 'occlusionTexture',
           'emissiveTexture', 'diffuseTexture', 'specularGlossinessTexture', 'clearcoatTexture',
           'clearcoatNormalTexture', 'clearcoatRoughnessTexture', 'transmissionTexture',
           'thicknessTexture', 'sheenColorTexture', 'iridescenceTexture')

    def remap(o):
        if isinstance(o, dict):
            for k, v in list(o.items()):
                if k in TEX and isinstance(v, dict) and 'index' in v:
                    v['index'] = m_texture(v['index'])
                else:
                    remap(v)
        elif isinstance(o, list):
            for v in o:
                remap(v)

    def m_material(i):
        if i is None:
            return None
        if i in mat_map:
            return mat_map[i]
        rec = json.loads(json.dumps(g.j['materials'][i]))
        out['materials'].append(rec)
        mat_map[i] = len(out['materials']) - 1
        remap(rec)
        return mat_map[i]

    for k, it in enumerate(items):
        prim = it['prim']
        attrs = {}
        P = it['P'] @ RF.T * scale + off
        attrs['POSITION'] = add_acc(P, np.float32, 'VEC3', 34962, True)
        if 'N' in it:
            N = it['N'] @ RF.T
            N /= np.maximum(np.linalg.norm(N, axis=1, keepdims=True), 1e-12)
            attrs['NORMAL'] = add_acc(N, np.float32, 'VEC3', 34962)
        if 'TANGENT' in it:
            T = it['TANGENT'].copy()
            T[:, :3] = T[:, :3] @ RF.T
            T[:, :3] /= np.maximum(np.linalg.norm(T[:, :3], axis=1, keepdims=True), 1e-12)
            attrs['TANGENT'] = add_acc(T, np.float32, 'VEC4', 34962)
        for kk in ('TEXCOORD_0', 'TEXCOORD_1'):
            if kk in it:
                attrs[kk] = add_acc(it[kk], np.float32, 'VEC2', 34962)
        np_ = {'attributes': attrs}
        if it['idx'] is not None:
            idx = it['idx']
            ct = np.uint16 if idx.max() < 65535 else np.uint32
            np_['indices'] = add_acc(idx.astype(ct), ct, 'SCALAR', 34963)
        if prim.get('mode') is not None:
            np_['mode'] = prim['mode']
        if 'material' in prim:
            np_['material'] = m_material(prim['material'])
        out['meshes'].append({'name': 'part_%02d' % (k + 1), 'primitives': [np_]})
        out['nodes'].append({'name': 'part_%02d' % (k + 1), 'mesh': len(out['meshes']) - 1})
    out['nodes'][0]['children'] = list(range(1, len(out['nodes'])))

    data = b''.join(blob)
    out['buffers'] = [{'byteLength': len(data)}]
    for k in ('extensionsUsed', 'extensionsRequired'):
        if k in g.j:
            out[k] = list(g.j[k])
    size = build_glb(out, data, dst)
    mn2 = np.array([1e9] * 3)
    mx2 = np.array([-1e9] * 3)
    for m in out['meshes']:
        for pr in m['primitives']:
            a = out['accessors'][pr['attributes']['POSITION']]
            mn2 = np.minimum(mn2, a['min'])
            mx2 = np.maximum(mx2, a['max'])
    print(f"[out] {dst}  {size/1e6:.2f} MB  md5={hashlib.md5(open(dst,'rb').read()).hexdigest()[:12]}  "
          f"size_mm={np.round((mx2-mn2)*1000,1)}  center_mm={np.round((mn2+mx2)/2*1000,1)}  "
          f"parts={len(out['meshes'])}  tris={sum(out['accessors'][pr['indices']]['count']//3 for m in out['meshes'] for pr in m['primitives'])}")
    return out


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('src')
    ap.add_argument('dst')
    ap.add_argument('--angle', type=float, required=True, help='open angle in degrees (180 = flat)')
    ap.add_argument('--crease', type=float, default=0.035, help='half width of the bend zone (model units)')
    ap.add_argument('--instance', type=int, default=58, help='node index of the flat phone to reuse')
    ap.add_argument('--no-center', action='store_true')
    ap.add_argument('--long-mm', type=float, default=160.0, help='long side of the *flat* device in mm')
    a = ap.parse_args()
    g = GLB(a.src)
    items = gather(g, a.instance)
    # one scale for every pose: derived from the flat device, so the three
    # exports are directly comparable
    flat = np.vstack([it['P'] for it in items])
    RF0 = np.array([[0., 1., 0.], [0., 0., -1.], [-1., 0., 0.]])
    fq = flat @ RF0.T
    ext = fq.max(0) - fq.min(0)
    scale = a.long_mm / 1000.0 / max(ext[0], ext[1])
    print(f"[fit] flat looks like {np.round(ext*1000*scale,1)} mm  scale={scale:.5f}")
    pose(items, a.angle, a.crease)
    emit(g, items, a.dst, scale=scale, center=not a.no_center)
