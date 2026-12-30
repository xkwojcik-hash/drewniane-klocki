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

const OLD_PALETTE = ["#B8CFC0", "#A9C1DE", "#E7B8C2", "#EAD3A0", "#C9BCE0", "#E3C9A8"];
const PALETTE = ["#76B28D", "#6C9BD2", "#DE8299", "#E6BC55", "#A48CD0", "#D3935A"];
const GRID_SIZE = 10;
const LIFT = 56;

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
      // Kolor zapisany przed zmianą palety zamieniamy na jego nowy odpowiednik.
      const old = OLD_PALETTE.indexOf(s.singleColor);
      if (old !== -1) s.singleColor = PALETTE[old];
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
let flashCells = [];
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
  return { id: idSeq++, shape, color };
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

function renderBoard(dragPreview) {
  for (let r = 0; r < GRID_SIZE; r++) {
    for (let c = 0; c < GRID_SIZE; c++) {
      const el = cellEls[r][c];
      const cellColor = board[r][c];
      const key = `${r}-${c}`;
      const flashing = flashCells.some(([fr, fc]) => fr === r && fc === c);
      el.classList.remove("preview-invalid", "filled");
      if (flashing) {
        el.style.background = "#FFFFFF";
      } else if (dragPreview && dragPreview.validSet.has(key)) {
        el.style.background = dragPreview.color;
      } else if (dragPreview && dragPreview.invalidSet.has(key)) {
        el.classList.add("preview-invalid");
        el.style.background = "";
      } else {
        el.style.background = cellColor || "";
        if (cellColor) el.classList.add("filled");
      }
    }
  }
}

function renderShapeGrid(container, shape, color, cellSize) {
  container.innerHTML = "";
  container.className = "shape-grid";
  const { maxR, maxC } = shapeDims(shape);
  container.style.width = maxC * cellSize + "px";
  container.style.height = maxR * cellSize + "px";
  shape.forEach(([r, c]) => {
    const div = document.createElement("div");
    div.className = "shape-cell";
    div.style.left = c * cellSize + "px";
    div.style.top = r * cellSize + "px";
    div.style.width = cellSize - 2 + "px";
    div.style.height = cellSize - 2 + "px";
    div.style.background = color;
    container.appendChild(div);
  });
}

function renderTray(draggingId) {
  trayEl.innerHTML = "";
  pieces.forEach((piece, idx) => {
    const tile = document.createElement("div");
    tile.className = "piece-tile";
    tile.dataset.source = "tray";
    tile.dataset.idx = idx;
    if (piece) {
      if (draggingId === piece.id) tile.classList.add("dimmed");
      const { maxR, maxC } = shapeDims(piece.shape);
      const dim = Math.max(maxR, maxC);
      const cellSize = Math.min(16, 60 / dim);
      const inner = document.createElement("div");
      tile.appendChild(inner);
      renderShapeGrid(inner, piece.shape, piece.color, cellSize);
    }
    trayEl.appendChild(tile);
  });
}

function renderSideSlot(draggingId, overSide) {
  sideSlotEl.innerHTML = "";
  sideSlotEl.classList.remove("filled", "active", "dimmed");
  sideSlotEl.dataset.source = "side";
  if (overSide) sideSlotEl.classList.add("active");
  if (sideSlot) {
    sideSlotEl.classList.add("filled");
    sideSlotEl.style.setProperty("--piece-color", sideSlot.color);
    sideSlotEl.style.borderColor = sideSlot.color;
    sideSlotEl.style.background = overSide ? "#F3EEFA" : "#FFFFFF";
    if (draggingId === sideSlot.id) sideSlotEl.classList.add("dimmed");
    const { maxR, maxC } = shapeDims(sideSlot.shape);
    const dim = Math.max(maxR, maxC);
    const cellSize = Math.min(16, 60 / dim);
    const inner = document.createElement("div");
    sideSlotEl.appendChild(inner);
    renderShapeGrid(inner, sideSlot.shape, sideSlot.color, cellSize);
  } else {
    sideSlotEl.style.borderColor = overSide ? "#C9BCE0" : "#DBD6CC";
    sideSlotEl.style.background = overSide ? "#F3EEFA" : "transparent";
  }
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

function renderAll(dragPreview) {
  renderBoard(dragPreview);
  renderTray(dragPreview ? dragPreview.pieceId : null);
  renderSideSlot(dragPreview ? dragPreview.pieceId : null, dragPreview ? dragPreview.overSide : false);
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

function commitPlacement(piece, source, index, anchorR, anchorC) {
  if (!canPlace(board, piece.shape, anchorR, anchorC)) {
    // Invalid drop: nothing changes, just reset the visuals so the piece
    // visibly snaps back to the tray instead of looking stuck/half-hidden.
    renderAll(null);
    return;
  }
  const snap = takeSnapshot();

  const newBoard = deepCopyBoard(board);
  for (const [dr, dc] of piece.shape) newBoard[anchorR + dr][anchorC + dc] = piece.color;

  const fullRows = [];
  const fullCols = [];
  for (let r = 0; r < GRID_SIZE; r++) if (newBoard[r].every((cell) => cell)) fullRows.push(r);
  for (let c = 0; c < GRID_SIZE; c++) if (newBoard.every((row) => row[c])) fullCols.push(c);

  const cellsToFlash = [];
  fullRows.forEach((r) => cellsToFlash.push(...Array.from({ length: GRID_SIZE }, (_, c) => [r, c])));
  fullCols.forEach((c) => cellsToFlash.push(...Array.from({ length: GRID_SIZE }, (_, r) => [r, c])));

  const linesCleared = fullRows.length + fullCols.length;
  let gained = piece.shape.length;
  if (linesCleared > 0) {
    gained += 10 * linesCleared * lineMultiplier(linesCleared);
  }

  history = snap;
  board = newBoard;
  score += gained;
  runFinalized = false;

  if (source === "tray") {
    let updated = pieces.map((p, i) => (i === index ? null : p));
    updated = refillIfNeeded(updated);
    pieces = updated;
  } else if (source === "side") {
    sideSlot = null;
  }

  if (linesCleared === 0) {
    // No animation pending: the board shown right now IS the final state.
    checkGameOver();
  }
  renderAll(null);

  if (linesCleared > 0) {
    flashCells = cellsToFlash;
    renderBoard(null);
    setTimeout(() => {
      const cleared = deepCopyBoard(board);
      fullRows.forEach((r) => { for (let c = 0; c < GRID_SIZE; c++) cleared[r][c] = null; });
      fullCols.forEach((c) => { for (let r = 0; r < GRID_SIZE; r++) cleared[r][c] = null; });
      board = cleared;
      flashCells = [];
      // Only now, once the cleared lines have actually freed up space, do we
      // check whether any move is still possible — checking before this
      // point used a board that still looked full and caused false
      // "game over" right after a big clear.
      checkGameOver();
      renderAll(null);
    }, 220);
  }
}

function commitSetAside(piece, index) {
  const snap = takeSnapshot();
  history = snap;
  sideSlot = piece;
  pieces = refillIfNeeded(pieces.map((p, i) => (i === index ? null : p)));
  runFinalized = false;
  checkGameOver();
  renderAll(null);
}

function handleUndo() {
  if (!history) return;
  board = history.board;
  pieces = history.pieces;
  sideSlot = history.sideSlot;
  score = history.score;
  history = null;
  gameOver = false;
  flashCells = [];
  renderAll(null);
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
  flashCells = [];
  history = null;
  runFinalized = true;
  renderAll(null);
}

// ==================== Drag handling (pointer events: touch + mouse + pen) ====================
let dragState = null; // {piece, source, index, pointerId}

function computeDragPreview(piece, clientX, clientY) {
  const rect = boardEl.getBoundingClientRect();
  const cellSize = rect.width / GRID_SIZE;
  const { maxR, maxC } = shapeDims(piece.shape);
  const shapeW = maxC * cellSize, shapeH = maxR * cellSize;
  const ghostX = clientX;
  const ghostY = clientY - LIFT; // the point the floating piece is actually drawn around
  const topLeftX = ghostX - shapeW / 2;
  const topLeftY = ghostY - shapeH / 2;
  let anchorC = Math.round((topLeftX - rect.left) / cellSize);
  let anchorR = Math.round((topLeftY - rect.top) / cellSize);

  const withinLoose =
    ghostY >= rect.top - cellSize &&
    ghostY <= rect.bottom + cellSize &&
    ghostX >= rect.left - cellSize &&
    ghostX <= rect.right + cellSize;

  // Both zones are checked against the SAME point (the visible floating
  // piece), so they can never both claim the same physical spot — the board
  // and the side slot don't visually overlap on screen.
  const srect = sideSlotEl.getBoundingClientRect();
  const overSide =
    ghostX >= srect.left - 16 && ghostX <= srect.right + 16 &&
    ghostY >= srect.top - 16 && ghostY <= srect.bottom + 16;

  const overBoard = withinLoose && !overSide;

  const validSet = new Set();
  const invalidSet = new Set();
  if (overBoard) {
    // Clamp so the whole piece always stays within the board, even if the
    // finger drags past the edge — it just sticks fully inside at the border.
    anchorC = Math.max(0, Math.min(GRID_SIZE - maxC, anchorC));
    anchorR = Math.max(0, Math.min(GRID_SIZE - maxR, anchorR));
    const ok = canPlace(board, piece.shape, anchorR, anchorC);
    piece.shape.forEach(([dr, dc]) => {
      const r = anchorR + dr, c = anchorC + dc;
      if (ok) validSet.add(`${r}-${c}`);
      else invalidSet.add(`${r}-${c}`);
    });
  }

  return { anchorR, anchorC, validSet, invalidSet, overBoard, overSide, color: piece.color, pieceId: piece.id };
}

function updateFloatingPiece(clientX, clientY, piece) {
  const y = clientY - LIFT;
  const cellSize = 30;
  const { maxR, maxC } = shapeDims(piece.shape);
  floatingPieceEl.classList.remove("hidden");
  floatingPieceEl.style.left = clientX - (maxC * cellSize) / 2 + "px";
  floatingPieceEl.style.top = y - (maxR * cellSize) / 2 + "px";
  renderShapeGrid(floatingPieceEl, piece.shape, piece.color, cellSize);
}

function onPointerMoveWindow(e) {
  if (!dragState || e.pointerId !== dragState.pointerId) return;
  e.preventDefault();
  const preview = computeDragPreview(dragState.piece, e.clientX, e.clientY);
  dragState.preview = preview;
  updateFloatingPiece(e.clientX, e.clientY, dragState.piece);
  renderAll(preview);
}

function endDrag() {
  if (!dragState) return;
  const { piece, source, index, preview } = dragState;
  if (preview && preview.overSide && source === "tray" && sideSlot === null) {
    commitSetAside(piece, index);
  } else if (preview && preview.overBoard) {
    commitPlacement(piece, source, index, preview.anchorR, preview.anchorC);
  } else {
    renderAll(null);
  }
  window.removeEventListener("pointermove", onPointerMoveWindow);
  window.removeEventListener("pointerup", onPointerUpWindow);
  window.removeEventListener("pointercancel", onPointerUpWindow);
  dragState = null;
  floatingPieceEl.classList.add("hidden");
}

function onPointerUpWindow(e) {
  if (!dragState || e.pointerId !== dragState.pointerId) return;
  endDrag();
}

function startDrag(e, piece, source, index) {
  if (!piece || gameOver) return;
  e.preventDefault();
  dragState = { piece, source, index, pointerId: e.pointerId, preview: null };
  updateFloatingPiece(e.clientX, e.clientY, piece);
  renderAll({ validSet: new Set(), invalidSet: new Set(), overSide: false, pieceId: piece.id, color: piece.color });
  window.addEventListener("pointermove", onPointerMoveWindow, { passive: false });
  window.addEventListener("pointerup", onPointerUpWindow);
  window.addEventListener("pointercancel", onPointerUpWindow);
}

trayEl.addEventListener("pointerdown", (e) => {
  const tile = e.target.closest(".piece-tile");
  if (!tile) return;
  const idx = parseInt(tile.dataset.idx, 10);
  const piece = pieces[idx];
  startDrag(e, piece, "tray", idx);
});

sideSlotEl.addEventListener("pointerdown", (e) => {
  if (!sideSlot) return;
  startDrag(e, sideSlot, "side", null);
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
    sw.style.background = color;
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
renderAll(null);

// ==================== PWA service worker ====================
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("service-worker.js").catch(() => {});
  });
}
