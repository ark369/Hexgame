/**
 * Touch-First Pointer Gesture & Desktop Input Controller for Hexcells Mobile.
 *
 * Supports:
 * - Single tap on orange cell -> active mode action (Blue / Black)
 * - Long-press (310ms) on orange cell -> opposite action with radial progress ring!
 * - Single tap on revealed black cell -> toggle Dim
 * - Single tap on blue flower / line header -> toggle Flower Outline / Line Guide Ray
 * - Long-press on blue flower / line header -> toggle Dim
 * - One-finger drag -> smooth camera pan (cancels tap/long-press past 10px threshold)
 * - Two-finger pinch -> smooth midpoint-anchored zoom + pan
 * - Desktop mouse: Left-click = active mode (default Blue) / guide, Right-click = Black / Dim, Wheel = zoom
 */

const TAP_MOVE_THRESHOLD = 10; // px
const LONG_PRESS_MS = 310;

export class BoardInputController {
  constructor(svgEl, renderer, callbacks) {
    this.svg = svgEl;
    this.renderer = renderer;
    this.cb = callbacks;

    this.pointers = new Map();
    this.primaryId = null;
    this.downPos = null;
    this.downTarget = null;
    this.isPanning = false;
    this.isPinching = false;
    this.longPressTimer = null;
    this.longPressFired = false;

    this.panStartCam = null;
    this.pinchStart = null;

    this._bindEvents();
  }

  _bindEvents() {
    this.svg.addEventListener('pointerdown', (e) => this._onPointerDown(e));
    this.svg.addEventListener('pointermove', (e) => this._onPointerMove(e));
    this.svg.addEventListener('pointerup', (e) => this._onPointerUp(e));
    this.svg.addEventListener('pointercancel', (e) => this._onPointerUp(e));
    this.svg.addEventListener('contextmenu', (e) => e.preventDefault());
    this.svg.addEventListener('wheel', (e) => this._onWheel(e), { passive: false });
  }

  _cancelLongPress() {
    if (this.longPressTimer) {
      clearTimeout(this.longPressTimer);
      this.longPressTimer = null;
    }
    this.renderer.hideLongPressRing();
  }

  _onPointerDown(e) {
    if (e.pointerType === 'mouse' && e.button === 1) return; // ignore middle click
    e.preventDefault();

    try {
      this.svg.setPointerCapture(e.pointerId);
    } catch (_) {}

    // Desktop right-click: immediate secondary action (Clear Black on orange, Dim on clues)
    if (e.pointerType === 'mouse' && e.button === 2) {
      const target = this.renderer.hitTest(e.clientX, e.clientY);
      if (target) {
        this.cb.onSecondaryAction(target);
      }
      return;
    }

    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, type: e.pointerType });

    if (this.pointers.size === 1) {
      this.primaryId = e.pointerId;
      this.downPos = { x: e.clientX, y: e.clientY };
      this.panStartCam = { ...this.renderer.camera };
      this.isPanning = false;
      this.isPinching = false;
      this.longPressFired = false;

      const target = this.renderer.hitTest(e.clientX, e.clientY);
      this.downTarget = target;
      this.renderer.setPressedTarget(target);

      // Schedule long-press gesture for touch/pen (and even mouse hold if desired on touch)
      if (target && e.pointerType !== 'mouse') {
        const lpInfo = this.cb.getLongPressInfo(target);
        if (lpInfo && lpInfo.enabled) {
          this.renderer.showLongPressRing(target.wx, target.wy, lpInfo.variant, LONG_PRESS_MS);
          this.longPressTimer = setTimeout(() => {
            this.longPressTimer = null;
            if (!this.isPanning && !this.isPinching && this.downTarget) {
              this.longPressFired = true;
              this.renderer.hideLongPressRing();
              this.renderer.clearPressedTarget();
              this.cb.onLongPressAction(this.downTarget);
            }
          }, LONG_PRESS_MS);
        }
      }
    } else if (this.pointers.size === 2) {
      // Transition cleanly into two-finger pinch-zoom + pan!
      this._cancelLongPress();
      this.renderer.clearPressedTarget();
      this.isPinching = true;
      this.isPanning = true;
      this.downTarget = null;
      this._initPinch();
    }
  }

  _initPinch() {
    const pts = Array.from(this.pointers.values());
    if (pts.length < 2) return;
    const rect = this.svg.getBoundingClientRect();
    const midX = (pts[0].x + pts[1].x) / 2 - rect.left;
    const midY = (pts[0].y + pts[1].y) / 2 - rect.top;
    const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y) || 1;
    const cam = this.renderer.camera;

    this.pinchStart = {
      dist,
      scale: cam.scale,
      worldMidX: (midX - cam.tx) / cam.scale,
      worldMidY: (midY - cam.ty) / cam.scale,
    };
  }

  _onPointerMove(e) {
    if (!this.pointers.has(e.pointerId)) return;
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, type: e.pointerType });

    if (this.pointers.size >= 2 && this.pinchStart) {
      const pts = Array.from(this.pointers.values());
      const rect = this.svg.getBoundingClientRect();
      const midX = (pts[0].x + pts[1].x) / 2 - rect.left;
      const midY = (pts[0].y + pts[1].y) / 2 - rect.top;
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y) || 1;

      const newScale = this.pinchStart.scale * (dist / this.pinchStart.dist);
      const newTx = midX - this.pinchStart.worldMidX * newScale;
      const newTy = midY - this.pinchStart.worldMidY * newScale;
      this.renderer.setCamera(newTx, newTy, newScale);
      return;
    }

    if (this.pointers.size === 1 && e.pointerId === this.primaryId && this.downPos) {
      const dx = e.clientX - this.downPos.x;
      const dy = e.clientY - this.downPos.y;
      if (!this.isPanning && Math.hypot(dx, dy) > TAP_MOVE_THRESHOLD) {
        this.isPanning = true;
        this._cancelLongPress();
        this.renderer.clearPressedTarget();
      }
      if (this.isPanning && !this.longPressFired && this.panStartCam) {
        this.renderer.setCamera(
          this.panStartCam.tx + dx,
          this.panStartCam.ty + dy,
          this.panStartCam.scale
        );
      }
    }
  }

  _onPointerUp(e) {
    const wasPrimary = e.pointerId === this.primaryId;
    this.pointers.delete(e.pointerId);

    if (this.isPinching) {
      if (this.pointers.size < 2) {
        this.isPinching = false;
        this.pinchStart = null;
        if (this.pointers.size === 1) {
          // Seamlessly allow remaining finger to continue panning without firing a tap
          const [remId, remPt] = this.pointers.entries().next().value;
          this.primaryId = remId;
          this.downPos = { x: remPt.x, y: remPt.y };
          this.panStartCam = { ...this.renderer.camera };
          this.isPanning = true;
        }
      }
      return;
    }

    if (wasPrimary) {
      this._cancelLongPress();
      this.renderer.clearPressedTarget();

      if (!this.isPanning && !this.longPressFired && this.downTarget) {
        this.cb.onPrimaryTap(this.downTarget, e.pointerType);
      }

      this.primaryId = null;
      this.downPos = null;
      this.downTarget = null;
      this.isPanning = false;
      this.longPressFired = false;
    }
  }

  _onWheel(e) {
    e.preventDefault();
    const rect = this.svg.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const cam = this.renderer.camera;
    const wx = (sx - cam.tx) / cam.scale;
    const wy = (sy - cam.ty) / cam.scale;

    const zoomFactor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
    const newScale = cam.scale * zoomFactor;
    const newTx = sx - wx * newScale;
    const newTy = sy - wy * newScale;
    this.renderer.setCamera(newTx, newTy, newScale);
  }
}
