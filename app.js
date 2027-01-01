(() => {
  'use strict';

  const STORAGE_KEY = 'shift_schedule_marker_v1';
  const INSTALL_BANNER_DISMISSED_KEY = 'shift_schedule_marker_ios_banner_dismissed';
  const IDB_NAME = 'shift_schedule_marker_db';
  const IDB_STORE = 'kv';
  const IDB_BG_KEY = 'custom_bg_data_url';

  const DEFAULT_TAGS = ['休', '13小時', '10小時', '早班', '晚班'];

  // 預設 2027 年 2 月月曆底圖精準格線座標（對應 757x524 原圖）
  const DEFAULT_GRID = {
    xLines: [1.5, 110, 218, 326, 434, 542, 650, 756.5],
    yLines: [86, 174, 262, 350, 438, 523.5],
  };

  const MODE_DESCRIPTIONS = {
    date: '點日期標記・再點取消・雙指縮放',
    box: '拖曳畫框・雙指縮放',
    draw: '自由寫字・雙指縮放',
    erase: '點擊或滑過即可擦除',
  };

  const state = {
    mode: 'date',
    color: '#e11d1d',
    label: '',
    monthValue: '2027-02',
    title: '2027年2月 班表標記工具',
    tags: [...DEFAULT_TAGS],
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
    pendingDateTap: null,
    isSinglePanning: false,
    singlePanStart: null,
    // 雙指縮放與平移狀態
    zoom: 1,
    panX: 0,
    panY: 0,
    isPinching: false,
    pinchStartDist: 0,
    pinchStartZoom: 1,
    pinchStartPanX: 0,
    pinchStartPanY: 0,
    pinchStartMid: { x: 0, y: 0 },
    // 調整格線狀態
    isAdjustingGrid: false,
    activeGridHandle: null, // 'top' | 'bottom' | 'left' | 'right'
  };

  const activePointers = new Map();

  // DOM 元素
  const canvasViewport = document.getElementById('canvasViewport');
  const canvasWrapper = document.getElementById('canvasWrapper');
  const canvas = document.getElementById('scheduleCanvas');
  const ctx = canvas.getContext('2d');

  const modeBtns = document.querySelectorAll('.mode-btn[data-mode]');
  const colorDots = document.querySelectorAll('.color-dot');
  const labelInput = document.getElementById('labelInput');
  const clearLabelInputBtn = document.getElementById('clearLabelInputBtn');
  const quickTagsContainer = document.getElementById('quickTagsContainer');
  const openTagManagerChip = document.getElementById('openTagManagerChip');

  const undoBtn = document.getElementById('undoBtn');
  const mobileUndoBtn = document.getElementById('mobileUndoBtn');
  const clearBtn = document.getElementById('clearBtn');
  const adjustGridBtn = document.getElementById('adjustGridBtn');
  const gridAdjustPanel = document.getElementById('gridAdjustPanel');
  const normalToolsPanel = document.getElementById('normalToolsPanel');
  const gridRowsBtns = document.querySelectorAll('.grid-rows-btn');
  const autoGridBtn = document.getElementById('autoGridBtn');
  const doneGridBtn = document.getElementById('doneGridBtn');
  const changeBgBtn = document.getElementById('changeBgBtn');
  const mobileChangeBgBtn = document.getElementById('mobileChangeBgBtn');
  const resetBgDesktopBtn = document.getElementById('resetBgDesktopBtn');
  const bgFileInput = document.getElementById('bgFileInput');
  const downloadBtn = document.getElementById('downloadBtn');
  const mobileDownloadBtn = document.getElementById('mobileDownloadBtn');

  const statusBar = document.getElementById('statusBar');
  const markCountBadge = document.getElementById('markCountBadge');
  const zoomResetBtn = document.getElementById('zoomResetBtn');
  const zoomLevelText = document.getElementById('zoomLevelText');

  const appTitleEl = document.getElementById('appTitle');
  const headerMonthText = document.getElementById('headerMonthText');
  const canvasMonthBadge = document.getElementById('canvasMonthBadge');
  const monthBadgeBtn = document.getElementById('monthBadgeBtn');

  // 更多選單 Bottom Sheet
  const moreMenuBtn = document.getElementById('moreMenuBtn');
  const moreSheet = document.getElementById('moreSheet');
  const closeMoreSheetBtn = document.getElementById('closeMoreSheetBtn');
  const sheetAdjustGridBtn = document.getElementById('sheetAdjustGridBtn');
  const sheetManageTagsBtn = document.getElementById('sheetManageTagsBtn');
  const sheetMonthBtn = document.getElementById('sheetMonthBtn');
  const sheetResetBgBtn = document.getElementById('sheetResetBgBtn');
  const sheetInstallGuideBtn = document.getElementById('sheetInstallGuideBtn');
  const sheetClearBtn = document.getElementById('sheetClearBtn');

  // 月份彈窗
  const monthModal = document.getElementById('monthModal');
  const monthPickerInput = document.getElementById('monthPickerInput');
  const customTitleInput = document.getElementById('customTitleInput');
  const cancelMonthBtn = document.getElementById('cancelMonthBtn');
  const saveMonthBtn = document.getElementById('saveMonthBtn');

  // 快捷標籤管理彈窗
  const tagModal = document.getElementById('tagModal');
  const addTagForm = document.getElementById('addTagForm');
  const newTagInput = document.getElementById('newTagInput');
  const tagManagerList = document.getElementById('tagManagerList');
  const resetTagsBtn = document.getElementById('resetTagsBtn');
  const closeTagModalBtn = document.getElementById('closeTagModalBtn');

  // iOS 安裝引導
  const iosInstallBanner = document.getElementById('iosInstallBanner');
  const openInstallGuideBtn = document.getElementById('openInstallGuideBtn');
  const dismissInstallBannerBtn = document.getElementById('dismissInstallBannerBtn');
  const installGuideModal = document.getElementById('installGuideModal');
  const closeInstallGuideBtn = document.getElementById('closeInstallGuideBtn');

  // 匯出預覽彈窗
  const exportModal = document.getElementById('exportModal');
  const exportPreviewImg = document.getElementById('exportPreviewImg');
  const closeExportBtn = document.getElementById('closeExportBtn');
  const retryShareBtn = document.getElementById('retryShareBtn');
  const retryDownloadBtn = document.getElementById('retryDownloadBtn');

  const toastEl = document.getElementById('toast');

  let toastTimer = null;
  let lastExportDataUrl = '';
  let lastExportBlob = null;

  function cloneObj(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function showToast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastEl.classList.remove('show');
    }, 2300);
  }

  // ===== IndexedDB 儲存（持久化自訂底圖，避免重開 App 底圖消失） =====
  function openIdb() {
    return new Promise((resolve, reject) => {
      if (!('indexedDB' in window)) {
        reject(new Error('IndexedDB unavailable'));
        return;
      }
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function idbSet(key, val) {
    try {
      const db = await openIdb();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).put(val, key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch (_) {
      // 忽略私密瀏覽模式下的 IndexedDB 限制
    }
  }

  async function idbGet(key) {
    try {
      const db = await openIdb();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(IDB_STORE, 'readonly');
        const req = tx.objectStore(IDB_STORE).get(key);
        req.onsuccess = () => resolve(req.result ?? null);
        req.onerror = () => reject(req.error);
      });
    } catch (_) {
      return null;
    }
  }

  async function idbDelete(key) {
    try {
      const db = await openIdb();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).delete(key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch (_) {
      // 忽略錯誤
    }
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
    const empty = state.history.length === 0;
    undoBtn.disabled = empty;
    mobileUndoBtn.disabled = empty;
    const total = Object.keys(state.cellMarks).length + state.boxes.length + state.strokes.length;
    markCountBadge.textContent = `已標記 ${total} 項`;
  }

  function updateBgResetButtons() {
    resetBgDesktopBtn.hidden = !state.isCustomBg;
    sheetResetBgBtn.hidden = !state.isCustomBg;
  }

  function saveToStorage() {
    try {
      const payload = {
        monthValue: state.monthValue,
        title: state.title,
        tags: state.tags,
        isCustomBg: state.isCustomBg,
        grid: state.grid,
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
    let savedGrid = null;
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return { savedGrid: null, hadCustomBg: false };
      const saved = JSON.parse(raw);
      if (saved.monthValue) state.monthValue = saved.monthValue;
      if (saved.title) state.title = saved.title;
      if (Array.isArray(saved.tags) && saved.tags.length > 0) {
        state.tags = saved.tags.filter((t) => typeof t === 'string' && t.trim()).slice(0, 20);
      }
      if (saved.cellMarks && typeof saved.cellMarks === 'object') state.cellMarks = saved.cellMarks;
      if (Array.isArray(saved.boxes)) state.boxes = saved.boxes;
      if (Array.isArray(saved.strokes)) state.strokes = saved.strokes;
      if (
        saved.grid &&
        Array.isArray(saved.grid.xLines) &&
        Array.isArray(saved.grid.yLines) &&
        saved.grid.xLines.length >= 2 &&
        saved.grid.yLines.length >= 2
      ) {
        savedGrid = saved.grid;
      }
      applyHeaderText();
      return { savedGrid, hadCustomBg: Boolean(saved.isCustomBg) };
    } catch (_) {
      return { savedGrid: null, hadCustomBg: false };
    }
  }

  function applyHeaderText() {
    const slashMonth = state.monthValue.replace('-', '/');
    appTitleEl.textContent = state.title;
    document.title = state.title;
    headerMonthText.textContent = slashMonth;
    canvasMonthBadge.textContent = slashMonth;
  }

  // ===== 快捷標籤渲染與管理 =====
  function renderQuickTags() {
    quickTagsContainer.innerHTML = '';

    const makeChip = (label, tagValue, extraClass = '') => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `chip-btn ${extraClass}`.trim();
      btn.dataset.tag = tagValue;
      btn.textContent = label;
      btn.addEventListener('click', () => {
        state.label = tagValue;
        labelInput.value = tagValue;
        syncChipHighlight();
      });
      return btn;
    };

    quickTagsContainer.appendChild(makeChip('不寫字', ''));
    state.tags.forEach((tag) => {
      quickTagsContainer.appendChild(makeChip(tag, tag));
    });

    syncChipHighlight();
  }

  function syncChipHighlight() {
    const val = state.label.trim();
    clearLabelInputBtn.hidden = labelInput.value.length === 0;
    const chips = quickTagsContainer.querySelectorAll('.chip-btn[data-tag]');
    chips.forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tag === val);
    });
  }

  function renderTagManagerList() {
    tagManagerList.innerHTML = '';
    if (state.tags.length === 0) {
      const emptyHint = document.createElement('span');
      emptyHint.className = 'modal-desc';
      emptyHint.textContent = '目前沒有自訂標籤，可在上方輸入新增。';
      tagManagerList.appendChild(emptyHint);
      return;
    }

    state.tags.forEach((tag, idx) => {
      const pill = document.createElement('span');
      pill.className = 'tag-pill-manage';
      pill.appendChild(document.createTextNode(tag));

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'tag-delete-btn';
      delBtn.setAttribute('aria-label', `刪除 ${tag}`);
      delBtn.textContent = '✕';
      delBtn.addEventListener('click', () => {
        state.tags.splice(idx, 1);
        if (state.label === tag) {
          state.label = '';
          labelInput.value = '';
        }
        saveToStorage();
        renderQuickTags();
        renderTagManagerList();
      });

      pill.appendChild(delBtn);
      tagManagerList.appendChild(pill);
    });
  }

  function openTagModal() {
    closeMoreSheet();
    newTagInput.value = '';
    renderTagManagerList();
    tagModal.hidden = false;
  }

  // ===== 雙指縮放與平移控制 =====
  function clampPan() {
    const rect = canvasViewport.getBoundingClientRect();
    const maxPanX = Math.max(0, ((rect.width * state.zoom) - rect.width) / 2 + 40);
    const maxPanY = Math.max(0, ((rect.height * state.zoom) - rect.height) / 2 + 40);
    if (state.zoom <= 1.01) {
      state.panX = 0;
      state.panY = 0;
    } else {
      state.panX = Math.max(-maxPanX, Math.min(maxPanX, state.panX));
      state.panY = Math.max(-maxPanY, Math.min(maxPanY, state.panY));
    }
  }

  function applyTransform() {
    clampPan();
    canvasWrapper.style.transform = `translate3d(${state.panX}px, ${state.panY}px, 0) scale(${state.zoom})`;
    const isZoomed = state.zoom > 1.02 || Math.hypot(state.panX, state.panY) > 3;
    zoomResetBtn.hidden = !isZoomed;
    zoomLevelText.textContent = `${Math.round(state.zoom * 100)}% ↺`;
  }

  function resetZoom() {
    state.zoom = 1;
    state.panX = 0;
    state.panY = 0;
    applyTransform();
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

    // 1. 深色格線偵測（如公曆月曆）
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
      const xLines = [...darkVLines];
      if (xLines[0] > w * 0.08) xLines.unshift(1);
      if (xLines[xLines.length - 1] < w * 0.92) xLines.push(w - 1);
      const yLines = [...bodyDarkH];
      if (yLines[yLines.length - 1] < h * 0.94) yLines.push(h - 1);
      if (xLines.length === 8 && (yLines.length === 6 || yLines.length === 7)) {
        return { xLines, yLines };
      }
    }

    // 2. 淺灰水平分隔線偵測（如 TimeTree、iOS 日曆、Google 日曆截圖）
    const lightHCands = [];
    for (let y = Math.floor(h * 0.07); y < Math.floor(h * 0.96); y++) {
      if (rowMean[y] < 252 && rowMean[y] > 180 && rowStd[y] < 14) {
        const above = rowMean[Math.max(0, y - 3)];
        const below = rowMean[Math.min(h - 1, y + 3)];
        if (above - rowMean[y] > 1.5 || below - rowMean[y] > 1.5) {
          lightHCands.push(y);
        }
      }
    }
    const lightHLines = groupLines(lightHCands, 3);

    let bestGrid = null;
    let bestScore = -1;
    for (const rows of [5, 6]) {
      for (const topY of lightHLines) {
        if (topY < h * 0.06 || topY > h * 0.25) continue;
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

    // 3. 備援：依圖片比例推估
    const isPortrait = h > w * 1.15;
    const defaultTop = isPortrait ? h * 0.1 : h * 0.164;
    return buildUniformGrid(1, w - 1, defaultTop, h - 1, 5, 7);
  }

  // ===== 壓縮超大照片避免 iPhone Safari 記憶體上限 =====
  function normalizeUploadedImage(dataUrl) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const w = img.naturalWidth || img.width;
        const h = img.naturalHeight || img.height;
        const maxEdge = 2048;
        if (Math.max(w, h) <= maxEdge) {
          resolve(dataUrl);
          return;
        }
        const ratio = maxEdge / Math.max(w, h);
        const tw = Math.round(w * ratio);
        const th = Math.round(h * ratio);
        const off = document.createElement('canvas');
        off.width = tw;
        off.height = th;
        const octx = off.getContext('2d');
        octx.drawImage(img, 0, 0, tw, th);
        resolve(off.toDataURL('image/png'));
      };
      img.onerror = () => reject(new Error('Invalid image'));
      img.src = dataUrl;
    });
  }

  // ===== 載入底圖 =====
  function loadBackgroundImage(src, { isDefault = false, restoredGrid = null } = {}) {
    const img = new Image();
    img.onload = () => {
      state.bgImage = img;
      state.imgWidth = img.naturalWidth || img.width;
      state.imgHeight = img.naturalHeight || img.height;
      state.isCustomBg = !isDefault;
      canvasMonthBadge.hidden = state.isCustomBg;
      updateBgResetButtons();

      if (restoredGrid) {
        state.grid = cloneObj(restoredGrid);
      } else if (isDefault && state.imgWidth === 757 && state.imgHeight === 524) {
        state.grid = cloneObj(DEFAULT_GRID);
      } else {
        state.grid = detectCalendarGrid(img);
      }

      resetZoom();
      syncGridRowsUI();
      setupCanvasResolution();
      fitCanvasToViewport();
      saveToStorage();
      render();
    };
    img.onerror = () => {
      showToast('無法載入月曆底圖，請重新選擇圖片');
    };
    img.src = src;
  }

  function loadDefaultCalendar(restoredGrid = null) {
    if (window.DEFAULT_CALENDAR_DATA_URL) {
      loadBackgroundImage(window.DEFAULT_CALENDAR_DATA_URL, { isDefault: true, restoredGrid });
    } else {
      loadBackgroundImage('calendar-2027-02.png', { isDefault: true, restoredGrid });
    }
  }

  function setupCanvasResolution() {
    // 兼顧 Retina 清晰度與 iOS Safari Canvas 像素上限（防止高解析度照片變空白）
    const maxPixels = 4500000;
    const maxDim = 2600;
    let scale = 2;
    if (state.imgWidth * scale > maxDim || state.imgHeight * scale > maxDim) {
      scale = Math.min(scale, maxDim / Math.max(state.imgWidth, state.imgHeight));
    }
    if (state.imgWidth * state.imgHeight * scale * scale > maxPixels) {
      scale = Math.min(scale, Math.sqrt(maxPixels / (state.imgWidth * state.imgHeight)));
    }
    scale = Math.max(1, scale);
    canvas.width = Math.round(state.imgWidth * scale);
    canvas.height = Math.round(state.imgHeight * scale);
  }

  function fitCanvasToViewport() {
    if (!state.imgWidth || !state.imgHeight) return;
    const isMobile = window.matchMedia('(max-width: 768px)').matches;
    const padX = isMobile ? 12 : 24;
    const padY = isMobile ? 12 : 24;
    const availW = Math.max(120, canvasViewport.clientWidth - padX);
    const availH = isMobile
      ? Math.max(120, canvasViewport.clientHeight - padY)
      : Math.max(240, Math.round(window.innerHeight * 0.74));

    const maxScale = isMobile ? Infinity : 1.3;
    const ratio = Math.min(availW / state.imgWidth, availH / state.imgHeight, maxScale);
    const displayW = Math.max(1, Math.floor(state.imgWidth * ratio));
    const displayH = Math.max(1, Math.floor(state.imgHeight * ratio));

    canvas.style.width = `${displayW}px`;
    canvas.style.height = `${displayH}px`;
  }

  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(() => {
      fitCanvasToViewport();
      applyTransform();
    });
    ro.observe(canvasViewport);
  }
  window.addEventListener('resize', () => {
    fitCanvasToViewport();
    applyTransform();
  });

  // ===== 座標轉換與格子查詢 =====
  function getImageCoords(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    const x = ((clientX - rect.left) / rect.width) * state.imgWidth;
    const y = ((clientY - rect.top) / rect.height) * state.imgHeight;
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
    const minSide = Math.min(state.imgWidth, state.imgHeight);
    const pad = isCell ? Math.max(3, minSide * 0.005) : 0;
    const bx = x + pad;
    const by = y + pad;
    const bw = Math.max(4, w - pad * 2);
    const bh = Math.max(4, h - pad * 2);
    const lineWidth = Math.max(3.6, minSide * 0.009);

    c.save();
    // 僅繪製清晰彩色邊框（內部完全透明，不蓋住原圖日期）
    drawRoundedRectPath(c, bx, by, bw, bh, Math.max(5, minSide * 0.008));
    c.lineWidth = lineWidth;
    c.strokeStyle = color;
    c.lineJoin = 'round';
    c.stroke();

    // 若有文字，於格子底部繪製高對比膠囊標籤
    const cleanText = (text || '').trim();
    if (cleanText) {
      const maxFont = Math.max(18, minSide * 0.032);
      const fontSize = Math.max(
        11,
        Math.min(maxFont, bh * 0.24, (bw * 0.84) / Math.max(1.7, cleanText.length * 0.72))
      );
      c.font = `800 ${fontSize}px -apple-system, "PingFang TC", "Noto Sans TC", "Microsoft JhengHei", sans-serif`;
      const metrics = c.measureText(cleanText);
      const pillPadX = Math.max(6, fontSize * 0.42);
      const pillH = fontSize + Math.max(6, fontSize * 0.36);
      const pillW = Math.min(bw - 8, metrics.width + pillPadX * 2);
      const px = bx + (bw - pillW) / 2;
      const py = by + bh - pillH - Math.max(4, lineWidth * 0.7);

      drawRoundedRectPath(c, px, py, pillW, pillH, Math.max(6, pillH * 0.28));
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
    const scaleX = canvas.width / state.imgWidth;
    const scaleY = canvas.height / state.imgHeight;
    ctx.save();
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.scale(scaleX, scaleY);

    // 1. 底圖
    if (state.bgImage) {
      ctx.drawImage(state.bgImage, 0, 0, state.imgWidth, state.imgHeight);
    }

    // 2. 點日期模式：滑鼠移入預覽框
    if (includeHover && state.mode === 'date' && state.hoverCell && !state.isAdjustingGrid) {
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

    // 7. 調整格線模式：繪製藍色虛線網格與放大版四邊拖曳控制點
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
    const minSide = Math.min(state.imgWidth, state.imgHeight);

    c.save();
    // 內部格線
    c.strokeStyle = 'rgba(29, 99, 220, 0.78)';
    c.lineWidth = Math.max(1.6, minSide * 0.0025);
    c.setLineDash([6, 4]);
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
    c.lineWidth = Math.max(3, minSide * 0.005);
    c.strokeStyle = '#1d63dc';
    c.strokeRect(left, top, right - left, bottom - top);

    // 四邊加大拖曳把手（向內安全夾緊，避免貼近畫布邊界時被裁切）
    const handleRadius = Math.max(10, minSide * 0.021);
    const pad = handleRadius + 3;
    const clampX = (v) => Math.max(pad, Math.min(state.imgWidth - pad, v));
    const clampY = (v) => Math.max(pad, Math.min(state.imgHeight - pad, v));
    const handles = [
      { key: 'top', x: clampX((left + right) / 2), y: clampY(top) },
      { key: 'bottom', x: clampX((left + right) / 2), y: clampY(bottom) },
      { key: 'left', x: clampX(left), y: clampY((top + bottom) / 2) },
      { key: 'right', x: clampX(right), y: clampY((top + bottom) / 2) },
    ];
    handles.forEach((hPt) => {
      const active = state.activeGridHandle === hPt.key;
      c.beginPath();
      c.arc(hPt.x, hPt.y, active ? handleRadius * 1.18 : handleRadius, 0, Math.PI * 2);
      c.fillStyle = active ? '#1d63dc' : '#ffffff';
      c.fill();
      c.lineWidth = Math.max(3, minSide * 0.005);
      c.strokeStyle = active ? '#ffffff' : '#1d63dc';
      c.stroke();
    });
    c.restore();
  }

  function getGridHandleAt(pt, pointerType) {
    const { xLines, yLines } = state.grid;
    const left = xLines[0];
    const right = xLines[xLines.length - 1];
    const top = yLines[0];
    const bottom = yLines[yLines.length - 1];
    const minSide = Math.min(state.imgWidth, state.imgHeight);
    const factor = pointerType === 'touch' ? 0.065 : 0.038;
    const tol = Math.max(24, minSide * factor) / Math.max(1, state.zoom);

    const dists = [
      { key: 'top', d: Math.abs(pt.y - top), inBounds: pt.x >= left - tol && pt.x <= right + tol },
      { key: 'bottom', d: Math.abs(pt.y - bottom), inBounds: pt.x >= left - tol && pt.x <= right + tol },
      { key: 'left', d: Math.abs(pt.x - left), inBounds: pt.y >= top - tol && pt.y <= bottom + tol },
      { key: 'right', d: Math.abs(pt.x - right), inBounds: pt.y >= top - tol && pt.y <= bottom + tol },
    ].filter((item) => item.inBounds && item.d <= tol);

    if (dists.length === 0) return null;
    dists.sort((a, b) => a.d - b.d);
    return dists[0].key;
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
    normalToolsPanel.hidden = enabled;
    statusBar.textContent = enabled
      ? '拖曳四邊藍色圓點即可對齊格子'
      : MODE_DESCRIPTIONS[state.mode];
    syncGridRowsUI();
    render();
  }

  // ===== 點擊標記日期格 =====
  function toggleDateCellAt(pt) {
    const cell = getCellAt(pt.x, pt.y);
    if (!cell) return;
    pushHistory();
    const existing = state.cellMarks[cell.key];
    const currentText = state.label.trim();
    if (existing && existing.color === state.color && (existing.text || '') === currentText) {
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
  }

  // ===== 橡皮擦命中判定 =====
  function eraseAt(pt) {
    let changed = false;
    const hitRadius = Math.max(14, Math.min(state.imgWidth, state.imgHeight) * 0.025);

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

    if (!changed) {
      for (let i = state.boxes.length - 1; i >= 0; i--) {
        const b = state.boxes[i];
        if (pt.x >= b.x - 8 && pt.x <= b.x + b.w + 8 && pt.y >= b.y - 8 && pt.y <= b.y + b.h + 8) {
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

  function cancelInProgressTool() {
    state.isPointerDown = false;
    state.dragStart = null;
    state.dragCurrent = null;
    state.activeStroke = null;
    state.pendingDateTap = null;
    state.isSinglePanning = false;
    state.singlePanStart = null;
    state.activeGridHandle = null;
    state.erasedInDrag = false;
    render();
  }

  function startPinch() {
    const pts = Array.from(activePointers.values());
    if (pts.length < 2) return;
    cancelInProgressTool();
    state.isPinching = true;
    state.pinchStartDist = Math.max(10, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
    state.pinchStartZoom = state.zoom;
    state.pinchStartPanX = state.panX;
    state.pinchStartPanY = state.panY;
    state.pinchStartMid = {
      x: (pts[0].x + pts[1].x) / 2,
      y: (pts[0].y + pts[1].y) / 2,
    };
  }

  // ===== 畫布與視窗指標事件（單指操作 + 雙指縮放平移） =====
  canvasViewport.addEventListener('pointerdown', (evt) => {
    if (evt.button !== 0 && evt.pointerType === 'mouse') return;
    canvasViewport.setPointerCapture(evt.pointerId);
    activePointers.set(evt.pointerId, { x: evt.clientX, y: evt.clientY });

    // 第二指按下：立刻切換為雙指縮放與平移，避免誤觸標記
    if (activePointers.size >= 2) {
      startPinch();
      return;
    }

    // 確認按在畫布上（非空白留白區）
    const rect = canvas.getBoundingClientRect();
    const insideCanvas =
      evt.clientX >= rect.left - 16 &&
      evt.clientX <= rect.right + 16 &&
      evt.clientY >= rect.top - 16 &&
      evt.clientY <= rect.bottom + 16;
    if (!insideCanvas) return;

    const pt = getImageCoords(evt.clientX, evt.clientY);
    state.isPointerDown = true;

    if (state.isAdjustingGrid) {
      state.activeGridHandle = getGridHandleAt(pt, evt.pointerType);
      render();
      return;
    }

    if (state.mode === 'date') {
      // 等 pointerup 確認不是滑動或雙指縮放才標記，避免誤觸
      state.pendingDateTap = {
        clientX: evt.clientX,
        clientY: evt.clientY,
        pt,
      };
      state.singlePanStart = {
        clientX: evt.clientX,
        clientY: evt.clientY,
        panX: state.panX,
        panY: state.panY,
      };
      state.isSinglePanning = false;
    } else if (state.mode === 'box') {
      state.dragStart = pt;
      state.dragCurrent = pt;
      render();
    } else if (state.mode === 'draw') {
      state.activeStroke = {
        id: Date.now() + Math.random(),
        color: state.color,
        width: Math.max(3.5, Math.min(state.imgWidth, state.imgHeight) * 0.008),
        points: [pt],
      };
      render();
    } else if (state.mode === 'erase') {
      state.erasedInDrag = false;
      eraseAt(pt);
    }
  });

  canvasViewport.addEventListener('pointermove', (evt) => {
    if (activePointers.has(evt.pointerId)) {
      activePointers.set(evt.pointerId, { x: evt.clientX, y: evt.clientY });
    }

    // 雙指縮放與平移
    if (state.isPinching && activePointers.size >= 2) {
      const pts = Array.from(activePointers.values());
      const dist = Math.max(10, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
      const mid = {
        x: (pts[0].x + pts[1].x) / 2,
        y: (pts[0].y + pts[1].y) / 2,
      };
      const nextZoom = Math.max(1, Math.min(3.2, state.pinchStartZoom * (dist / state.pinchStartDist)));
      state.zoom = nextZoom;
      state.panX = state.pinchStartPanX + (mid.x - state.pinchStartMid.x);
      state.panY = state.pinchStartPanY + (mid.y - state.pinchStartMid.y);
      applyTransform();
      return;
    }

    const pt = getImageCoords(evt.clientX, evt.clientY);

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
      } else if (evt.pointerType === 'mouse') {
        const handle = getGridHandleAt(pt, 'mouse');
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

    // 滑鼠 hover 預覽（觸控不顯示 hover 避免殘影）
    if (state.mode === 'date' && evt.pointerType === 'mouse' && !state.isPointerDown) {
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

    if (state.mode === 'date' && state.pendingDateTap) {
      const moved = Math.hypot(
        evt.clientX - state.pendingDateTap.clientX,
        evt.clientY - state.pendingDateTap.clientY
      );
      if (moved > 10) {
        state.pendingDateTap = null;
        if (state.zoom > 1.02) {
          state.isSinglePanning = true;
        }
      }
    }

    if (state.mode === 'date' && state.isSinglePanning && state.singlePanStart) {
      state.panX = state.singlePanStart.panX + (evt.clientX - state.singlePanStart.clientX);
      state.panY = state.singlePanStart.panY + (evt.clientY - state.singlePanStart.clientY);
      applyTransform();
      return;
    }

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

  function handlePointerEnd(evt) {
    activePointers.delete(evt.pointerId);

    if (state.isPinching) {
      if (activePointers.size < 2) {
        state.isPinching = false;
        if (state.zoom <= 1.04) {
          resetZoom();
        }
      }
      return;
    }

    if (!state.isPointerDown) return;
    state.isPointerDown = false;

    if (state.isAdjustingGrid) {
      if (state.activeGridHandle) {
        saveToStorage();
      }
      state.activeGridHandle = null;
      render();
      return;
    }

    if (state.mode === 'date') {
      if (state.pendingDateTap && !state.isSinglePanning) {
        toggleDateCellAt(state.pendingDateTap.pt);
      }
      state.pendingDateTap = null;
      state.isSinglePanning = false;
      state.singlePanStart = null;
    } else if (state.mode === 'box' && state.dragStart && state.dragCurrent) {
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

  canvasViewport.addEventListener('pointerup', handlePointerEnd);
  canvasViewport.addEventListener('pointercancel', handlePointerEnd);
  canvasViewport.addEventListener('pointerleave', () => {
    if (state.hoverCell) {
      state.hoverCell = null;
      render();
    }
  });

  zoomResetBtn.addEventListener('click', () => {
    resetZoom();
    showToast('已重置縮放');
  });

  // ===== 工具列事件綁定 =====
  modeBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      state.mode = btn.dataset.mode;
      modeBtns.forEach((b) => {
        const active = b === btn;
        b.classList.toggle('active', active);
        b.setAttribute('aria-selected', String(active));
      });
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

  labelInput.addEventListener('input', () => {
    state.label = labelInput.value;
    syncChipHighlight();
  });

  labelInput.addEventListener('keydown', (evt) => {
    if (evt.key === 'Enter') {
      labelInput.blur();
    }
  });

  clearLabelInputBtn.addEventListener('click', () => {
    state.label = '';
    labelInput.value = '';
    syncChipHighlight();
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
  mobileUndoBtn.addEventListener('click', performUndo);

  document.addEventListener('keydown', (evt) => {
    if ((evt.ctrlKey || evt.metaKey) && evt.key.toLowerCase() === 'z') {
      const tag = document.activeElement && document.activeElement.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      evt.preventDefault();
      performUndo();
    }
  });

  // 全部清除（可透過復原救回）
  function performClearAll() {
    closeMoreSheet();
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
    showToast('已清除全部標記（點復原可救回）');
  }

  clearBtn.addEventListener('click', performClearAll);
  sheetClearBtn.addEventListener('click', performClearAll);

  // 調格子
  adjustGridBtn.addEventListener('click', () => {
    setAdjustingGrid(!state.isAdjustingGrid);
  });

  sheetAdjustGridBtn.addEventListener('click', () => {
    closeMoreSheet();
    setAdjustingGrid(true);
  });

  doneGridBtn.addEventListener('click', () => {
    saveToStorage();
    setAdjustingGrid(false);
    showToast('已記住格線對齊設定');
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
      saveToStorage();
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
    saveToStorage();
    render();
    showToast('已重新自動偵測格線');
  });

  // 換底圖與恢復預設底圖
  function openBgPicker() {
    bgFileInput.value = '';
    bgFileInput.click();
  }

  changeBgBtn.addEventListener('click', openBgPicker);
  mobileChangeBgBtn.addEventListener('click', openBgPicker);

  bgFileInput.addEventListener('change', (evt) => {
    const file = evt.target.files && evt.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async (e) => {
      try {
        const normalized = await normalizeUploadedImage(e.target.result);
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
        }
        await idbSet(IDB_BG_KEY, normalized);
        loadBackgroundImage(normalized, { isDefault: false });
        showToast('已更換並自動記住底圖（若需微調可點「調格子」）');
      } catch (_) {
        showToast('讀取圖片失敗，請重試');
      }
    };
    reader.readAsDataURL(file);
  });

  async function restoreDefaultBg() {
    closeMoreSheet();
    await idbDelete(IDB_BG_KEY);
    loadDefaultCalendar(null);
    showToast('已恢復預設 2027/02 月曆底圖');
  }

  resetBgDesktopBtn.addEventListener('click', restoreDefaultBg);
  sheetResetBgBtn.addEventListener('click', restoreDefaultBg);

  // ===== 匯出／存相簿（針對 iPhone Share Sheet 最佳化） =====
  function canvasToBlobPromise() {
    return new Promise((resolve) => {
      canvas.toBlob((blob) => resolve(blob), 'image/png');
    });
  }

  function triggerDownload(dataUrl) {
    const link = document.createElement('a');
    link.download = `班表_${state.monthValue}.png`;
    link.href = dataUrl;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  }

  async function shareExportBlob(blob) {
    if (!blob || !navigator.share || !navigator.canShare) return false;
    const file = new File([blob], `班表_${state.monthValue}.png`, { type: 'image/png' });
    if (!navigator.canShare({ files: [file] })) return false;
    await navigator.share({ files: [file], title: state.title });
    return true;
  }

  async function handleExport() {
    render(false);
    try {
      const blob = await canvasToBlobPromise();
      const dataUrl = canvas.toDataURL('image/png');
      lastExportDataUrl = dataUrl;
      lastExportBlob = blob;

      const isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
        (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

      if (isMobile && blob && navigator.share && navigator.canShare) {
        try {
          const shared = await shareExportBlob(blob);
          if (shared) {
            showToast('已開啟系統分享／儲存影像');
            return;
          }
        } catch (err) {
          if (err && err.name === 'AbortError') {
            // 使用者主動關閉分享選單，不強迫彈出多餘視窗
            return;
          }
        }
      }

      if (!isMobile) {
        triggerDownload(dataUrl);
      }

      const canShareNow = Boolean(
        blob &&
          navigator.share &&
          navigator.canShare &&
          navigator.canShare({
            files: [new File([blob], `班表_${state.monthValue}.png`, { type: 'image/png' })],
          })
      );
      retryShareBtn.hidden = !canShareNow;
      exportPreviewImg.src = dataUrl;
      exportModal.hidden = false;
      showToast(isMobile ? '長按圖片即可儲存到 iPhone 相簿' : '已下載班表圖片');
    } catch (_) {
      showToast('匯出圖片失敗，請確認底圖格式');
    } finally {
      render(true);
    }
  }

  downloadBtn.addEventListener('click', handleExport);
  mobileDownloadBtn.addEventListener('click', handleExport);

  closeExportBtn.addEventListener('click', () => {
    exportModal.hidden = true;
  });

  retryShareBtn.addEventListener('click', async () => {
    try {
      await shareExportBlob(lastExportBlob);
    } catch (_) {
      // 使用者取消或系統不支援
    }
  });

  retryDownloadBtn.addEventListener('click', () => {
    if (lastExportDataUrl) {
      triggerDownload(lastExportDataUrl);
      showToast('已下載班表圖片');
    }
  });

  exportModal.addEventListener('click', (evt) => {
    if (evt.target === exportModal) exportModal.hidden = true;
  });

  // ===== 更多選單 Bottom Sheet =====
  function openMoreSheet() {
    updateBgResetButtons();
    moreSheet.hidden = false;
  }

  function closeMoreSheet() {
    moreSheet.hidden = true;
  }

  moreMenuBtn.addEventListener('click', openMoreSheet);
  closeMoreSheetBtn.addEventListener('click', closeMoreSheet);
  moreSheet.addEventListener('click', (evt) => {
    if (evt.target === moreSheet) closeMoreSheet();
  });

  // ===== 切換／編輯月份與標題 =====
  function openMonthModal() {
    closeMoreSheet();
    monthPickerInput.value = state.monthValue;
    customTitleInput.value = state.title;
    monthModal.hidden = false;
  }

  monthBadgeBtn.addEventListener('click', openMonthModal);
  appTitleEl.addEventListener('click', openMonthModal);
  sheetMonthBtn.addEventListener('click', openMonthModal);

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

  // ===== 快捷標籤管理彈窗 =====
  sheetManageTagsBtn.addEventListener('click', openTagModal);
  openTagManagerChip.addEventListener('click', openTagModal);

  addTagForm.addEventListener('submit', (evt) => {
    evt.preventDefault();
    const val = newTagInput.value.trim();
    if (!val) return;
    if (state.tags.includes(val)) {
      showToast('這個標籤已經存在囉');
      return;
    }
    if (state.tags.length >= 20) {
      showToast('最多可儲存 20 個快捷標籤');
      return;
    }
    state.tags.push(val);
    newTagInput.value = '';
    saveToStorage();
    renderQuickTags();
    renderTagManagerList();
    showToast(`已新增「${val}」`);
  });

  resetTagsBtn.addEventListener('click', () => {
    state.tags = [...DEFAULT_TAGS];
    saveToStorage();
    renderQuickTags();
    renderTagManagerList();
    showToast('已恢復預設快捷標籤');
  });

  closeTagModalBtn.addEventListener('click', () => {
    tagModal.hidden = true;
  });

  tagModal.addEventListener('click', (evt) => {
    if (evt.target === tagModal) tagModal.hidden = true;
  });

  // ===== iOS 加入主畫面引導 =====
  function setupIosInstallPrompt() {
    const isIOS =
      /iPad|iPhone|iPod/.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
    const dismissed = localStorage.getItem(INSTALL_BANNER_DISMISSED_KEY) === '1';

    if (isIOS && !isStandalone && !dismissed) {
      iosInstallBanner.hidden = false;
    }
  }

  openInstallGuideBtn.addEventListener('click', () => {
    installGuideModal.hidden = false;
  });

  sheetInstallGuideBtn.addEventListener('click', () => {
    closeMoreSheet();
    installGuideModal.hidden = false;
  });

  dismissInstallBannerBtn.addEventListener('click', () => {
    iosInstallBanner.hidden = true;
    try {
      localStorage.setItem(INSTALL_BANNER_DISMISSED_KEY, '1');
    } catch (_) {
      // 忽略錯誤
    }
  });

  closeInstallGuideBtn.addEventListener('click', () => {
    installGuideModal.hidden = true;
  });

  installGuideModal.addEventListener('click', (evt) => {
    if (evt.target === installGuideModal) installGuideModal.hidden = true;
  });

  // ===== 註冊 Service Worker（支援離線開啟） =====
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => {
        // 忽略本機 file:// 或不支援環境
      });
    });
  }

  // ===== 初始化 =====
  async function init() {
    const { savedGrid, hadCustomBg } = loadFromStorage();
    renderQuickTags();
    updateUndoUI();
    setupIosInstallPrompt();

    if (hadCustomBg) {
      const savedBgDataUrl = await idbGet(IDB_BG_KEY);
      if (savedBgDataUrl) {
        loadBackgroundImage(savedBgDataUrl, {
          isDefault: false,
          restoredGrid: savedGrid,
        });
        return;
      }
    }

    loadDefaultCalendar(hadCustomBg ? null : savedGrid);
  }

  init();
})();
