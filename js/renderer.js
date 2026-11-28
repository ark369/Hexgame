/**
 * High-DPI Vector SVG Board Renderer for Hexcells Mobile.
 *
 * Renders flat-top beveled hex tiles, rotated column/diagonal line headers,
 * translucent guideline rays, exact 30-vertex scalloped radius-2 flower contours,
 * hint spotlights, mistake flashes, long-press rings, and victory cascades.
 */

import {
  axialToPixel,
  hexVertices,
  hexPointsString,
  computeFlowerOutlinePath,
  lineHeaderPixel,
  coordKey,
} from './hex.js';
import {
  CELL_UNKNOWN,
  CELL_BLACK,
  CELL_BLUE,
  formatClue,
} from './rules.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

export const WORLD_SPACING = 46;
export const WORLD_HEX_R = 40.4;
const BEVEL_DY = 3.2;

function createSvgEl(tag, attrs = {}) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, String(v));
  }
  return el;
}

export class BoardRenderer {
  constructor(svgEl) {
    this.svg = svgEl;
    this.worldGroup = null;
    this.layerGuidesBack = null;
    this.layerCells = null;
    this.layerHeaders = null;
    this.layerOverlays = null;

    this.puzzle = null;
    this.coordToIdx = new Map();
    this.cellPositions = [];
    this.headerPositions = [];
    this.cellNodes = [];
    this.headerNodes = [];

    // World bounds (for fitToViewport & pan clamping)
    this.bounds = { minX: -100, maxX: 100, minY: -100, maxY: 100, width: 200, height: 200 };

    // Camera state: screenPos = worldPos * scale + (tx, ty)
    this.camera = { tx: 0, ty: 0, scale: 1 };
    this.baseCamera = { tx: 0, ty: 0, scale: 1 };
    this.viewport = { width: 390, height: 600 };

    // Long-press ring node
    this.pressRingEl = null;
    this.pressedTargetEl = null;
    this.onCameraChange = null;
  }

  /**
   * Builds the full SVG scene graph for a new puzzle.
   */
  mountPuzzle(puzzle) {
    this.puzzle = puzzle;
    this.coordToIdx.clear();
    this.cellPositions = [];
    this.headerPositions = [];
    this.cellNodes = [];
    this.headerNodes = [];

    // Clear existing SVG contents
    while (this.svg.firstChild) {
      this.svg.removeChild(this.svg.firstChild);
    }

    // Create reusable SVG defs (subtle drop shadow / glow filters if needed)
    const defs = createSvgEl('defs');
    this.svg.appendChild(defs);

    this.worldGroup = createSvgEl('g', { class: 'board-world' });
    this.layerGuidesBack = createSvgEl('g', { class: 'layer-guides-back' });
    this.layerCells = createSvgEl('g', { class: 'layer-cells' });
    this.layerHeaders = createSvgEl('g', { class: 'layer-headers' });
    this.layerOverlays = createSvgEl('g', { class: 'layer-overlays' });

    this.worldGroup.appendChild(this.layerGuidesBack);
    this.worldGroup.appendChild(this.layerCells);
    this.worldGroup.appendChild(this.layerHeaders);
    this.worldGroup.appendChild(this.layerOverlays);
    this.svg.appendChild(this.worldGroup);

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;

    // 1. Mount hex cells
    const padCell = WORLD_HEX_R + 6;
    for (let i = 0; i < puzzle.cells.length; i++) {
      const cell = puzzle.cells[i];
      this.coordToIdx.set(coordKey(cell.q, cell.r), i);

      const pos = axialToPixel(cell.q, cell.r, WORLD_SPACING);
      this.cellPositions.push(pos);

      if (pos.x - padCell < minX) minX = pos.x - padCell;
      if (pos.x + padCell > maxX) maxX = pos.x + padCell;
      if (pos.y - padCell < minY) minY = pos.y - padCell;
      if (pos.y + padCell + BEVEL_DY > maxY) maxY = pos.y + padCell + BEVEL_DY;

      const g = createSvgEl('g', {
        class: 'hex-cell is-orange',
        'data-index': i,
        transform: `translate(${pos.x.toFixed(2)},${pos.y.toFixed(2)})`,
      });

      const inner = createSvgEl('g', { class: 'hex-inner' });

      const bevelPts = hexPointsString(0, BEVEL_DY, WORLD_HEX_R);
      const facePts = hexPointsString(0, 0, WORLD_HEX_R);
      const verts = hexVertices(0, 0, WORLD_HEX_R - 1.5);
      // Specular highlight along upper 3 edges (W -> NW -> NE -> E)
      const sheenPts = [verts[3], verts[4], verts[5], verts[0]]
        .map((p) => `${p.x.toFixed(2)},${p.y.toFixed(2)}`)
        .join(' ');

      const bevelPoly = createSvgEl('polygon', { class: 'hex-bevel', points: bevelPts });
      const facePoly = createSvgEl('polygon', { class: 'hex-face', points: facePts });
      const sheenLine = createSvgEl('polyline', { class: 'hex-sheen', points: sheenPts });
      const flashPoly = createSvgEl('polygon', { class: 'hex-flash', points: facePts });
      const hintRing = createSvgEl('polygon', {
        class: 'hex-hint-ring',
        points: hexPointsString(0, 0, WORLD_HEX_R + 3.2),
      });
      const label = createSvgEl('text', {
        class: 'hex-label',
        x: '0',
        y: '1',
      });

      inner.appendChild(bevelPoly);
      inner.appendChild(facePoly);
      inner.appendChild(sheenLine);
      inner.appendChild(flashPoly);
      inner.appendChild(hintRing);
      inner.appendChild(label);
      g.appendChild(inner);
      this.layerCells.appendChild(g);

      this.cellNodes.push({ g, inner, label, flashPoly, hintRing });
    }

    // 2. Mount column & diagonal line headers
    const padHeader = 32;
    for (let li = 0; li < puzzle.lines.length; li++) {
      const line = puzzle.lines[li];
      const pos = lineHeaderPixel(line.firstQ, line.firstR, line.dq, line.dr, WORLD_SPACING);
      this.headerPositions.push(pos);

      if (pos.x - padHeader < minX) minX = pos.x - padHeader;
      if (pos.x + padHeader > maxX) maxX = pos.x + padHeader;
      if (pos.y - padHeader < minY) minY = pos.y - padHeader;
      if (pos.y + padHeader > maxY) maxY = pos.y + padHeader;

      const g = createSvgEl('g', {
        class: 'line-header',
        'data-line': li,
        transform: `translate(${pos.x.toFixed(2)},${pos.y.toFixed(2)}) rotate(${line.angleDeg})`,
      });

      // Generous invisible thumb hit target
      const hitCircle = createSvgEl('circle', {
        class: 'header-hit',
        cx: '0',
        cy: '0',
        r: '27',
      });

      // Subtle pill highlight when guide ray is active
      const activePill = createSvgEl('rect', {
        class: 'header-pill',
        x: '-24',
        y: '-16',
        width: '48',
        height: '30',
        rx: '10',
      });

      // Small directional chevron/tick pointing straight into the line (along +y in rotated frame)
      const dirTick = createSvgEl('path', {
        class: 'header-tick',
        d: 'M -5 12 L 0 17 L 5 12',
      });

      const label = createSvgEl('text', {
        class: 'header-label',
        x: '0',
        y: '-1',
      });

      g.appendChild(hitCircle);
      g.appendChild(activePill);
      g.appendChild(dirTick);
      g.appendChild(label);
      this.layerHeaders.appendChild(g);

      this.headerNodes.push({ g, label });
    }

    // 3. Long-press radial feedback ring (lives in overlays)
    const ringR = WORLD_HEX_R * 1.06;
    const circumference = 2 * Math.PI * ringR;
    this.pressRingEl = createSvgEl('circle', {
      class: 'long-press-ring',
      cx: '0',
      cy: '0',
      r: ringR.toFixed(2),
      'stroke-dasharray': circumference.toFixed(2),
      'stroke-dashoffset': circumference.toFixed(2),
    });
    this.pressRingEl.dataset.circ = circumference.toFixed(2);
    this.layerOverlays.appendChild(this.pressRingEl);

    this.bounds = {
      minX,
      maxX,
      minY,
      maxY,
      width: Math.max(1, maxX - minX),
      height: Math.max(1, maxY - minY),
    };

    this.fitToViewport(false);
  }

  /**
   * Updates viewport dimensions and refits the camera if currently at default view.
   */
  resize(width, height, refitIfDefault = true) {
    const wasDefault = this.isNearDefaultView();
    this.viewport.width = Math.max(1, width);
    this.viewport.height = Math.max(1, height);
    this._computeBaseCamera();
    if (refitIfDefault && wasDefault) {
      this.camera = { ...this.baseCamera };
      this._applyTransform(false);
    } else {
      this._clampCamera();
      this._applyTransform(false);
    }
  }

  _computeBaseCamera() {
    const padX = this.viewport.width < 500 ? 12 : 28;
    const padY = this.viewport.width < 500 ? 12 : 24;
    const availW = Math.max(60, this.viewport.width - padX * 2);
    const availH = Math.max(60, this.viewport.height - padY * 2);

    const scaleX = availW / this.bounds.width;
    const scaleY = availH / this.bounds.height;
    // Cap max scale slightly so tiny compact boards don't look absurdly huge on desktop
    const maxNaturalScale = this.viewport.width > 640 ? 1.35 : 1.55;
    const scale = Math.min(scaleX, scaleY, maxNaturalScale);

    const centerX = (this.bounds.minX + this.bounds.maxX) / 2;
    const centerY = (this.bounds.minY + this.bounds.maxY) / 2;
    const tx = this.viewport.width / 2 - centerX * scale;
    const ty = this.viewport.height / 2 - centerY * scale;

    this.baseCamera = { tx, ty, scale };
  }

  fitToViewport(animate = true) {
    this._computeBaseCamera();
    this.camera = { ...this.baseCamera };
    this._applyTransform(animate);
    if (this.onCameraChange) this.onCameraChange(this.isNearDefaultView());
  }

  isNearDefaultView() {
    const ds = Math.abs(this.camera.scale - this.baseCamera.scale) / Math.max(0.01, this.baseCamera.scale);
    const dx = Math.abs(this.camera.tx - this.baseCamera.tx);
    const dy = Math.abs(this.camera.ty - this.baseCamera.ty);
    return ds < 0.04 && dx < 14 && dy < 14;
  }

  setCamera(tx, ty, scale) {
    const minScale = this.baseCamera.scale * 0.88;
    const maxScale = Math.max(this.baseCamera.scale * 4.2, 2.4);
    this.camera.scale = Math.max(minScale, Math.min(maxScale, scale));
    this.camera.tx = tx;
    this.camera.ty = ty;
    this._clampCamera();
    this._applyTransform(false);
    if (this.onCameraChange) this.onCameraChange(this.isNearDefaultView());
  }

  _clampCamera() {
    const { scale } = this.camera;
    const boardScreenW = this.bounds.width * scale;
    const boardScreenH = this.bounds.height * scale;

    const marginX = Math.min(this.viewport.width * 0.38, 130);
    const marginY = Math.min(this.viewport.height * 0.38, 130);

    const minTx = marginX - this.bounds.maxX * scale;
    const maxTx = this.viewport.width - marginX - this.bounds.minX * scale;
    const minTy = marginY - this.bounds.maxY * scale;
    const maxTy = this.viewport.height - marginY - this.bounds.minY * scale;

    if (boardScreenW < this.viewport.width * 0.9 && this.isNearDefaultView()) {
      // keep comfortable freedom
    }
    this.camera.tx = Math.max(minTx, Math.min(maxTx, this.camera.tx));
    this.camera.ty = Math.max(minTy, Math.min(maxTy, this.camera.ty));
  }

  _applyTransform(animate) {
    if (!this.worldGroup) return;
    if (animate) {
      this.worldGroup.classList.add('animate-camera');
      clearTimeout(this._camAnimTimer);
      this._camAnimTimer = setTimeout(() => {
        if (this.worldGroup) this.worldGroup.classList.remove('animate-camera');
      }, 240);
    } else {
      this.worldGroup.classList.remove('animate-camera');
    }
    this.worldGroup.setAttribute(
      'transform',
      `translate(${this.camera.tx.toFixed(2)},${this.camera.ty.toFixed(2)}) scale(${this.camera.scale.toFixed(4)})`
    );
  }

  /**
   * Converts client/viewport coordinates (relative to SVG bounding rect) into world coords.
   */
  clientToWorld(clientX, clientY) {
    const rect = this.svg.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    return {
      x: (sx - this.camera.tx) / this.camera.scale,
      y: (sy - this.camera.ty) / this.camera.scale,
      sx,
      sy,
    };
  }

  /**
   * Exact mathematical hit-testing against line headers and flat-top hex tiles.
   * Returns `{ type: 'line', index }` | `{ type: 'cell', index }` | `null`.
   */
  hitTest(clientX, clientY) {
    if (!this.puzzle) return null;
    const { x: wx, y: wy } = this.clientToWorld(clientX, clientY);

    // 1. Check line headers first (hit radius = 25 world units, cleanly outside edge hexes)
    let bestLine = -1;
    let bestLineDistSq = 25 * 25;
    for (let li = 0; li < this.headerPositions.length; li++) {
      const p = this.headerPositions[li];
      const dx = wx - p.x;
      const dy = wy - p.y;
      const d2 = dx * dx + dy * dy;
      if (d2 < bestLineDistSq) {
        bestLineDistSq = d2;
        bestLine = li;
      }
    }
    if (bestLine >= 0) {
      return { type: 'line', index: bestLine, wx: this.headerPositions[bestLine].x, wy: this.headerPositions[bestLine].y };
    }

    // 2. Check hex cells using nearest center within hex radius
    let bestCell = -1;
    let bestCellDistSq = (WORLD_HEX_R * 1.03) ** 2;
    for (let i = 0; i < this.cellPositions.length; i++) {
      const p = this.cellPositions[i];
      const dx = wx - p.x;
      const dy = wy - p.y;
      const d2 = dx * dx + dy * dy;
      if (d2 < bestCellDistSq) {
        bestCellDistSq = d2;
        bestCell = i;
      }
    }
    if (bestCell >= 0) {
      return { type: 'cell', index: bestCell, wx: this.cellPositions[bestCell].x, wy: this.cellPositions[bestCell].y };
    }

    return null;
  }

  /**
   * Synchronizes all hex tile visual states, clue labels, dimming, guides, and hint highlights.
   */
  syncState(gameState) {
    if (!this.puzzle) return;
    const {
      cellState,
      dimmedCells,
      dimmedLines,
      activeFlowers,
      activeLines,
      hint,
      countdownMode,
    } = gameState;

    const hintTargetIdx = hint ? hint.targetIndex : -1;
    const hintSourceCells = new Set();
    const hintSourceLines = new Set();
    if (hint && hint.sources) {
      for (const s of hint.sources) {
        if (s.kind === 'ring' || s.kind === 'flower') hintSourceCells.add(s.sourceIndex);
        else if (s.kind === 'line') hintSourceLines.add(s.sourceIndex);
      }
    }

    // Helper for countdown mode (optional QOL setting; off by default for authentic Hexcells totals)
    const countFoundBlue = (indices) => {
      let c = 0;
      for (let i = 0; i < indices.length; i++) {
        if (cellState[indices[i]] === CELL_BLUE) c++;
      }
      return c;
    };

    // 1. Update cells
    for (let i = 0; i < this.puzzle.cells.length; i++) {
      const cell = this.puzzle.cells[i];
      const node = this.cellNodes[i];
      const st = cellState[i];
      const isDim = dimmedCells.has(i);
      const isFlowerActive = activeFlowers.has(i);
      const isHintTarget = i === hintTargetIdx;
      const isHintSource = hintSourceCells.has(i);

      let cls = 'hex-cell';
      let text = '';

      if (st === CELL_UNKNOWN) {
        cls += ' is-orange';
      } else if (st === CELL_BLACK) {
        cls += ' is-black';
        if (cell.clue) {
          const val = countdownMode
            ? Math.max(0, cell.clue.count - countFoundBlue(cell.neighbors))
            : cell.clue.count;
          text = formatClue(val, cell.clue.mode);
          if (cell.clue.mode !== 'plain') cls += ' has-modifier';
        } else {
          text = '?';
          cls += ' is-mystery';
        }
        if (isDim) cls += ' is-dimmed';
      } else if (st === CELL_BLUE) {
        cls += ' is-blue';
        if (cell.flowerClue !== null && cell.flowerClue !== undefined) {
          const val = countdownMode
            ? Math.max(0, cell.flowerClue - countFoundBlue(cell.flowerCells))
            : cell.flowerClue;
          text = String(val);
          cls += ' is-flower';
          if (isFlowerActive) cls += ' is-guide-active';
          if (isDim) cls += ' is-dimmed';
        }
      }

      if (isHintTarget) cls += ' is-hint-target';
      if (isHintSource) cls += ' is-hint-source';

      node.g.setAttribute('class', cls);
      if (node.label.textContent !== text) {
        node.label.textContent = text;
      }
    }

    // 2. Update line headers
    for (let li = 0; li < this.puzzle.lines.length; li++) {
      const line = this.puzzle.lines[li];
      const node = this.headerNodes[li];
      const isDim = dimmedLines.has(li);
      const isActive = activeLines.has(li);
      const isHintSource = hintSourceLines.has(li);

      let cls = 'line-header';
      if (isActive) cls += ' is-guide-active';
      if (isDim) cls += ' is-dimmed';
      if (isHintSource) cls += ' is-hint-source';
      node.g.setAttribute('class', cls);

      const val = countdownMode
        ? Math.max(0, line.count - countFoundBlue(line.cells))
        : line.count;
      const text = formatClue(val, line.mode);
      if (node.label.textContent !== text) {
        node.label.textContent = text;
      }
    }

    // 3. Re-render active guide overlays (flowers + line rays)
    this._renderOverlays(activeFlowers, activeLines, hint);
  }

  _renderOverlays(activeFlowers, activeLines, hint) {
    // Clear back layer
    while (this.layerGuidesBack.firstChild) {
      this.layerGuidesBack.removeChild(this.layerGuidesBack.firstChild);
    }
    // Clear overlay layer except pressRingEl
    const children = Array.from(this.layerOverlays.childNodes);
    for (const ch of children) {
      if (ch !== this.pressRingEl) this.layerOverlays.removeChild(ch);
    }

    // Render active flower radius-2 areas:
    // 1) Translucent foreground shading (cutting out each flower's own center hex, which isn't counted)
    //    so areas read clearly over tiles & naturally darken wherever multiple areas overlap.
    // 2) Crisp perimeter contours above all veils so overlapping boundaries stay distinct.
    const flowerPaths = [];
    for (const cellIdx of activeFlowers) {
      const cell = this.puzzle.cells[cellIdx];
      const pathD = computeFlowerOutlinePath(cell.q, cell.r, WORLD_SPACING, WORLD_HEX_R);
      if (!pathD) continue;

      const center = this.cellPositions[cellIdx];
      const holeVerts = hexVertices(center.x, center.y, WORLD_SPACING);
      const holeD =
        holeVerts
          .map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(2)},${p.y.toFixed(2)}`)
          .join(' ') + ' Z';

      flowerPaths.push({ pathD, veilD: `${pathD} ${holeD}` });
    }

    for (const fp of flowerPaths) {
      const veilPath = createSvgEl('path', {
        class: 'flower-guide-veil',
        d: fp.veilD,
        'fill-rule': 'evenodd',
      });
      this.layerOverlays.insertBefore(veilPath, this.pressRingEl);
    }

    for (const fp of flowerPaths) {
      const strokePath = createSvgEl('path', {
        class: 'flower-guide-stroke',
        d: fp.pathD,
      });
      this.layerOverlays.insertBefore(strokePath, this.pressRingEl);
    }

    // Render active line guideline rays
    for (const li of activeLines) {
      const line = this.puzzle.lines[li];
      const hPos = this.headerPositions[li];
      const firstPos = this.cellPositions[line.cells[0]];
      const lastPos = this.cellPositions[line.cells[line.cells.length - 1]];

      // Extend slightly from just past header through last cell
      const dx = lastPos.x - firstPos.x;
      const dy = lastPos.y - firstPos.y;
      const len = Math.hypot(dx, dy) || 1;
      const ux = dx / len;
      const uy = dy / len;

      const x1 = hPos.x + ux * 16;
      const y1 = hPos.y + uy * 16;
      const x2 = lastPos.x + ux * (WORLD_HEX_R * 0.72);
      const y2 = lastPos.y + uy * (WORLD_HEX_R * 0.72);

      const rayBack = createSvgEl('line', {
        class: 'line-guide-glow',
        x1: x1.toFixed(2),
        y1: y1.toFixed(2),
        x2: x2.toFixed(2),
        y2: y2.toFixed(2),
      });
      this.layerGuidesBack.appendChild(rayBack);

      const ray = createSvgEl('line', {
        class: 'line-guide-ray',
        x1: x1.toFixed(2),
        y1: y1.toFixed(2),
        x2: x2.toFixed(2),
        y2: y2.toFixed(2),
      });
      this.layerOverlays.insertBefore(ray, this.pressRingEl);

      // Subtle indicator ring on each cell belonging to the line so gaps are crystal clear
      for (const ci of line.cells) {
        const cp = this.cellPositions[ci];
        const ring = createSvgEl('polygon', {
          class: 'line-guide-cell-ring',
          points: hexPointsString(cp.x, cp.y, WORLD_HEX_R + 1.4),
        });
        this.layerOverlays.insertBefore(ring, this.pressRingEl);
      }
    }

    // Keep press ring on top
    if (this.pressRingEl.parentNode !== this.layerOverlays) {
      this.layerOverlays.appendChild(this.pressRingEl);
    }
  }

  /**
   * Plays a crisp pop animation on a newly revealed hex.
   */
  animateReveal(cellIndex) {
    const node = this.cellNodes[cellIndex];
    if (!node) return;
    node.inner.classList.remove('anim-reveal');
    void node.inner.getBoundingClientRect();
    node.inner.classList.add('anim-reveal');
  }

  /**
   * Plays a coral mistake flash + micro-shake on an orange hex.
   */
  animateMistake(cellIndex) {
    const node = this.cellNodes[cellIndex];
    if (!node) return;
    node.inner.classList.remove('anim-mistake');
    void node.inner.getBoundingClientRect();
    node.inner.classList.add('anim-mistake');
  }

  /**
   * Celebratory outward ripple wave across all blue hexes on victory!
   */
  animateVictory() {
    if (!this.puzzle) return;
    const cx = (this.bounds.minX + this.bounds.maxX) / 2;
    const cy = (this.bounds.minY + this.bounds.maxY) / 2;

    for (let i = 0; i < this.puzzle.cells.length; i++) {
      if (this.puzzle.solution[i] !== CELL_BLUE) continue;
      const pos = this.cellPositions[i];
      const dist = Math.hypot(pos.x - cx, pos.y - cy);
      const delayMs = Math.round(dist * 1.15);
      const node = this.cellNodes[i];
      setTimeout(() => {
        if (!node || !node.inner) return;
        node.inner.classList.remove('anim-victory');
        void node.inner.getBoundingClientRect();
        node.inner.classList.add('anim-victory');
      }, delayMs);
    }
  }

  /**
   * Highlights the exact hex/header currently touched down on.
   */
  setPressedTarget(target) {
    this.clearPressedTarget();
    if (!target) return;
    if (target.type === 'cell' && this.cellNodes[target.index]) {
      this.pressedTargetEl = this.cellNodes[target.index].g;
      this.pressedTargetEl.classList.add('is-pressed');
    } else if (target.type === 'line' && this.headerNodes[target.index]) {
      this.pressedTargetEl = this.headerNodes[target.index].g;
      this.pressedTargetEl.classList.add('is-pressed');
    }
  }

  clearPressedTarget() {
    if (this.pressedTargetEl) {
      this.pressedTargetEl.classList.remove('is-pressed');
      this.pressedTargetEl = null;
    }
  }

  /**
   * Shows the animated radial long-press progress ring around a hex or line header.
   */
  showLongPressRing(wx, wy, variant = 'black', durationMs = 310) {
    if (!this.pressRingEl) return;
    const circ = this.pressRingEl.dataset.circ;
    this.pressRingEl.setAttribute('cx', wx.toFixed(2));
    this.pressRingEl.setAttribute('cy', wy.toFixed(2));
    this.pressRingEl.setAttribute('class', `long-press-ring is-active variant-${variant}`);
    this.pressRingEl.style.transition = 'none';
    this.pressRingEl.style.strokeDashoffset = circ;
    void this.pressRingEl.getBoundingClientRect();
    this.pressRingEl.style.transition = `stroke-dashoffset ${durationMs}ms linear`;
    this.pressRingEl.style.strokeDashoffset = '0';
  }

  hideLongPressRing() {
    if (!this.pressRingEl) return;
    const circ = this.pressRingEl.dataset.circ;
    this.pressRingEl.setAttribute('class', 'long-press-ring');
    this.pressRingEl.style.transition = 'none';
    this.pressRingEl.style.strokeDashoffset = circ;
  }
}
