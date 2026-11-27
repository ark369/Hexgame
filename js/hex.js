/**
 * Flat-top axial hexagon geometry utilities matching Hexcells Infinite.
 *
 * Coordinate system:
 *   Flat-top hexagons: horizontal top & bottom edges, vertices at 0, 60, 120, 180, 240, 300 deg.
 *   Axial (q, r) with s = -q - r.
 *   - Vertical column (going South): dq = 0, dr = +1
 *   - SE diagonal (going Down-Right): dq = +1, dr = 0
 *   - SW diagonal (going Down-Left):  dq = -1, dr = +1
 */

export const SQRT3 = Math.sqrt(3);

// 6 clockwise neighbors starting at North (0: N, 1: NE, 2: SE, 3: S, 4: SW, 5: NW)
export const RING_DIRS = [
  { dq: 0, dr: -1, name: 'N' },
  { dq: 1, dr: -1, name: 'NE' },
  { dq: 1, dr: 0, name: 'SE' },
  { dq: 0, dr: 1, name: 'S' },
  { dq: -1, dr: 1, name: 'SW' },
  { dq: -1, dr: 0, name: 'NW' },
];

// The 3 Hexcells line clue directions
export const LINE_DIRS = [
  { id: 'col', dq: 0, dr: 1, angleDeg: 0, label: 'Column' },       // Vertical ↓
  { id: 'se',  dq: 1, dr: 0, angleDeg: -60, label: 'SE Diagonal' }, // Down-Right ↘
  { id: 'sw',  dq: -1, dr: 1, angleDeg: 60, label: 'SW Diagonal' }, // Down-Left ↙
];

export function coordKey(q, r) {
  return `${q},${r}`;
}

export function hexDistance(q1, r1, q2, r2) {
  const dq = q1 - q2;
  const dr = r1 - r2;
  const ds = -(q1 + r1) - -(q2 + r2);
  return Math.max(Math.abs(dq), Math.abs(dr), Math.abs(ds));
}

/**
 * Converts axial (q, r) to pixel center (x, y) for flat-top hexes.
 * `spacing` is the center-to-vertex pitch (radius + half-gap).
 */
export function axialToPixel(q, r, spacing = 1) {
  const x = spacing * 1.5 * q;
  const y = spacing * SQRT3 * (r + q * 0.5);
  return { x, y };
}

/**
 * Inverse of axialToPixel with exact cube rounding.
 */
export function pixelToAxial(x, y, spacing = 1) {
  const qf = ((2 / 3) * x) / spacing;
  const rf = ((-1 / 3) * x + (SQRT3 / 3) * y) / spacing;
  const sf = -qf - rf;

  let q = Math.round(qf);
  let r = Math.round(rf);
  let s = Math.round(sf);

  const qDiff = Math.abs(q - qf);
  const rDiff = Math.abs(r - rf);
  const sDiff = Math.abs(s - sf);

  if (qDiff > rDiff && qDiff > sDiff) {
    q = -r - s;
  } else if (rDiff > sDiff) {
    r = -q - s;
  }
  return { q, r };
}

/**
 * Returns the 6 vertices of a flat-top hexagon centered at (cx, cy) with radius R.
 * Vertex 0 is Right (0 deg), going clockwise in screen coordinates (+y down):
 *   0: 0 deg (E), 1: 60 deg (SE), 2: 120 deg (SW), 3: 180 deg (W), 4: 240 deg (NW), 5: 300 deg (NE)
 */
export function hexVertices(cx, cy, R) {
  const pts = [];
  for (let i = 0; i < 6; i++) {
    const rad = (Math.PI / 3) * i;
    pts.push({
      x: cx + R * Math.cos(rad),
      y: cy + R * Math.sin(rad),
    });
  }
  return pts;
}

/**
 * Returns an SVG polygon points string for a flat-top hexagon.
 */
export function hexPointsString(cx, cy, R) {
  return hexVertices(cx, cy, R)
    .map((p) => `${p.x.toFixed(2)},${p.y.toFixed(2)}`)
    .join(' ');
}

/**
 * Returns the 18 offsets (dq, dr) at hex distance 1 or 2 (blue flower scope, excluding center).
 */
export const FLOWER_OFFSETS = (() => {
  const list = [];
  for (let dq = -2; dq <= 2; dq++) {
    for (let dr = -2; dr <= 2; dr++) {
      const dist = hexDistance(0, 0, dq, dr);
      if (dist >= 1 && dist <= 2) {
        list.push({ dq, dr });
      }
    }
  }
  return list;
})();

/**
 * Computes the closed outer boundary SVG path around the 19-hex radius-2 flower
 * centered at (cq, cr). Returns an SVG path string `M ... L ... Z`.
 */
export function computeFlowerOutlinePath(cq, cr, spacing, hexRadius) {
  // Collect all 19 hexes in the flower (distance <= 2)
  const inFlower = new Set();
  const hexes = [];
  for (let dq = -2; dq <= 2; dq++) {
    for (let dr = -2; dr <= 2; dr++) {
      if (hexDistance(0, 0, dq, dr) <= 2) {
        const q = cq + dq;
        const r = cr + dr;
        inFlower.add(coordKey(q, r));
        hexes.push({ q, r });
      }
    }
  }

  // Mapping from RING_DIRS index (0:N, 1:NE, 2:SE, 3:S, 4:SW, 5:NW)
  // to the vertex pair (startIdx, endIdx) going clockwise along that outer edge:
  // Vertices in screen coords (+y down):
  //   0: 0° (E), 1: 60° (SE corner), 2: 120° (SW corner),
  //   3: 180° (W), 4: 240° (NW corner), 5: 300° (NE corner)
  // Edge normals:
  //   4->5: top edge (N)   -> dir 0 (N)
  //   5->0: top-right (NE) -> dir 1 (NE)
  //   0->1: bot-right (SE) -> dir 2 (SE)
  //   1->2: bottom (S)     -> dir 3 (S)
  //   2->3: bot-left (SW)  -> dir 4 (SW)
  //   3->4: top-left (NW)  -> dir 5 (NW)
  const DIR_TO_EDGE = [
    [4, 5], // N
    [5, 0], // NE
    [0, 1], // SE
    [1, 2], // S
    [2, 3], // SW
    [3, 4], // NW
  ];

  // Exact `spacing` makes adjacent hexes share exact vertices so boundary edges chain seamlessly;
  // since rendered hex tiles have radius ~0.90*spacing, this cleanly wraps outside all 19 tiles.
  const outlineR = spacing;
  const edgeMap = new Map();
  const ptKey = (p) => `${Math.round(p.x * 10)},${Math.round(p.y * 10)}`;

  for (const h of hexes) {
    const center = axialToPixel(h.q, h.r, spacing);
    const verts = hexVertices(center.x, center.y, outlineR);
    for (let d = 0; d < 6; d++) {
      const nq = h.q + RING_DIRS[d].dq;
      const nr = h.r + RING_DIRS[d].dr;
      if (!inFlower.has(coordKey(nq, nr))) {
        const [v1Idx, v2Idx] = DIR_TO_EDGE[d];
        const p1 = verts[v1Idx];
        const p2 = verts[v2Idx];
        edgeMap.set(ptKey(p1), { p1, p2, nextKey: ptKey(p2) });
      }
    }
  }

  // Trace the closed loop
  if (edgeMap.size === 0) return '';
  const ordered = [];
  let startKey = edgeMap.keys().next().value;
  let currKey = startKey;
  const visited = new Set();
  while (currKey && !visited.has(currKey)) {
    visited.add(currKey);
    const seg = edgeMap.get(currKey);
    if (!seg) break;
    ordered.push(seg.p1);
    currKey = seg.nextKey;
  }

  if (ordered.length === 0) return '';
  const cmds = ordered.map(
    (p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(2)},${p.y.toFixed(2)}`
  );
  cmds.push('Z');
  return cmds.join(' ');
}

/**
 * Computes the pixel center for a line clue header placed just outside `firstCell`
 * opposite to its direction (dq, dr).
 */
export function lineHeaderPixel(firstQ, firstR, dq, dr, spacing) {
  const c = axialToPixel(firstQ, firstR, spacing);
  const step = axialToPixel(dq, dr, spacing);
  // Step backward 0.80 hex pitch along the line direction so header sits cleanly outside the edge
  return {
    x: c.x - step.x * 0.80,
    y: c.y - step.y * 0.80,
  };
}
