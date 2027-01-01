(() => {
  'use strict';

  const STORAGE_KEY = 'shift_schedule_marker_v1';

  // 預設 2027 年 2 月月曆底圖精準格線座標（對應 757x524 原圖）
  const DEFAULT_GRID = {
    xLines: [1.5, 110, 218, 326, 434, 542, 650, 756.5],
    yLines: [86, 174, 262, 350, 438, 523.5],
  };

  const MODE_DESCRIPTIONS = {
    date: '目前模式：點日期（點擊下方月曆格子即可標記，再點一次取消）',
    box: '目前模式：拖曳畫框（在月曆上按住拖曳即可自由畫出框線）',
    draw: '目前模式：自由寫字（在月曆上按住即可自由手繪或寫字）',
    erase: '目前模式：橡皮擦（點擊或滑過已標記的框線、文字或筆跡即可清除）',
  };

  const state = {
    mode: 'date',
    color: '#e11d1d',
    label: '',
    monthValue: '2027-02',
    title: '2027年2月 班表標記工具',
    imgWidth: 757,
    imgHeight: 524,
    bgImage: null,
    isCustomBg: false,
    grid: cloneObj(DEFAULT_GRID),
    // 標記資料
    cellMarks: {}, // key: "row-col", value: { row, col, color, text }
    boxes: [],     // { id, x, y, w, h, color, text }
    strokes: [],   // { id, color, width, points: [{x, y}] }
    history: [],   // 復原堆疊
    // 互動暫存狀態
    hoverCell: null,
    isPointerDown: false,
    dragStart: null,
    dragCurrent: null,
    activeStroke: null,
    erasedInDrag: false,
    // 調整格線狀態
    isAdjustingGrid: false,
    activeGridHandle: null, // 'top' | 'bottom' | 'left' | 'right'
  };

  // DOM 元素
  const canvas = document.getElementById('scheduleCanvas');
  const ctx = canvas.getContext('2d');
  const modeBtns = document.querySelectorAll('.mode-btn[data-mode]');
  const colorDots = document.querySelectorAll('.color-dot');
  const labelInput = document.getElementById('labelInput');
  const chipBtns = document.querySelectorAll('.chip-btn[data-tag]');
  const undoBtn = document.getElementById('undoBtn');
  const clearBtn = document.getElementById('clearBtn');
  const adjustGridBtn = document.getElementById('adjustGridBtn');
  const gridAdjustPanel = document.getElementById('gridAdjustPanel');
  const gridRowsBtns = document.querySelectorAll('.grid-rows-btn');
  const autoGridBtn = document.getElementById('autoGridBtn');
  const doneGridBtn = document.getElementById('doneGridBtn');
  const changeBgBtn = document.getElementById('changeBgBtn');
  const bgFileInput = document.getElementById('bgFileInput');
  const downloadBtn = document.getElementById('downloadBtn');
  const statusBar = document.getElementById('statusBar');
  const markCountBadge = document.getElementById('markCountBadge');
  const appTitleEl = document.getElementById('appTitle');
  const headerMonthText = document.getElementById('headerMonthText');
  const canvasMonthBadge = document.getElementById('canvasMonthBadge');
  const monthBadgeBtn = document.getElementById('monthBadgeBtn');
  const monthModal = document.getElementById('monthModal');
  const monthPickerInput = document.getElementById('monthPickerInput');
  const customTitleInput = document.getElementById('customTitleInput');
  const cancelMonthBtn = document.getElementById('cancelMonthBtn');
  const saveMonthBtn = document.getElementById('saveMonthBtn');
  const exportModal = document.getElementById('exportModal');
  const exportPreviewImg = document.getElementById('exportPreviewImg');
  const closeExportBtn = document.getElementById('closeExportBtn');
  const retryDownloadBtn = document.getElementById('retryDownloadBtn');
  const toastEl = document.getElementById('toast');

  let toastTimer = null;
  let lastExportDataUrl = '';

  function cloneObj(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function showToast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastEl.classList.remove('show');
    }, 2200);
  }

  // ===== 歷史紀錄與自動儲存 =====
  function pushHistory() {
    state.history.push({
      cellMarks: cloneObj(state.cellMarks),
      boxes: cloneObj(state.boxes),
      strokes: cloneObj(state.strokes),
    });
    if (state.history.length > 50) {
      state.history.shift();
    }
    updateUndoUI();
  }

  function updateUndoUI() {
    undoBtn.disabled = state.history.length === 0;
    const total = Object.keys(state.cellMarks).length + state.boxes.length + state.strokes.length;
    markCountBadge.textContent = `已標記 ${total} 項`;
  }

  function saveToStorage() {
    try {
      const payload = {
        monthValue: state.monthValue,
        title: state.title,
        cellMarks: state.cellMarks,
        boxes: state.boxes,
        strokes: state.strokes,
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch (_) {
      // 忽略瀏覽器儲存限制
    }
  }

  function loadFromStorage() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const saved = JSON.parse(raw);
      if (saved.monthValue) state.monthValue = saved.monthValue;
      if (saved.title) state.title = saved.title;
      if (saved.cellMarks && typeof saved.cellMarks === 'object') state.cellMarks = saved.cellMarks;
      if (Array.isArray(saved.boxes)) state.boxes = saved.boxes;
      if (Array.isArray(saved.strokes)) state.strokes = saved.strokes;
      applyHeaderText();
    } catch (_) {
      // 忽略損毀資料
    }
  }

  function applyHeaderText() {
    const slashMonth = state.monthValue.replace('-', '/');
    appTitleEl.textContent = state.title;
    document.title = state.title;
    headerMonthText.textContent = slashMonth;
    canvasMonthBadge.textContent = slashMonth;
  }

  // ===== 自動偵測月曆格線（支援深色格線月曆與 TimeTree 等淺灰線手機月曆） =====
  function buildUniformGrid(left, right, top, bottom, rows = 5, cols = 7) {
    const xLines = [];
    const yLines = [];
    for (let c = 0; c <= cols; c++) {
      xLines.push(left + ((right - left) / cols) * c);
    }
    for (let r = 0; r <= rows; r++) {
      yLines.push(top + ((bottom - top) / rows) * r);
    }
    return { xLines, yLines };
  }

  function detectCalendarGrid(img) {
    const w = img.naturalWidth || img.width;
    const h = img.naturalHeight || img.height;

    const off = document.createElement('canvas');
    off.width = w;
    off.height = h;
    const octx = off.getContext('2d', { willReadFrequently: true });
    octx.drawImage(img, 0, 0, w, h);
    const data = octx.getImageData(0, 0, w, h).data;

    const groupLines = (arr, maxGap = 2) => {
      if (!arr.length) return [];
      const groups = [[arr[0]]];
      for (let i = 1; i < arr.length; i++) {
        if (arr[i] <= groups[groups.length - 1][groups[groups.length - 1].length - 1] + maxGap) {
          groups[groups.length - 1].push(arr[i]);
        } else {
          groups.push([arr[i]]);
        }
      }
      return groups.map((g) => g.reduce((a, b) => a + b, 0) / g.length);
    };

    // 計算每一列的深色比例、平均亮度與均勻度
    const rowDarkRatio = new Float32Array(h);
    const rowMean = new Float32Array(h);
    const rowStd = new Float32Array(h);

    for (let y = 0; y < h; y++) {
      let dark = 0;
      let sum = 0;
      let sumSq = 0;
      for (let x = 0; x < w; x++) {
        const idx = (y * w + x) * 4;
        const lum = (data[idx] + data[idx + 1] + data[idx + 2]) / 3;
        if (lum < 150) dark++;
        sum += lum;
        sumSq += lum * lum;
      }
      const mean = sum / w;
      rowDarkRatio[y] = dark / w;
      rowMean[y] = mean;
      rowStd[y] = Math.sqrt(Math.max(0, sumSq / w - mean * mean));
    }

    // 1. 先嘗試深色格線偵測（如公曆月曆）
    const darkHCands = [];
    for (let y = 0; y < h; y++) {
      if (rowDarkRatio[y] > 0.65) darkHCands.push(y);
    }
    const darkHLines = groupLines(darkHCands);

    const startY = Math.floor(h * 0.18);
    const darkVCands = [];
    for (let x = 0; x < w; x++) {
      let dark = 0;
      for (let y = startY; y < h; y++) {
        const idx = (y * w + x) * 4;
        const lum = (data[idx] + data[idx + 1] + data[idx + 2]) / 3;
        if (lum < 150) dark++;
      }
      if (dark / (h - startY) > 0.6) darkVCands.push(x);
    }
    const darkVLines = groupLines(darkVCands);

    const bodyDarkH = darkHLines.filter((y) => y > h * 0.12 && y < h * 0.97);
    if (bodyDarkH.length >= 5 && bodyDarkH.length <= 7 && darkVLines.length >= 6 && darkVLines.length <= 9) {
      let xLines = [...darkVLines];
      if (xLines[0] > w * 0.08) xLines.unshift(1);
      if (xLines[xLines.length - 1] < w * 0.92) xLines.push(w - 1);
      let yLines = [...bodyDarkH];
      if (yLines[yLines.length - 1] < h * 0.94) yLines.push(h - 1);
      if (xLines.length === 8 && (yLines.length === 6 || yLines.length === 7)) {
        return { xLines, yLines };
      }
    }

    // 2. 嘗試偵測淺灰水平分隔線（如 TimeTree、Google 日曆等手機直式截圖）
    const lightHCands = [];
    for (let y = Math.floor(h * 0.07); y < Math.floor(h * 0.96); y++) {
      // 均勻的細灰線（比上下略暗，且整列顏色一致）
      if (rowMean[y] < 252 && rowMean[y] > 180 && rowStd[y] < 14) {
        const above = rowMean[Math.max(0, y - 3)];
        const below = rowMean[Math.min(h - 1, y + 3)];
        if (above - rowMean[y] > 1.5 || below - rowMean[y] > 1.5) {
          lightHCands.push(y);
        }
      }
    }
    const lightHLines = groupLines(lightHCands, 3);

    // 尋找最符合等間距（5 列或 6 列）的水平線群組
    let bestGrid = null;
    let bestScore = -1;
    for (const rows of [5, 6]) {
      for (const topY of lightHLines) {
        if (topY < h * 0.06 || topY > h * 0.25) continue;
        // 嘗試以圖片底端或倒數幾條線作為結束位置
        const bottomCandidates = [h - 1, ...lightHLines.filter((y) => y > h * 0.85)];
        for (const bottomY of bottomCandidates) {
          const span = bottomY - topY;
          if (span < h * 0.65) continue;
          const step = span / rows;
          let matched = 0;
          for (let r = 0; r < rows; r++) {
            const expected = topY + step * r;
            if (lightHLines.some((ly) => Math.abs(ly - expected) <= Math.max(8, h * 0.015))) {
              matched++;
            }
          }
          if (matched >= 4 && matched > bestScore) {
            bestScore = matched;
            bestGrid = buildUniformGrid(1, w - 1, topY, bottomY, rows, 7);
          }
        }
      }
    }

    if (bestGrid) {
      return bestGrid;
    }

    // 3. 備援：依圖片比例推估（直式手機截圖通常頂部約 10%，橫式月曆約 16.4%）
    const isPortrait = h > w * 1.15;
    const defaultTop = isPortrait ? h * 0.1 : h * 0.164;
    return buildUniformGrid(1, w - 1, defaultTop, h - 1, 5, 7);
  }

  // ===== 載入底圖 =====
  function loadBackgroundImage(src, isDefault = false) {
    const img = new Image();
    img.onload = () => {
      state.bgImage = img;
      state.imgWidth = img.naturalWidth || img.width;
      state.imgHeight = img.naturalHeight || img.height;
      state.isCustomBg = !isDefault;
      canvasMonthBadge.hidden = state.isCustomBg;

      if (isDefault && state.imgWidth === 757 && state.imgHeight === 524) {
        state.grid = cloneObj(DEFAULT_GRID);
      } else {
        state.grid = detectCalendarGrid(img);
      }

      syncGridRowsUI();
      setupCanvasResolution();
      render();
    };
    img.onerror = () => {
      showToast('無法載入月曆底圖，請重新選擇圖片');
    };
    img.src = src;
  }

  function setupCanvasResolution() {
    // 使用 2 倍內部解析度，確保框線與文字放大或存相簿都銳利清晰
    const scale = 2;
    canvas.width = state.imgWidth * scale;
    canvas.height = state.imgHeight * scale;
  }

  // ===== 座標轉換與格子查詢 =====
  function getImageCoords(evt) {
    const rect = canvas.getBoundingClientRect();
    const x = ((evt.clientX - rect.left) / rect.width) * state.imgWidth;
    const y = ((evt.clientY - rect.top) / rect.height) * state.imgHeight;
    return { x, y };
  }

  function getCellAt(x, y) {
    const { xLines, yLines } = state.grid;
    let col = -1;
    let row = -1;
    for (let c = 0; c < xLines.length - 1; c++) {
      if (x >= xLines[c] && x <= xLines[c + 1]) {
        col = c;
        break;
      }
    }
    for (let r = 0; r < yLines.length - 1; r++) {
      if (y >= yLines[r] && y <= yLines[r + 1]) {
        row = r;
        break;
      }
    }
    if (col === -1 || row === -1) return null;
    return {
      row,
      col,
      key: `${row}-${col}`,
      x: xLines[col],
      y: yLines[row],
      w: xLines[col + 1] - xLines[col],
      h: yLines[row + 1] - yLines[row],
    };
  }

  function getCellRect(row, col) {
    const { xLines, yLines } = state.grid;
    if (col < 0 || col >= xLines.length - 1 || row < 0 || row >= yLines.length - 1) {
      return null;
    }
    return {
      x: xLines[col],
      y: yLines[row],
      w: xLines[col + 1] - xLines[col],
      h: yLines[row + 1] - yLines[row],
    };
  }

  // ===== 繪圖工具 =====
  function drawRoundedRectPath(c, x, y, w, h, r) {
    const radius = Math.min(r, w / 2, h / 2);
    c.beginPath();
    c.moveTo(x + radius, y);
    c.arcTo(x + w, y, x + w, y + h, radius);
    c.arcTo(x + w, y + h, x, y + h, radius);
    c.arcTo(x, y + h, x, y, radius);
    c.arcTo(x, y, x + w, y, radius);
    c.closePath();
  }

  function drawMarkBox(c, x, y, w, h, color, text, isCell = true) {
    const pad = isCell ? 3.5 : 0;
    const bx = x + pad;
    const by = y + pad;
    const bw = Math.max(4, w - pad * 2);
    const bh = Math.max(4, h - pad * 2);
    const lineWidth = Math.max(3.6, Math.min(state.imgWidth, state.imgHeight) * 0.009);

    c.save();
    // 僅繪製清晰彩色邊框（內部完全透明，不加底色）
    drawRoundedRectPath(c, bx, by, bw, bh, 5);
    c.lineWidth = lineWidth;
    c.strokeStyle = color;
    c.lineJoin = 'round';
    c.stroke();

    // 若有文字，於格子左下／底部繪製高對比膠囊標籤
    const cleanText = (text || '').trim();
    if (cleanText) {
      const fontSize = Math.max(12, Math.min(18, bh * 0.23, (bw * 0.82) / Math.max(1.8, cleanText.length * 0.72)));
      c.font = `800 ${fontSize}px "Noto Sans TC", "Microsoft JhengHei", "PingFang TC", sans-serif`;
      const metrics = c.measureText(cleanText);
      const pillPadX = 6;
      const pillH = fontSize + 6;
      const pillW = Math.min(bw - 8, metrics.width + pillPadX * 2);
      const px = bx + (bw - pillW) / 2;
      const py = by + bh - pillH - 4;

      drawRoundedRectPath(c, px, py, pillW, pillH, 6);
      c.fillStyle = color;
      c.fill();

      c.fillStyle = '#ffffff';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText(cleanText, px + pillW / 2, py + pillH / 2 + 0.5, pillW - 6);
    }
    c.restore();
  }

  function hexToRgba(hex, alpha) {
    const clean = hex.replace('#', '');
    const bigint = parseInt(clean, 16);
    const r = (bigint >> 16) & 255;
    const g = (bigint >> 8) & 255;
    const b = bigint & 255;
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }

  function drawStroke(c, stroke) {
    if (!stroke.points || stroke.points.length === 0) return;
    c.save();
    c.strokeStyle = stroke.color;
    c.fillStyle = stroke.color;
    c.lineWidth = stroke.width;
    c.lineCap = 'round';
    c.lineJoin = 'round';

    if (stroke.points.length === 1) {
      c.beginPath();
      c.arc(stroke.points[0].x, stroke.points[0].y, stroke.width / 2, 0, Math.PI * 2);
      c.fill();
    } else {
      c.beginPath();
      c.moveTo(stroke.points[0].x, stroke.points[0].y);
      for (let i = 1; i < stroke.points.length; i++) {
        const prev = stroke.points[i - 1];
        const curr = stroke.points[i];
        const midX = (prev.x + curr.x) / 2;
        const midY = (prev.y + curr.y) / 2;
        c.quadraticCurveTo(prev.x, prev.y, midX, midY);
      }
      const last = stroke.points[stroke.points.length - 1];
      c.lineTo(last.x, last.y);
      c.stroke();
    }
    c.restore();
  }

  // ===== 主畫面渲染 =====
  function render(includeHover = true) {
    const scale = canvas.width / state.imgWidth;
    ctx.save();
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.scale(scale, scale);

    // 1. 底圖
    if (state.bgImage) {
      ctx.drawImage(state.bgImage, 0, 0, state.imgWidth, state.imgHeight);
    }

    // 2. 點日期模式：滑鼠移入預覽框
    if (includeHover && state.mode === 'date' && state.hoverCell) {
      const hc = state.hoverCell;
      ctx.save();
      drawRoundedRectPath(ctx, hc.x + 3.5, hc.y + 3.5, hc.w - 7, hc.h - 7, 5);
      ctx.setLineDash([6, 4]);
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = hexToRgba(state.color, 0.55);
      ctx.stroke();
      ctx.restore();
    }

    // 3. 已標記的日期格
    Object.values(state.cellMarks).forEach((mark) => {
      const rect = getCellRect(mark.row, mark.col);
      if (rect) {
        drawMarkBox(ctx, rect.x, rect.y, rect.w, rect.h, mark.color, mark.text, true);
      }
    });

    // 4. 拖曳畫框的方框
    state.boxes.forEach((box) => {
      drawMarkBox(ctx, box.x, box.y, box.w, box.h, box.color, box.text, false);
    });

    // 5. 正在拖曳畫框的預覽
    if (includeHover && state.mode === 'box' && state.isPointerDown && state.dragStart && state.dragCurrent) {
      const x = Math.min(state.dragStart.x, state.dragCurrent.x);
      const y = Math.min(state.dragStart.y, state.dragCurrent.y);
      const w = Math.abs(state.dragCurrent.x - state.dragStart.x);
      const h = Math.abs(state.dragCurrent.y - state.dragStart.y);
      if (w > 2 && h > 2) {
        drawMarkBox(ctx, x, y, w, h, state.color, state.label, false);
      }
    }

    // 6. 自由手繪筆跡
    state.strokes.forEach((s) => drawStroke(ctx, s));
    if (state.activeStroke) {
      drawStroke(ctx, state.activeStroke);
    }

    // 7. 調整格線模式：繪製藍色虛線網格與四邊拖曳控制點
    if (includeHover && state.isAdjustingGrid) {
      drawGridAdjustOverlay(ctx);
    }

    ctx.restore();
  }

  function drawGridAdjustOverlay(c) {
    const { xLines, yLines } = state.grid;
    const left = xLines[0];
    const right = xLines[xLines.length - 1];
    const top = yLines[0];
    const bottom = yLines[yLines.length - 1];

    c.save();
    // 內部格線
    c.strokeStyle = 'rgba(29, 99, 220, 0.72)';
    c.lineWidth = 1.6;
    c.setLineDash([5, 4]);
    for (let i = 1; i < xLines.length - 1; i++) {
      c.beginPath();
      c.moveTo(xLines[i], top);
      c.lineTo(xLines[i], bottom);
      c.stroke();
    }
    for (let i = 1; i < yLines.length - 1; i++) {
      c.beginPath();
      c.moveTo(left, yLines[i]);
      c.lineTo(right, yLines[i]);
      c.stroke();
    }

    // 外框實線
    c.setLineDash([]);
    c.lineWidth = 3;
    c.strokeStyle = '#1d63dc';
    c.strokeRect(left, top, right - left, bottom - top);

    // 四邊拖曳把手
    const handleRadius = Math.max(7, Math.min(state.imgWidth, state.imgHeight) * 0.014);
    const handles = [
      { x: (left + right) / 2, y: top },
      { x: (left + right) / 2, y: bottom },
      { x: left, y: (top + bottom) / 2 },
      { x: right, y: (top + bottom) / 2 },
    ];
    handles.forEach((hPt) => {
      c.beginPath();
      c.arc(hPt.x, hPt.y, handleRadius, 0, Math.PI * 2);
      c.fillStyle = '#ffffff';
      c.fill();
      c.lineWidth = 3;
      c.strokeStyle = '#1d63dc';
      c.stroke();
    });
    c.restore();
  }

  function getGridHandleAt(pt) {
    const { xLines, yLines } = state.grid;
    const left = xLines[0];
    const right = xLines[xLines.length - 1];
    const top = yLines[0];
    const bottom = yLines[yLines.length - 1];
    const tol = Math.max(18, Math.min(state.imgWidth, state.imgHeight) * 0.035);

    if (Math.abs(pt.y - top) <= tol && pt.x >= left - tol && pt.x <= right + tol) return 'top';
    if (Math.abs(pt.y - bottom) <= tol && pt.x >= left - tol && pt.x <= right + tol) return 'bottom';
    if (Math.abs(pt.x - left) <= tol && pt.y >= top - tol && pt.y <= bottom + tol) return 'left';
    if (Math.abs(pt.x - right) <= tol && pt.y >= top - tol && pt.y <= bottom + tol) return 'right';
    return null;
  }

  function syncGridRowsUI() {
    const rows = state.grid.yLines.length - 1;
    gridRowsBtns.forEach((btn) => {
      btn.classList.toggle('active', Number(btn.dataset.rows) === rows);
    });
  }

  function setAdjustingGrid(enabled) {
    state.isAdjustingGrid = enabled;
    state.activeGridHandle = null;
    adjustGridBtn.classList.toggle('active-toggle', enabled);
    gridAdjustPanel.hidden = !enabled;
    statusBar.textContent = enabled
      ? '格線對齊模式：拖曳月曆上的藍色邊線即可調整格子範圍，完成後按「完成對齊」'
      : MODE_DESCRIPTIONS[state.mode];
    syncGridRowsUI();
    render();
  }

  // ===== 橡皮擦命中判定 =====
  function eraseAt(pt) {
    let changed = false;

    // 1. 檢查手繪筆跡（由上往下）
    const hitRadius = 14;
    for (let i = state.strokes.length - 1; i >= 0; i--) {
      const s = state.strokes[i];
      const hit = s.points.some((p) => Math.hypot(p.x - pt.x, p.y - pt.y) <= hitRadius);
      if (hit) {
        if (!state.erasedInDrag) {
          pushHistory();
          state.erasedInDrag = true;
        }
        state.strokes.splice(i, 1);
        changed = true;
        break;
      }
    }

    // 2. 檢查拖曳方框（由上往下）
    if (!changed) {
      for (let i = state.boxes.length - 1; i >= 0; i--) {
        const b = state.boxes[i];
        if (pt.x >= b.x - 6 && pt.x <= b.x + b.w + 6 && pt.y >= b.y - 6 && pt.y <= b.y + b.h + 6) {
          if (!state.erasedInDrag) {
            pushHistory();
            state.erasedInDrag = true;
          }
          state.boxes.splice(i, 1);
          changed = true;
          break;
        }
      }
    }

    // 3. 檢查日期格標記
    if (!changed) {
      const cell = getCellAt(pt.x, pt.y);
      if (cell && state.cellMarks[cell.key]) {
        if (!state.erasedInDrag) {
          pushHistory();
          state.erasedInDrag = true;
        }
        delete state.cellMarks[cell.key];
        changed = true;
      }
    }

    if (changed) {
      updateUndoUI();
      saveToStorage();
      render();
    }
  }

  // ===== 畫布指標事件 =====
  canvas.addEventListener('pointerdown', (evt) => {
    if (evt.button !== 0 && evt.pointerType === 'mouse') return;
    canvas.setPointerCapture(evt.pointerId);
    const pt = getImageCoords(evt);
    state.isPointerDown = true;

    if (state.isAdjustingGrid) {
      state.activeGridHandle = getGridHandleAt(pt);
      return;
    }

    if (state.mode === 'date') {
      const cell = getCellAt(pt.x, pt.y);
      if (!cell) return;
      pushHistory();
      const existing = state.cellMarks[cell.key];
      const currentText = state.label.trim();
      if (existing && existing.color === state.color && (existing.text || '') === currentText) {
        // 相同顏色與文字再點一次即取消標記
        delete state.cellMarks[cell.key];
      } else {
        state.cellMarks[cell.key] = {
          row: cell.row,
          col: cell.col,
          color: state.color,
          text: currentText,
        };
      }
      updateUndoUI();
      saveToStorage();
      render();
    } else if (state.mode === 'box') {
      state.dragStart = pt;
      state.dragCurrent = pt;
      render();
    } else if (state.mode === 'draw') {
      state.activeStroke = {
        id: Date.now() + Math.random(),
        color: state.color,
        width: Math.max(3.5, state.imgWidth * 0.0055),
        points: [pt],
      };
      render();
    } else if (state.mode === 'erase') {
      state.erasedInDrag = false;
      eraseAt(pt);
    }
  });

  canvas.addEventListener('pointermove', (evt) => {
    const pt = getImageCoords(evt);

    if (state.isAdjustingGrid) {
      if (state.isPointerDown && state.activeGridHandle) {
        const { xLines, yLines } = state.grid;
        let left = xLines[0];
        let right = xLines[xLines.length - 1];
        let top = yLines[0];
        let bottom = yLines[yLines.length - 1];
        const rows = yLines.length - 1;
        const minSpan = 60;

        if (state.activeGridHandle === 'top') {
          top = Math.max(0, Math.min(bottom - minSpan, pt.y));
        } else if (state.activeGridHandle === 'bottom') {
          bottom = Math.min(state.imgHeight, Math.max(top + minSpan, pt.y));
        } else if (state.activeGridHandle === 'left') {
          left = Math.max(0, Math.min(right - minSpan, pt.x));
        } else if (state.activeGridHandle === 'right') {
          right = Math.min(state.imgWidth, Math.max(left + minSpan, pt.x));
        }

        state.grid = buildUniformGrid(left, right, top, bottom, rows, 7);
        render();
      } else {
        const handle = getGridHandleAt(pt);
        canvas.style.cursor =
          handle === 'top' || handle === 'bottom'
            ? 'ns-resize'
            : handle === 'left' || handle === 'right'
              ? 'ew-resize'
              : 'default';
      }
      return;
    }

    canvas.style.cursor = '';

    if (state.mode === 'date') {
      const cell = getCellAt(pt.x, pt.y);
      const prevKey = state.hoverCell ? state.hoverCell.key : null;
      const nextKey = cell ? cell.key : null;
      if (prevKey !== nextKey) {
        state.hoverCell = cell;
        render();
      }
      return;
    }

    if (!state.isPointerDown) return;

    if (state.mode === 'box') {
      state.dragCurrent = pt;
      render();
    } else if (state.mode === 'draw' && state.activeStroke) {
      const pts = state.activeStroke.points;
      const last = pts[pts.length - 1];
      if (Math.hypot(pt.x - last.x, pt.y - last.y) >= 1.5) {
        pts.push(pt);
        render();
      }
    } else if (state.mode === 'erase') {
      eraseAt(pt);
    }
  });

  function finishPointer() {
    if (!state.isPointerDown) return;
    state.isPointerDown = false;

    if (state.isAdjustingGrid) {
      state.activeGridHandle = null;
      return;
    }

    if (state.mode === 'box' && state.dragStart && state.dragCurrent) {
      const x = Math.min(state.dragStart.x, state.dragCurrent.x);
      const y = Math.min(state.dragStart.y, state.dragCurrent.y);
      const w = Math.abs(state.dragCurrent.x - state.dragStart.x);
      const h = Math.abs(state.dragCurrent.y - state.dragStart.y);
      if (w >= 12 && h >= 12) {
        pushHistory();
        state.boxes.push({
          id: Date.now() + Math.random(),
          x,
          y,
          w,
          h,
          color: state.color,
          text: state.label.trim(),
        });
        updateUndoUI();
        saveToStorage();
      }
      state.dragStart = null;
      state.dragCurrent = null;
      render();
    } else if (state.mode === 'draw' && state.activeStroke) {
      pushHistory();
      state.strokes.push(state.activeStroke);
      state.activeStroke = null;
      updateUndoUI();
      saveToStorage();
      render();
    } else if (state.mode === 'erase') {
      state.erasedInDrag = false;
    }
  }

  canvas.addEventListener('pointerup', finishPointer);
  canvas.addEventListener('pointercancel', finishPointer);
  canvas.addEventListener('pointerleave', () => {
    if (state.hoverCell) {
      state.hoverCell = null;
      render();
    }
  });

  // ===== 工具列事件綁定 =====
  modeBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      state.mode = btn.dataset.mode;
      modeBtns.forEach((b) => b.classList.toggle('active', b === btn));
      statusBar.textContent = MODE_DESCRIPTIONS[state.mode];
      canvas.className = `mode-${state.mode}`;
      state.hoverCell = null;
      render();
    });
  });

  colorDots.forEach((dot) => {
    dot.addEventListener('click', () => {
      state.color = dot.dataset.color;
      colorDots.forEach((d) => {
        const active = d === dot;
        d.classList.toggle('active', active);
        d.setAttribute('aria-checked', String(active));
      });
      render();
    });
  });

  function syncChipHighlight() {
    const val = state.label.trim();
    chipBtns.forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tag === val);
    });
  }

  labelInput.addEventListener('input', () => {
    state.label = labelInput.value;
    syncChipHighlight();
  });

  chipBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      state.label = btn.dataset.tag;
      labelInput.value = state.label;
      syncChipHighlight();
    });
  });

  // 復原
  function performUndo() {
    if (state.history.length === 0) return;
    const prev = state.history.pop();
    state.cellMarks = prev.cellMarks;
    state.boxes = prev.boxes;
    state.strokes = prev.strokes;
    updateUndoUI();
    saveToStorage();
    render();
    showToast('已復原上一步');
  }

  undoBtn.addEventListener('click', performUndo);

  document.addEventListener('keydown', (evt) => {
    if ((evt.ctrlKey || evt.metaKey) && evt.key.toLowerCase() === 'z') {
      if (document.activeElement === labelInput || document.activeElement === customTitleInput) return;
      evt.preventDefault();
      performUndo();
    }
  });

  // 全部清除（可透過復原救回）
  clearBtn.addEventListener('click', () => {
    const hasAny =
      Object.keys(state.cellMarks).length > 0 ||
      state.boxes.length > 0 ||
      state.strokes.length > 0;
    if (!hasAny) {
      showToast('目前沒有任何標記');
      return;
    }
    pushHistory();
    state.cellMarks = {};
    state.boxes = [];
    state.strokes = [];
    updateUndoUI();
    saveToStorage();
    render();
    showToast('已清除全部標記（按「復原」可救回）');
  });

  // 調格子
  adjustGridBtn.addEventListener('click', () => {
    setAdjustingGrid(!state.isAdjustingGrid);
  });

  doneGridBtn.addEventListener('click', () => {
    setAdjustingGrid(false);
    showToast('已套用格線對齊');
  });

  gridRowsBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const rows = Number(btn.dataset.rows);
      const { xLines, yLines } = state.grid;
      state.grid = buildUniformGrid(
        xLines[0],
        xLines[xLines.length - 1],
        yLines[0],
        yLines[yLines.length - 1],
        rows,
        7
      );
      syncGridRowsUI();
      render();
    });
  });

  autoGridBtn.addEventListener('click', () => {
    if (!state.bgImage) return;
    if (!state.isCustomBg && state.imgWidth === 757 && state.imgHeight === 524) {
      state.grid = cloneObj(DEFAULT_GRID);
    } else {
      state.grid = detectCalendarGrid(state.bgImage);
    }
    syncGridRowsUI();
    render();
    showToast('已重新自動偵測格線');
  });

  // 換底圖
  changeBgBtn.addEventListener('click', () => {
    bgFileInput.value = '';
    bgFileInput.click();
  });

  bgFileInput.addEventListener('change', (evt) => {
    const file = evt.target.files && evt.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (e) => {
      // 換底圖時清空舊標記（可按復原救回），避免舊月份的框疊到新圖片上
      const hasOldMarks =
        Object.keys(state.cellMarks).length > 0 ||
        state.boxes.length > 0 ||
        state.strokes.length > 0;
      if (hasOldMarks) {
        pushHistory();
        state.cellMarks = {};
        state.boxes = [];
        state.strokes = [];
        updateUndoUI();
        saveToStorage();
      }
      loadBackgroundImage(e.target.result, false);
      showToast('已更換底圖並自動對齊格子（若需微調可點「調格子」）');
    };
    reader.readAsDataURL(file);
  });

  // 下載／存相簿
  function triggerDownload(dataUrl) {
    const link = document.createElement('a');
    link.download = `班表_${state.monthValue}.png`;
    link.href = dataUrl;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  }

  downloadBtn.addEventListener('click', async () => {
    // 匯出前先繪製不含 hover 預覽的乾淨版本
    render(false);
    try {
      const dataUrl = canvas.toDataURL('image/png');
      lastExportDataUrl = dataUrl;

      // 行動裝置優先嘗試系統分享（方便直接存相簿）
      const isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
      if (isMobile && navigator.share && navigator.canShare) {
        try {
          const res = await fetch(dataUrl);
          const blob = await res.blob();
          const file = new File([blob], `班表_${state.monthValue}.png`, { type: 'image/png' });
          if (navigator.canShare({ files: [file] })) {
            await navigator.share({ files: [file], title: state.title });
            showToast('已開啟系統分享／存相簿');
            render(true);
            return;
          }
        } catch (_) {
          // 使用者取消分享或裝置不支援，改走預覽與下載
        }
      }

      triggerDownload(dataUrl);
      exportPreviewImg.src = dataUrl;
      exportModal.hidden = false;
      showToast('已下載班表圖片');
    } catch (err) {
      showToast('匯出圖片失敗，請確認底圖格式');
    } finally {
      render(true);
    }
  });

  closeExportBtn.addEventListener('click', () => {
    exportModal.hidden = true;
  });

  retryDownloadBtn.addEventListener('click', () => {
    if (lastExportDataUrl) {
      triggerDownload(lastExportDataUrl);
      showToast('已重新下載班表圖片');
    }
  });

  exportModal.addEventListener('click', (evt) => {
    if (evt.target === exportModal) exportModal.hidden = true;
  });

  // 切換／編輯月份與標題
  function openMonthModal() {
    monthPickerInput.value = state.monthValue;
    customTitleInput.value = state.title;
    monthModal.hidden = false;
  }

  monthBadgeBtn.addEventListener('click', openMonthModal);
  appTitleEl.addEventListener('click', openMonthModal);

  monthPickerInput.addEventListener('change', () => {
    if (!monthPickerInput.value) return;
    const [y, m] = monthPickerInput.value.split('-');
    customTitleInput.value = `${y}年${parseInt(m, 10)}月 班表標記工具`;
  });

  cancelMonthBtn.addEventListener('click', () => {
    monthModal.hidden = true;
  });

  saveMonthBtn.addEventListener('click', () => {
    if (monthPickerInput.value) {
      state.monthValue = monthPickerInput.value;
    }
    if (customTitleInput.value.trim()) {
      state.title = customTitleInput.value.trim();
    }
    applyHeaderText();
    saveToStorage();
    monthModal.hidden = true;
    showToast('已更新月份與標題');
  });

  monthModal.addEventListener('click', (evt) => {
    if (evt.target === monthModal) monthModal.hidden = true;
  });

  // ===== 初始化 =====
  loadFromStorage();
  updateUndoUI();
  syncChipHighlight();

  if (window.DEFAULT_CALENDAR_DATA_URL) {
    loadBackgroundImage(window.DEFAULT_CALENDAR_DATA_URL, true);
  } else {
    loadBackgroundImage('calendar-2027-02.png', true);
  }
})();
