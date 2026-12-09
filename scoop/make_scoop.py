#!/usr/bin/env python3
"""Generate a printable scoop STL (cup + flat paddle handle). No dependencies except numpy.

Usage: python3 make_scoop.py [volume_ml] [output.stl]
Default: 80 ml, which is ~32 g of whey at ~0.40 g/ml bulk density.
Weigh a level scoop and rescale volume_ml by (32 / measured_grams).
"""
import sys
import numpy as np

vol_ml = float(sys.argv[1]) if len(sys.argv) > 1 else 80.0
out = sys.argv[2] if len(sys.argv) > 2 else f"scoop_{vol_ml:g}ml.stl"

ID = 50.0        # inner diameter, mm
WALL = 1.6       # wall thickness, mm (4 perimeters @ 0.4 nozzle)
FLOOR = 2.0      # floor thickness, mm
HANDLE_LEN = 75  # handle length beyond cup wall, mm
HANDLE_T = 6     # handle thickness, mm (a full-height flat paddle, so it prints with no supports)
N = 160          # segments around the cup

ri = ID / 2
ro = ri + WALL
depth = vol_ml * 1000.0 / (np.pi * ri * ri)   # inner depth for the requested volume
H = depth + FLOOR                              # outer height

# Revolved cup profile (r, z), counter-clockwise in the r-z plane
prof = [(0, 0), (ro, 0), (ro, H), (ri, H), (ri, FLOOR), (0, FLOOR)]

tris = []
ang = np.linspace(0, 2 * np.pi, N, endpoint=False)
def pt(r, z, a):
    return np.array([r * np.cos(a), r * np.sin(a), z])
for (r1, z1), (r2, z2) in zip(prof, prof[1:] + prof[:1]):
    if r1 == 0 and r2 == 0:
        continue
    for i in range(N):
        a, b = ang[i], ang[(i + 1) % N]
        p1a, p1b = pt(r1, z1, a), pt(r1, z1, b)
        p2a, p2b = pt(r2, z2, a), pt(r2, z2, b)
        if r1 == 0:
            tris.append((p1a, p2b, p2a))
        elif r2 == 0:
            tris.append((p1a, p1b, p2a))
        else:
            tris.append((p1a, p1b, p2b))
            tris.append((p1a, p2b, p2a))

# Handle: box starting inside the cup wall (so it never intrudes into the cavity)
x0, x1 = ro - WALL / 2, ro + HANDLE_LEN
y0, y1 = -HANDLE_T / 2, HANDLE_T / 2
z0, z1 = 0.0, H
v = np.array([[x0,y0,z0],[x1,y0,z0],[x1,y1,z0],[x0,y1,z0],
              [x0,y0,z1],[x1,y0,z1],[x1,y1,z1],[x0,y1,z1]])
faces = [(0,3,2),(0,2,1),(4,5,6),(4,6,7),(0,1,5),(0,5,4),
         (1,2,6),(1,6,5),(2,3,7),(2,7,6),(3,0,4),(3,4,7)]
for f in faces:
    tris.append(tuple(v[i] for i in f))

T = np.array(tris)  # (n,3,3)

# Orientation check: signed volume must be positive for each shell
def signed_vol(t):
    return np.einsum('ij,ij->i', t[:, 0], np.cross(t[:, 1], t[:, 2])).sum() / 6
n_cup = len(tris) - 12
if signed_vol(T[:n_cup]) < 0:
    T[:n_cup] = T[:n_cup][:, ::-1]
if signed_vol(T[n_cup:]) < 0:
    T[n_cup:] = T[n_cup:][:, ::-1]

# Write ASCII STL
with open(out, "w") as f:
    f.write("solid scoop\n")
    for t in T:
        n = np.cross(t[1] - t[0], t[2] - t[0])
        n = n / (np.linalg.norm(n) or 1)
        f.write(f"facet normal {n[0]:.6f} {n[1]:.6f} {n[2]:.6f}\n outer loop\n")
        for p in t:
            f.write(f"  vertex {p[0]:.4f} {p[1]:.4f} {p[2]:.4f}\n")
        f.write(" endloop\nendfacet\n")
    f.write("endsolid scoop\n")

print(f"{out}: capacity {vol_ml:g} ml | inner Ø{ID:g} x {depth:.1f} mm deep | "
      f"overall {ro*2 + HANDLE_LEN:.0f} x {ro*2:.0f} x {H:.1f} mm")
