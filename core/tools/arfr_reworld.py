#!/usr/bin/env python3
"""Moves the ground truth of a synthetic frame file into another world, as a phone recording with an outside
reference (ARCore) has it, to check tracker_replay's "gtFrame":"world" mode against the original answer.

    arfr_reworld.py IN.arfr OUT.arfr [--scale K] [--camera-turn DEG] [--drop-every N]

The reference world is the map turned and moved by a fixed rigid transform and stretched by K (reference metres
per map metre); the reference camera's axes are turned by DEG about its optical axis (sensor vs display
orientation); every N-th frame gets no reference (zero rotation). tracker_replay on OUT should then print errors
no larger than on IN (the fit can only lower them), a native scale of about 1/K, and a camera rotation of about DEG.
"""
import json
import math
import struct
import sys


def rot(axis, deg):
    x, y, z = axis
    n = math.sqrt(x * x + y * y + z * z)
    x, y, z = x / n, y / n, z / n
    a = math.radians(deg)
    c, s, C = math.cos(a), math.sin(a), 1 - math.cos(a)
    return [x * x * C + c, x * y * C - z * s, x * z * C + y * s,
            y * x * C + z * s, y * y * C + c, y * z * C - x * s,
            z * x * C - y * s, z * y * C + x * s, z * z * C + c]


def mul(A, B):
    return [sum(A[r * 3 + k] * B[k * 3 + c] for k in range(3)) for r in range(3) for c in range(3)]


def apply(A, v):
    return [A[r * 3] * v[0] + A[r * 3 + 1] * v[1] + A[r * 3 + 2] * v[2] for r in range(3)]


def main():
    args = sys.argv[1:]
    if len(args) < 2:
        sys.exit(__doc__)
    src, dst = args[0], args[1]
    opts = dict(zip(args[2::2], args[3::2]))
    k = float(opts.get('--scale', 1))
    turn = float(opts.get('--camera-turn', 0))
    drop = int(opts.get('--drop-every', 0))

    data = open(src, 'rb').read()
    magic = data[:6]
    if magic not in (b'ARFR1\n', b'ARFR2\n'):
        sys.exit('not an ARFR file')
    v2 = magic == b'ARFR2\n'
    (jl,) = struct.unpack_from('<I', data, 6)
    head = json.loads(data[10:10 + jl])
    W, H, frames = head['width'], head['height'], head['frames']
    head['gtFrame'] = 'world'
    head['scenario'] = head.get('scenario', '?') + '-world'
    newhead = json.dumps(head, separators=(',', ':')).encode()

    # world_from_map: turned 37° about a tilted axis and moved; the reference's metres are K map metres... i.e.
    # a reference centre is K · (R_wm · c_map + t_wm).
    R_wm = rot((0.3, 1.0, -0.2), 37)
    t_wm = [1.7, -0.4, 2.3]
    R_mw = [R_wm[c * 3 + r] for r in range(3) for c in range(3)]
    Cturn = rot((0, 0, 1), turn)

    out = bytearray(magic)
    out += struct.pack('<I', len(newhead)) + newhead
    pos = 10 + jl
    for i in range(frames):
        t = struct.unpack_from('<d', data, pos)[0]
        gt = struct.unpack_from('<12d', data, pos + 8)
        R, tv = list(gt[:9]), list(gt[9:])
        # centre in the map, then in the reference world
        c = [-(R[0] * tv[0] + R[3] * tv[1] + R[6] * tv[2]),
             -(R[1] * tv[0] + R[4] * tv[1] + R[7] * tv[2]),
             -(R[2] * tv[0] + R[5] * tv[1] + R[8] * tv[2])]
        cw = [k * v for v in [a + b for a, b in zip(apply(R_wm, c), t_wm)]]
        Rcw = mul(Cturn, mul(R, R_mw))
        tcw = [-v for v in apply(Rcw, cw)]
        if drop and i % drop == drop - 1:
            Rcw, tcw = [0.0] * 9, [0.0] * 3
        out += struct.pack('<d', t) + struct.pack('<12d', *(Rcw + tcw))
        p = pos + 8 + 96
        p += 1
        (nm,) = struct.unpack_from('<I', data, p)
        p += 4 + nm * 68
        if v2:
            (ni,) = struct.unpack_from('<I', data, p)
            p += 4 + ni * 56
        p += W * H + 2 + 96
        out += data[pos + 8 + 96:p]
        pos = p
    open(dst, 'wb').write(out)


if __name__ == '__main__':
    main()
