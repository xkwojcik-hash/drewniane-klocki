// ==================== Shapes ====================
function normalize(shape) {
  const minR = Math.min(...shape.map((c) => c[0]));
  const minC = Math.min(...shape.map((c) => c[1]));
  return shape.map(([r, c]) => [r - minR, c - minC]);
}
function rotateCW(shape) {
  return normalize(shape.map(([r, c]) => [c, -r]));
}
function rotations4(base) {
  const r0 = normalize(base);
  const r1 = rotateCW(r0);
  const r2 = rotateCW(r1);
  const r3 = rotateCW(r2);
  return [r0, r1, r2, r3];
}

const SINGLE = [[0, 0]];
const LINE2 = [[0, 0], [0, 1]];
const LINE2V = [[0, 0], [1, 0]];
const LINE3 = [[0, 0], [0, 1], [0, 2]];
const LINE3V = [[0, 0], [1, 0], [2, 0]];
const LINE4 = [[0, 0], [0, 1], [0, 2], [0, 3]];
const LINE4V = [[0, 0], [1, 0], [2, 0], [3, 0]];
const SQUARE2 = [[0, 0], [0, 1], [1, 0], [1, 1]];
const L_SMALL = [[0, 0], [0, 1], [1, 0]];
const L_LARGE = [[0, 0], [1, 0], [2, 0], [2, 1], [2, 2]];

const SHAPE_POOL = [
  SINGLE, LINE2, LINE2V, LINE3, LINE3V, LINE4, LINE4V, SQUARE2,
  ...rotations4(L_SMALL), ...rotations4(L_LARGE),
];

// Wcześniejsze palety: zapisany kolor zamieniamy na odpowiednik z obecnej.
const OLD_PALETTES = [
  ["#B8CFC0", "#A9C1DE", "#E7B8C2", "#EAD3A0", "#C9BCE0", "#E3C9A8"],
  ["#76B28D", "#6C9BD2", "#DE8299", "#E6BC55", "#A48CD0", "#D3935A"],
];
const PALETTE = ["#7DAA62", "#5F97BE", "#CF6358", "#E8BC4E", "#9A7BB8", "#D98441"];
const GRID_SIZE = 10;

// ==================== Storage helpers ====================
const LS_HISTORY = "wbp-history";
const LS_SETTINGS = "wbp-settings";

function loadHistory() {
  try {
    return JSON.parse(localStorage.getItem(LS_HISTORY) || "[]");
  } catch (e) {
    return [];
  }
}
function saveHistory(list) {
  localStorage.setItem(LS_HISTORY, JSON.stringify(list.slice(-500)));
}
function loadSettings() {
  try {
    const s = JSON.parse(localStorage.getItem(LS_SETTINGS) || "null");
    if (s) {
      for (const old of OLD_PALETTES) {
        const i = old.indexOf(s.singleColor);
        if (i !== -1) s.singleColor = PALETTE[i];
      }
      return s;
    }
  } catch (e) {}
  return { colorMode: "multi", singleColor: PALETTE[1] };
}
function saveSettings(s) {
  localStorage.setItem(LS_SETTINGS, JSON.stringify(s));
}

function topScores(periodMs, limit = 5) {
  const now = Date.now();
  const list = loadHistory().filter((r) => periodMs === null || now - r.ts <= periodMs);
  return list.slice().sort((a, b) => b.score - a.score).slice(0, limit);
}
function allTimeBest() {
  const list = loadHistory();
  if (list.length === 0) return 0;
  return Math.max(...list.map((r) => r.score));
}

// ==================== Game state ====================
let idSeq = 100;
let settings = loadSettings();
let board = makeEmptyBoard();
let pieces = [randomPiece(), randomPiece(), randomPiece()];
let sideSlot = null;
let score = 0;
let history = null; // single undo snapshot
let gameOver = false;
let runFinalized = true; // no run in progress yet at score 0

function makeEmptyBoard() {
  return Array.from({ length: GRID_SIZE }, () => Array.from({ length: GRID_SIZE }, () => null));
}
function deepCopyBoard(b) {
  return b.map((row) => row.slice());
}
function randomPiece() {
  const shape = SHAPE_POOL[Math.floor(Math.random() * SHAPE_POOL.length)];
  const color = settings.colorMode === "single" ? settings.singleColor : PALETTE[Math.floor(Math.random() * PALETTE.length)];
  // grain: miejsce w fakturze drewna, z którego „wycięto” klocek
  const grain = [Math.floor(Math.random() * 6), Math.floor(Math.random() * 6)];
  return { id: idSeq++, shape, color, grain };
}
function canPlace(b, shape, anchorR, anchorC) {
  for (const [dr, dc] of shape) {
    const r = anchorR + dr, c = anchorC + dc;
    if (r < 0 || r >= GRID_SIZE || c < 0 || c >= GRID_SIZE) return false;
    if (b[r][c]) return false;
  }
  return true;
}
function pieceFitsAnywhere(b, shape) {
  for (let r = 0; r < GRID_SIZE; r++)
    for (let c = 0; c < GRID_SIZE; c++)
      if (canPlace(b, shape, r, c)) return true;
  return false;
}
function lineMultiplier(n) {
  if (n <= 1) return 1;
  if (n === 2) return 2;
  if (n === 3) return 3;
  return 4;
}
function refillIfNeeded(arr) {
  if (arr.every((p) => p === null)) {
    return [randomPiece(), randomPiece(), randomPiece()];
  }
  return arr;
}
function shapeDims(shape) {
  const maxR = Math.max(...shape.map((c) => c[0])) + 1;
  const maxC = Math.max(...shape.map((c) => c[1])) + 1;
  return { maxR, maxC };
}

// ==================== DOM refs ====================
const boardEl = document.getElementById("board");
const trayEl = document.getElementById("tray");
const sideSlotEl = document.getElementById("side-slot");
const scoreValueEl = document.getElementById("score-value");
const bestValueEl = document.getElementById("best-value");
const undoBtn = document.getElementById("btn-undo");
const overlayEl = document.getElementById("game-over-overlay");
const overlayScoreEl = document.getElementById("overlay-score");
const floatingPieceEl = document.getElementById("floating-piece");

// ==================== Rendering ====================
let cellEls = [];
function buildBoardDom() {
  boardEl.innerHTML = "";
  cellEls = [];
  for (let r = 0; r < GRID_SIZE; r++) {
    const rowEls = [];
    for (let c = 0; c < GRID_SIZE; c++) {
      const div = document.createElement("div");
      div.className = "cell";
      boardEl.appendChild(div);
      rowEls.push(div);
    }
    cellEls.push(rowEls);
  }
}

// Nakłada kolor i słoje. Faktura ma rozmiar 6 x 6 pól i łączy się bez szwu,
// więc słoje biegną przez cały klocek i nie zmieniają się po położeniu.
function grainPos(grain, r, c) {
  return `${((grain[1] + c) % 6) * 20}% ${((grain[0] + r) % 6) * 20}%`;
}
function paintWood(el, color, pos) {
  el.classList.add("wood");
  el.style.backgroundColor = color;
  el.style.backgroundPosition = pos;
}

function renderBoard() {
  for (let r = 0; r < GRID_SIZE; r++) {
    for (let c = 0; c < GRID_SIZE; c++) {
      const el = cellEls[r][c];
      const cell = board[r][c];
      el.className = "cell";
      el.removeAttribute("style");
      if (cell) paintWood(el, cell.color, cell.pos);
    }
  }
}

function renderShapeGrid(container, piece, pitch, gap) {
  container.innerHTML = "";
  const { maxR, maxC } = shapeDims(piece.shape);
  container.style.width = maxC * pitch - gap + "px";
  container.style.height = maxR * pitch - gap + "px";
  piece.shape.forEach(([r, c]) => {
    const div = document.createElement("div");
    div.className = "shape-cell";
    div.style.left = c * pitch + "px";
    div.style.top = r * pitch + "px";
    div.style.width = div.style.height = pitch - gap + "px";
    paintWood(div, piece.color, grainPos(piece.grain, r, c));
    container.appendChild(div);
  });
}

function trayPitch(shape) {
  const { maxR, maxC } = shapeDims(shape);
  return Math.min(17, 62 / Math.max(maxR, maxC));
}
function makeTrayShape(piece) {
  const inner = document.createElement("div");
  inner.className = "shape-grid";
  renderShapeGrid(inner, piece, trayPitch(piece.shape), 2);
  return inner;
}

const shownPieces = new Set(); // klocki, które już się pojawiły (bez ponownej animacji)
function renderTray() {
  trayEl.innerHTML = "";
  pieces.forEach((piece, idx) => {
    const tile = document.createElement("div");
    tile.className = "piece-tile";
    tile.dataset.idx = idx;
    if (piece) {
      const inner = makeTrayShape(piece);
      if (!shownPieces.has(piece.id)) {
        shownPieces.add(piece.id);
        inner.classList.add("appear");
        inner.style.animationDelay = idx * 60 + "ms";
      }
      tile.appendChild(inner);
    }
    trayEl.appendChild(tile);
  });
}

function renderSideSlot() {
  sideSlotEl.innerHTML = "";
  sideSlotEl.classList.remove("active");
  sideSlotEl.classList.toggle("filled", !!sideSlot);
  if (sideSlot) sideSlotEl.appendChild(makeTrayShape(sideSlot));
}

function renderScores() {
  scoreValueEl.textContent = score;
  bestValueEl.textContent = Math.max(allTimeBest(), score);
}

function renderUndoButtons() {
  undoBtn.disabled = !history;
  undoBtn.classList.toggle("active", !!history);
}

function renderOverlay() {
  overlayEl.classList.toggle("hidden", !gameOver);
  if (gameOver) {
    overlayScoreEl.textContent = `Wynik: ${score}`;
    const undoOverlayBtn = document.getElementById("btn-undo-overlay");
    undoOverlayBtn.style.display = history ? "inline-block" : "none";
  }
}

function renderAll() {
  renderBoard();
  renderTray();
  renderSideSlot();
  renderScores();
  renderUndoButtons();
  renderOverlay();
}

// ==================== Game over check ====================
function checkGameOver() {
  const all = [...pieces, sideSlot].filter(Boolean);
  if (all.length === 0) {
    gameOver = false;
    return;
  }
  const anyFits = all.some((p) => pieceFitsAnywhere(board, p.shape));
  const wasOver = gameOver;
  gameOver = !anyFits;
  if (gameOver && !wasOver) {
    finalizeRun();
  }
}

function finalizeRun() {
  if (runFinalized) return;
  if (score > 0) {
    const list = loadHistory();
    list.push({ score, ts: Date.now() });
    saveHistory(list);
  }
  runFinalized = true;
}

// ==================== Actions ====================
function takeSnapshot() {
  return {
    board: deepCopyBoard(board),
    pieces: pieces.map((p) => p),
    sideSlot,
    score,
  };
}

function fullLines(b) {
  const rows = [], cols = [];
  for (let i = 0; i < GRID_SIZE; i++) {
    if (b[i].every(Boolean)) rows.push(i);
    if (b.every((row) => row[i])) cols.push(i);
  }
  return { rows, cols };
}
function withPiece(b, piece, anchorR, anchorC) {
  const next = deepCopyBoard(b);
  for (const [dr, dc] of piece.shape) {
    next[anchorR + dr][anchorC + dc] = { color: piece.color, pos: grainPos(piece.grain, dr, dc) };
  }
  return next;
}

// from: przesunięcie (px) między miejscem puszczenia klocka a jego polem
function commitPlacement(piece, source, index, anchorR, anchorC, from) {
  if (!canPlace(board, piece.shape, anchorR, anchorC)) return;
  history = takeSnapshot();

  const filled = withPiece(board, piece, anchorR, anchorC);
  const { rows, cols } = fullLines(filled);
  const lines = rows.length + cols.length;

  // Stan gry od razu jest ostateczny; znikanie linii to tylko animacja na wierzchu.
  board = filled.map((row, r) => row.map((cell, c) => (rows.includes(r) || cols.includes(c) ? null : cell)));
  score += piece.shape.length + (lines > 0 ? 10 * lines * lineMultiplier(lines) : 0);
  runFinalized = false;

  if (source === "tray") {
    pieces = refillIfNeeded(pieces.map((p, i) => (i === index ? null : p)));
  } else {
    sideSlot = null;
  }
  checkGameOver();
  renderAll();

  const placed = new Set(piece.shape.map(([dr, dc]) => `${anchorR + dr}-${anchorC + dc}`));
  const settle = (el) => {
    el.style.setProperty("--dx", from.x + "px");
    el.style.setProperty("--dy", from.y + "px");
    el.classList.add("settle");
  };
  placed.forEach((key) => {
    const [r, c] = key.split("-").map(Number);
    if (board[r][c]) settle(cellEls[r][c]);
  });
  if (lines > 0) animateClear(filled, placed, settle, anchorR, anchorC);
}

// Kopie usuniętych pól znikają falą, zaczynając od położonego klocka.
function animateClear(filled, placed, settle, anchorR, anchorC) {
  const layer = document.createElement("div");
  layer.className = "clear-layer";
  let last = 0;
  for (let r = 0; r < GRID_SIZE; r++) {
    for (let c = 0; c < GRID_SIZE; c++) {
      if (!filled[r][c] || board[r][c]) continue;
      const src = cellEls[r][c];
      const el = document.createElement("div");
      el.className = "clear-cell";
      el.style.cssText = `left:${src.offsetLeft}px;top:${src.offsetTop}px;width:${src.offsetWidth}px;height:${src.offsetHeight}px`;
      const inner = document.createElement("div");
      inner.className = "clear-inner";
      paintWood(inner, filled[r][c].color, filled[r][c].pos);
      const delay = 130 + 28 * (Math.abs(r - anchorR) + Math.abs(c - anchorC));
      last = Math.max(last, delay);
      inner.style.animationDelay = delay + "ms";
      if (placed.has(`${r}-${c}`)) settle(el);
      el.appendChild(inner);
      layer.appendChild(el);
    }
  }
  boardEl.appendChild(layer);
  setTimeout(() => layer.remove(), last + 400);
}

function commitSetAside(piece, index) {
  const snap = takeSnapshot();
  history = snap;
  sideSlot = piece;
  pieces = refillIfNeeded(pieces.map((p, i) => (i === index ? null : p)));
  runFinalized = false;
  checkGameOver();
  renderAll();
}

function handleUndo() {
  if (!history || drag) return;
  board = history.board;
  pieces = history.pieces;
  sideSlot = history.sideSlot;
  score = history.score;
  history = null;
  gameOver = false;
  renderAll();
}

function startNewGame() {
  if (!runFinalized && score > 0) {
    const list = loadHistory();
    list.push({ score, ts: Date.now() });
    saveHistory(list);
  }
  board = makeEmptyBoard();
  pieces = [randomPiece(), randomPiece(), randomPiece()];
  sideSlot = null;
  score = 0;
  gameOver = false;
  history = null;
  runFinalized = true;
  renderAll();
}

// ==================== Drag handling (pointer events: touch + mouse + pen) ====================
// W trakcie przeciągania zmienia się tylko położenie klocka (transform, raz na
// klatkę) i podgląd na planszy, gdy klocek przejdzie nad inne pole.
const DRAG_START = 10; // px: krótsze dotknięcie nie stawia klocka
const SNAP = 0.8; // w polach: jak daleko klocek „przyciąga” wolne miejsce
let drag = null;
let flyBack = null; // trwający powrót klocka na miejsce

function boardMetrics() {
  const rect = boardEl.getBoundingClientRect();
  const gap = parseFloat(getComputedStyle(boardEl).columnGap) || 0;
  return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom, gap, pitch: (rect.width + gap) / GRID_SIZE };
}

// Najbliższe miejsce dla klocka, którego lewy górny róg jest w punkcie (x, y).
function findAnchor(piece, x, y, m) {
  const { maxR, maxC } = shapeDims(piece.shape);
  const clamp = (v, max) => Math.max(0, Math.min(max, v));
  const fr = clamp((y - m.top) / m.pitch, GRID_SIZE - maxR);
  const fc = clamp((x - m.left) / m.pitch, GRID_SIZE - maxC);
  const r0 = Math.round(fr), c0 = Math.round(fc);
  if (canPlace(board, piece.shape, r0, c0)) return { r: r0, c: c0, ok: true };
  let best = null;
  for (let r = r0 - 1; r <= r0 + 1; r++) {
    for (let c = c0 - 1; c <= c0 + 1; c++) {
      const dist = Math.hypot(r - fr, c - fc);
      if (dist <= SNAP && (!best || dist < best.dist) && canPlace(board, piece.shape, r, c)) best = { r, c, ok: true, dist };
    }
  }
  return best || { r: r0, c: c0, ok: false };
}

function locate() {
  const { piece, source, m, w, h } = drag;
  const cx = drag.tx, cy = drag.ty; // środek klocka
  const s = drag.slotRect;
  const inSlot = (x, y) => x >= s.left - 16 && x <= s.right + 16 && y >= s.top - 16 && y <= s.bottom + 16;
  const belowBoard = cy > m.bottom;
  if (belowBoard && (inSlot(cx, cy) || inSlot(drag.px, drag.py))) {
    return { overSide: source === "tray" && !sideSlot };
  }
  const half = m.pitch / 2;
  if (cx < m.left - half || cx > m.right + half || cy < m.top - half || cy > m.bottom + half) return {};
  return { anchor: findAnchor(piece, cx - w / 2, cy - h / 2, m) };
}

function showPreview(spot) {
  const a = spot.anchor;
  const key = a ? `${a.r}-${a.c}-${a.ok}` : spot.overSide ? "side" : "";
  if (key === drag.key) return;
  drag.key = key;
  clearPreview();
  sideSlotEl.classList.toggle("active", !!spot.overSide);
  if (!a) return;
  drag.piece.shape.forEach(([dr, dc]) => {
    const el = cellEls[a.r + dr][a.c + dc];
    el.classList.add(a.ok ? "preview-valid" : "preview-invalid");
    el.style.setProperty("--ghost", drag.piece.color);
    drag.marked.push(el);
  });
  if (!a.ok) return;
  // Podświetl linie, które ten ruch domknie.
  const { rows, cols } = fullLines(withPiece(board, drag.piece, a.r, a.c));
  for (let i = 0; i < GRID_SIZE; i++) {
    rows.forEach((r) => { cellEls[r][i].classList.add("will-clear"); drag.marked.push(cellEls[r][i]); });
    cols.forEach((c) => { cellEls[i][c].classList.add("will-clear"); drag.marked.push(cellEls[i][c]); });
  }
}
function clearPreview() {
  drag.marked.forEach((el) => {
    el.classList.remove("preview-valid", "preview-invalid", "will-clear");
    el.style.removeProperty("--ghost");
  });
  drag.marked = [];
  sideSlotEl.classList.remove("active");
}

function setFloating(x, y, scale, w, h) {
  floatingPieceEl.style.transform = `translate3d(${x - w / 2}px, ${y - h / 2}px, 0) scale(${scale})`;
}

function dragFrame(now) {
  if (!drag) return;
  const dt = Math.min(50, now - drag.last);
  drag.last = now;
  // Klocek płynnie dogania palec, tak samo szybko przy 60 i 120 Hz.
  const k = 1 - Math.exp(-dt / 28);
  drag.x += (drag.tx - drag.x) * k;
  drag.y += (drag.ty - drag.y) * k;
  drag.scale += (1 - drag.scale) * (1 - Math.exp(-dt / 45));
  setFloating(drag.x, drag.y, drag.scale, drag.w, drag.h);
  if (drag.dirty) {
    drag.dirty = false;
    showPreview(drag.moved ? locate() : {});
  }
  drag.raf = requestAnimationFrame(dragFrame);
}

function pointTo(e) {
  drag.px = e.clientX;
  drag.py = e.clientY;
  drag.tx = e.clientX;
  // Palec jest zawsze pod klockiem i go nie zasłania.
  drag.ty = e.clientY - drag.h / 2 - (e.pointerType === "mouse" ? 8 : 34);
  if (Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) > DRAG_START) drag.moved = true;
  drag.dirty = true;
}

function startDrag(e, piece, source, index, originEl) {
  if (!piece || gameOver || drag) return;
  e.preventDefault();
  if (flyBack) flyBack();
  const m = boardMetrics();
  const { maxR, maxC } = shapeDims(piece.shape);
  const shapeEl = originEl.querySelector(".shape-grid");
  const o = shapeEl.getBoundingClientRect();
  drag = {
    piece, source, index, m, shapeEl,
    pointerId: e.pointerId,
    slotRect: sideSlotEl.getBoundingClientRect(),
    w: maxC * m.pitch - m.gap, h: maxR * m.pitch - m.gap,
    x: o.left + o.width / 2, y: o.top + o.height / 2,
    scale: trayPitch(piece.shape) / m.pitch,
    startX: e.clientX, startY: e.clientY,
    moved: false, marked: [], key: "", last: performance.now(),
  };
  drag.home = { x: drag.x, y: drag.y, scale: drag.scale };
  renderShapeGrid(floatingPieceEl, piece, m.pitch, m.gap);
  setFloating(drag.x, drag.y, drag.scale, drag.w, drag.h);
  floatingPieceEl.classList.remove("hidden");
  shapeEl.classList.add("lifted");
  pointTo(e);
  drag.raf = requestAnimationFrame(dragFrame);
  window.addEventListener("pointermove", onPointerMove);
  window.addEventListener("pointerup", onPointerEnd);
  window.addEventListener("pointercancel", onPointerEnd);
}

function onPointerMove(e) {
  if (drag && e.pointerId === drag.pointerId) pointTo(e);
}

function onPointerEnd(e) {
  if (!drag || e.pointerId !== drag.pointerId) return;
  const cancelled = e.type === "pointercancel";
  if (!cancelled) pointTo(e);
  const d = drag;
  const spot = !cancelled && d.moved ? locate() : {};
  cancelAnimationFrame(d.raf);
  clearPreview();
  drag = null;
  window.removeEventListener("pointermove", onPointerMove);
  window.removeEventListener("pointerup", onPointerEnd);
  window.removeEventListener("pointercancel", onPointerEnd);

  if (spot.overSide) {
    floatingPieceEl.classList.add("hidden");
    commitSetAside(d.piece, d.index);
  } else if (spot.anchor && spot.anchor.ok) {
    floatingPieceEl.classList.add("hidden");
    const { r, c } = spot.anchor;
    commitPlacement(d.piece, d.source, d.index, r, c, {
      x: d.x - d.w / 2 - (d.m.left + c * d.m.pitch),
      y: d.y - d.h / 2 - (d.m.top + r * d.m.pitch),
    });
  } else {
    returnHome(d);
  }
}

// Ruch nieudany: klocek wraca płynnie na swoje miejsce.
function returnHome(d) {
  const finish = () => {
    clearTimeout(timer);
    flyBack = null;
    floatingPieceEl.classList.remove("returning");
    floatingPieceEl.classList.add("hidden");
    d.shapeEl.classList.remove("lifted");
  };
  const timer = setTimeout(finish, 240);
  flyBack = finish;
  floatingPieceEl.classList.add("returning");
  setFloating(d.home.x, d.home.y, d.home.scale, d.w, d.h);
}

trayEl.addEventListener("pointerdown", (e) => {
  const tile = e.target.closest(".piece-tile");
  if (!tile) return;
  const idx = parseInt(tile.dataset.idx, 10);
  const piece = pieces[idx];
  startDrag(e, piece, "tray", idx, tile);
});

sideSlotEl.addEventListener("pointerdown", (e) => {
  if (!sideSlot) return;
  startDrag(e, sideSlot, "side", null, sideSlotEl);
});

// ==================== Buttons ====================
undoBtn.addEventListener("click", handleUndo);
document.getElementById("btn-undo-overlay").addEventListener("click", handleUndo);
document.getElementById("btn-newgame-overlay").addEventListener("click", startNewGame);

// ==================== Settings modal ====================
const settingsModal = document.getElementById("settings-modal");
const rankingsModal = document.getElementById("rankings-modal");
document.getElementById("btn-settings").addEventListener("click", () => openModal(settingsModal));
document.getElementById("btn-rankings").addEventListener("click", () => { openModal(rankingsModal); renderRankings(); });
document.querySelectorAll("[data-close]").forEach((btn) => {
  btn.addEventListener("click", () => closeModal(document.getElementById(btn.dataset.close)));
});
[settingsModal, rankingsModal].forEach((modal) => {
  modal.addEventListener("click", (e) => { if (e.target === modal) closeModal(modal); });
});
function openModal(modal) { modal.classList.remove("hidden"); }
function closeModal(modal) { modal.classList.add("hidden"); }

const colorModeSegmented = document.getElementById("color-mode-segmented");
const colorSwatchBlock = document.getElementById("color-swatch-block");
const colorSwatchesEl = document.getElementById("color-swatches");

function renderSettingsUI() {
  colorModeSegmented.querySelectorAll(".segment").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.mode === settings.colorMode);
  });
  colorSwatchBlock.style.display = settings.colorMode === "single" ? "block" : "none";
  colorSwatchesEl.innerHTML = "";
  PALETTE.forEach((color) => {
    const sw = document.createElement("button");
    sw.className = "swatch";
    paintWood(sw, color, "40% 60%");
    if (settings.singleColor === color) sw.classList.add("selected");
    sw.addEventListener("click", () => {
      settings.singleColor = color;
      saveSettings(settings);
      renderSettingsUI();
    });
    colorSwatchesEl.appendChild(sw);
  });
}
colorModeSegmented.querySelectorAll(".segment").forEach((btn) => {
  btn.addEventListener("click", () => {
    settings.colorMode = btn.dataset.mode;
    saveSettings(settings);
    renderSettingsUI();
  });
});

// ==================== Rankings modal ====================
const rankingTabs = document.getElementById("ranking-tabs");
const rankingListEl = document.getElementById("ranking-list");
const rankingEmptyEl = document.getElementById("ranking-empty");
let activePeriod = "week";

rankingTabs.querySelectorAll(".segment").forEach((btn) => {
  btn.addEventListener("click", () => {
    activePeriod = btn.dataset.period;
    rankingTabs.querySelectorAll(".segment").forEach((b) => b.classList.toggle("active", b === btn));
    renderRankings();
  });
});

function renderRankings() {
  const periodMs = activePeriod === "week" ? 7 * 24 * 3600 * 1000
    : activePeriod === "month" ? 30 * 24 * 3600 * 1000
    : null;
  const scores = topScores(periodMs, 10);
  rankingListEl.innerHTML = "";
  rankingEmptyEl.classList.toggle("hidden", scores.length > 0);
  scores.forEach((rec, i) => {
    const li = document.createElement("li");
    li.className = "ranking-item";
    const date = new Date(rec.ts);
    const dateStr = date.toLocaleDateString("pl-PL", { day: "2-digit", month: "2-digit", year: "2-digit" });
    li.innerHTML = `<span class="ranking-rank">#${i + 1}</span><span class="ranking-score">${rec.score} pkt</span><span class="ranking-date">${dateStr}</span>`;
    rankingListEl.appendChild(li);
  });
}

// ==================== Init ====================
buildBoardDom();
renderSettingsUI();
checkGameOver();
renderAll();

// ==================== PWA service worker ====================
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("service-worker.js").catch(() => {});
  });
}
