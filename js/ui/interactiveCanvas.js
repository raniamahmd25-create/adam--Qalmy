import { el, clearEl, setSafeImageSrc, t } from '../core/dom.js';
import { generateId, getCachedPdfCanvas, renderPdfPageToCanvas } from '../services/fileProcessor.js';
import { isRealImageUrl } from '../services/firebase.js';

function createPdfPageCanvas({ pdfFileId, pageNumber, scale = 1.15, onRendered } = {}) {
  const canvas = el('canvas', {
    width: '600',
    height: '848',
    style: {
      width: '100%',
      height: 'auto',
      display: 'block',
      background: '#ffffff',
      pointerEvents: 'none',
      userSelect: 'none',
    },
  });

  let cancelled = false;

  function blit(src) {
    if (!src || src.width === 0 || src.height === 0) return;
    canvas.width = src.width;
    canvas.height = src.height;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (ctx) ctx.drawImage(src, 0, 0);
    onRendered?.();
  }

  function loadPage(id, num) {
    if (!id) return;
    const cached = getCachedPdfCanvas(id, num);
    if (cached && cached.width > 0) {
      blit(cached);
      return;
    }
    cancelled = false;
    renderPdfPageToCanvas(id, num, scale).then((rendered) => {
      if (!cancelled && rendered) blit(rendered);
    });
  }

  loadPage(pdfFileId, pageNumber);

  return {
    el: canvas,
    update({ pdfFileId: nextId, pageNumber: nextNum }) {
      cancelled = true;
      loadPage(nextId, nextNum);
    },
    destroy() {
      cancelled = true;
    },
  };
}

function drawArrow(ctx, fromX, fromY, toX, toY, strokeWidth) {
  const headLen = Math.max(12, strokeWidth * 4);
  const angle = Math.atan2(toY - fromY, toX - fromX);
  ctx.beginPath();
  ctx.moveTo(fromX, fromY);
  ctx.lineTo(toX, toY);
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(toX, toY);
  ctx.lineTo(toX - headLen * Math.cos(angle - Math.PI / 6), toY - headLen * Math.sin(angle - Math.PI / 6));
  ctx.lineTo(toX - headLen * Math.cos(angle + Math.PI / 6), toY - headLen * Math.sin(angle + Math.PI / 6));
  ctx.closePath();
  ctx.fill();
}

export function createInteractiveCanvas({
  page,
  pdfFileId,
  currentTool = 'pen',
  currentColor = '#dc2626',
  strokeWidth = 3,
  fontSize = 18,
  isBold = true,
  zoom = 1.0,
  onSaveAnnotations,
  onHistoryChange,
} = {}) {
  let state = {
    page,
    pdfFileId,
    currentTool,
    currentColor,
    strokeWidth,
    fontSize,
    isBold,
    zoom,
  };

  let annotations = Array.isArray(page?.annotations) ? [...page.annotations] : [];
  let undoStack = [];
  let redoStack = [];
  let isDrawing = false;
  let currentPoints = [];
  let startPoint = null;
  let cursorPos = null;
  let editingTextId = null;
  let eraserSnapshot = null;
  let hasErased = false;
  let pdfCanvasInst = null;

  const wrapper = el('div', {
    className: 'print-canvas-wrapper',
    style: {
      position: 'relative',
      width: '100%',
      display: 'flex',
      justifyContent: 'center',
    },
  });

  const stage = el('div', {
    className: 'viewer-page-stage print-canvas-stage print-viewer-page-frame',
    style: {
      width: 'min(100%, 760px)',
      transformOrigin: 'top center',
      touchAction: 'pan-y',
    },
  });

  const mediaSlot = el('div', { style: { width: '100%', position: 'relative' } });
  const drawCanvas = el('canvas', {
    width: '1000',
    height: '1414',
    style: {
      position: 'absolute',
      inset: '0',
      width: '100%',
      height: '100%',
      touchAction: 'none',
    },
  });
  const textOverlay = el('div', {
    style: {
      position: 'absolute',
      inset: '0',
      pointerEvents: 'none',
    },
  });

  stage.appendChild(mediaSlot);
  stage.appendChild(drawCanvas);
  stage.appendChild(textOverlay);
  wrapper.appendChild(stage);

  function notifyHistory() {
    onHistoryChange?.({ canUndo: undoStack.length > 0, canRedo: redoStack.length > 0 });
  }

  function pushToHistory(nextAnnotations) {
    undoStack = [...undoStack, [...annotations]];
    redoStack = [];
    annotations = nextAnnotations;
    onSaveAnnotations?.(annotations);
    notifyHistory();
    redrawCanvas();
    renderTextBoxes();
  }

  function undo() {
    if (undoStack.length === 0) return;
    const prev = undoStack[undoStack.length - 1];
    undoStack = undoStack.slice(0, -1);
    redoStack = [...redoStack, [...annotations]];
    annotations = prev;
    onSaveAnnotations?.(annotations);
    notifyHistory();
    redrawCanvas();
    renderTextBoxes();
  }

  function redo() {
    if (redoStack.length === 0) return;
    const next = redoStack[redoStack.length - 1];
    redoStack = redoStack.slice(0, -1);
    undoStack = [...undoStack, [...annotations]];
    annotations = next;
    onSaveAnnotations?.(annotations);
    notifyHistory();
    redrawCanvas();
    renderTextBoxes();
  }

  function clearPageAnnotations() {
    if (annotations.length === 0) return;
    pushToHistory([]);
  }

  function getCoords(clientX, clientY) {
    const rect = drawCanvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    return {
      x: ((clientX - rect.left) / rect.width) * drawCanvas.width,
      y: ((clientY - rect.top) / rect.height) * drawCanvas.height,
    };
  }

  function redrawCanvas() {
    const ctx = drawCanvas.getContext('2d');
    if (!ctx) return;
    const cw = 1000;
    const aspectH = Math.round(1000 * ((drawCanvas.clientHeight || 1414) / (drawCanvas.clientWidth || 1000))) || 1414;
    if (drawCanvas.width !== cw || Math.abs(drawCanvas.height - aspectH) > 4) {
      drawCanvas.width = cw;
      drawCanvas.height = aspectH;
    }
    ctx.clearRect(0, 0, drawCanvas.width, drawCanvas.height);

    const drawAnnList = (list) => {
      for (const ann of list) {
        ctx.save();
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.lineWidth = ann.strokeWidth || 3;
        ctx.strokeStyle = ann.color || '#dc2626';
        ctx.fillStyle = ann.color || '#dc2626';
        ctx.globalAlpha = ann.type === 'highlighter' ? 0.38 : (ann.opacity || 1);

        if ((ann.type === 'pen' || ann.type === 'highlighter') && ann.points?.length > 1) {
          ctx.beginPath();
          ctx.moveTo(ann.points[0].x, ann.points[0].y);
          for (let i = 1; i < ann.points.length; i++) ctx.lineTo(ann.points[i].x, ann.points[i].y);
          ctx.stroke();
        } else if (ann.type === 'line' && ann.startPoint && ann.endPoint) {
          ctx.beginPath();
          ctx.moveTo(ann.startPoint.x, ann.startPoint.y);
          ctx.lineTo(ann.endPoint.x, ann.endPoint.y);
          ctx.stroke();
        } else if (ann.type === 'arrow' && ann.startPoint && ann.endPoint) {
          drawArrow(ctx, ann.startPoint.x, ann.startPoint.y, ann.endPoint.x, ann.endPoint.y, ann.strokeWidth || 3);
        } else if (ann.type === 'rect' && ann.box) {
          ctx.strokeRect(ann.box.x, ann.box.y, ann.box.width || 0, ann.box.height || 0);
        } else if (ann.type === 'circle' && ann.box) {
          const rx = (ann.box.width || 0) / 2;
          const ry = (ann.box.height || 0) / 2;
          ctx.beginPath();
          ctx.ellipse(ann.box.x + rx, ann.box.y + ry, Math.abs(rx), Math.abs(ry), 0, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.restore();
      }
    };

    drawAnnList(annotations);

    if (isDrawing) {
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.lineWidth = state.strokeWidth;
      ctx.strokeStyle = state.currentColor;
      ctx.fillStyle = state.currentColor;
      if (state.currentTool === 'highlighter') ctx.globalAlpha = 0.38;

      if ((state.currentTool === 'pen' || state.currentTool === 'highlighter') && currentPoints.length > 1) {
        ctx.beginPath();
        ctx.moveTo(currentPoints[0].x, currentPoints[0].y);
        for (let i = 1; i < currentPoints.length; i++) ctx.lineTo(currentPoints[i].x, currentPoints[i].y);
        ctx.stroke();
      } else if (startPoint && cursorPos) {
        if (state.currentTool === 'line') {
          ctx.beginPath();
          ctx.moveTo(startPoint.x, startPoint.y);
          ctx.lineTo(cursorPos.x, cursorPos.y);
          ctx.stroke();
        } else if (state.currentTool === 'arrow') {
          drawArrow(ctx, startPoint.x, startPoint.y, cursorPos.x, cursorPos.y, state.strokeWidth);
        } else if (state.currentTool === 'rect') {
          ctx.strokeRect(
            Math.min(startPoint.x, cursorPos.x),
            Math.min(startPoint.y, cursorPos.y),
            Math.abs(cursorPos.x - startPoint.x),
            Math.abs(cursorPos.y - startPoint.y)
          );
        } else if (state.currentTool === 'circle') {
          const rx = Math.abs(cursorPos.x - startPoint.x) / 2;
          const ry = Math.abs(cursorPos.y - startPoint.y) / 2;
          const cx = Math.min(startPoint.x, cursorPos.x) + rx;
          const cy = Math.min(startPoint.y, cursorPos.y) + ry;
          ctx.beginPath();
          ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
      ctx.restore();
    }
  }

  function renderTextBoxes() {
    clearEl(textOverlay);
    const textAnns = annotations.filter((a) => a.type === 'text' && a.box);
    for (const ann of textAnns) {
      const leftPct = (ann.box.x / 1000) * 100;
      const topPct = (ann.box.y / (drawCanvas.height || 1414)) * 100;
      const isEditing = editingTextId === ann.id;

      const boxEl = el('div', {
        className: 'print-annotation-item',
        style: {
          position: 'absolute',
          left: `${leftPct}%`,
          top: `${topPct}%`,
          pointerEvents: 'auto',
          zIndex: '10',
        },
      });

      if (isEditing) {
        const input = el('textarea', {
          className: 'q-textarea',
          rows: '2',
          value: ann.text || '',
          style: {
            width: '14rem',
            fontSize: `${ann.fontSize || 16}px`,
            fontWeight: ann.isBold ? '900' : '600',
            color: ann.color || '#0f172a',
            background: 'rgba(255,255,255,0.96)',
            borderColor: '#f59e0b',
          },
          onBlur: (e) => {
            const val = e.target.value.trim();
            editingTextId = null;
            if (!val) {
              pushToHistory(annotations.filter((a) => a.id !== ann.id));
            } else {
              pushToHistory(annotations.map((a) => (a.id === ann.id ? { ...a, text: val } : a)));
            }
          },
        });
        boxEl.appendChild(input);
        setTimeout(() => input.focus(), 20);
      } else {
        boxEl.appendChild(el('div', {
          className: 'print-annotation-box',
          style: {
            padding: '0.25rem 0.55rem',
            borderRadius: '0.5rem',
            background: 'rgba(255,251,235,0.88)',
            border: '1px dashed rgba(217,119,6,0.55)',
            color: ann.color || '#0f172a',
            fontSize: `${ann.fontSize || 16}px`,
            fontWeight: ann.isBold ? '900' : '600',
            cursor: 'pointer',
            whiteSpace: 'pre-wrap',
            maxWidth: '16rem',
          },
          onClick: (e) => {
            e.stopPropagation();
            if (state.currentTool === 'eraser') {
              pushToHistory(annotations.filter((a) => a.id !== ann.id));
            } else {
              editingTextId = ann.id;
              renderTextBoxes();
            }
          },
        }, ann.text || ''));
      }

      textOverlay.appendChild(boxEl);
    }
  }

  function eraseAtPoint(pt) {
    const threshold = Math.max(18, state.strokeWidth * 3);
    const remaining = annotations.filter((ann) => {
      if (ann.points?.length) {
        return !ann.points.some((p) => Math.hypot(p.x - pt.x, p.y - pt.y) < threshold);
      }
      if (ann.startPoint && ann.endPoint) {
        const mx = (ann.startPoint.x + ann.endPoint.x) / 2;
        const my = (ann.startPoint.y + ann.endPoint.y) / 2;
        return Math.hypot(mx - pt.x, my - pt.y) >= threshold + 16;
      }
      if (ann.box) {
        const inside =
          pt.x >= ann.box.x - 15 &&
          pt.x <= ann.box.x + (ann.box.width || 120) + 15 &&
          pt.y >= ann.box.y - 15 &&
          pt.y <= ann.box.y + (ann.box.height || 50) + 15;
        return !inside;
      }
      return true;
    });
    if (remaining.length !== annotations.length) {
      hasErased = true;
      annotations = remaining;
      redrawCanvas();
      renderTextBoxes();
    }
  }

  function handleDown(clientX, clientY) {
    const interactive = state.currentTool !== 'hand' && state.currentTool !== 'cursor';
    if (!interactive) return;
    const pt = getCoords(clientX, clientY);
    if (!pt) return;

    if (state.currentTool === 'text') {
      const id = generateId();
      const newText = {
        id,
        type: 'text',
        color: state.currentColor,
        strokeWidth: 2,
        fontSize: state.fontSize,
        fontFamily: 'Cairo, sans-serif',
        isBold: state.isBold,
        text: t('اكتب ملاحظتك هنا...', 'Type your note...'),
        box: { x: pt.x, y: pt.y, width: 220, height: 48 },
      };
      editingTextId = id;
      pushToHistory([...annotations, newText]);
      return;
    }

    if (state.currentTool === 'eraser') {
      isDrawing = true;
      eraserSnapshot = [...annotations];
      hasErased = false;
      eraseAtPoint(pt);
      return;
    }

    isDrawing = true;
    startPoint = pt;
    cursorPos = pt;
    currentPoints = [pt];
    redrawCanvas();
  }

  function handleMove(clientX, clientY) {
    if (!isDrawing) return;
    const pt = getCoords(clientX, clientY);
    if (!pt) return;
    cursorPos = pt;
    if (state.currentTool === 'eraser') {
      eraseAtPoint(pt);
      return;
    }
    if (state.currentTool === 'pen' || state.currentTool === 'highlighter') {
      currentPoints.push(pt);
    }
    redrawCanvas();
  }

  function handleUp() {
    if (!isDrawing) return;
    isDrawing = false;

    if (state.currentTool === 'eraser') {
      if (hasErased && eraserSnapshot) {
        undoStack = [...undoStack, eraserSnapshot];
        redoStack = [];
        onSaveAnnotations?.(annotations);
        notifyHistory();
      }
      eraserSnapshot = null;
      hasErased = false;
      return;
    }

    if ((state.currentTool === 'pen' || state.currentTool === 'highlighter') && currentPoints.length > 0) {
      const pts = currentPoints.length === 1 ? [currentPoints[0], { x: currentPoints[0].x + 1, y: currentPoints[0].y + 1 }] : [...currentPoints];
      pushToHistory([...annotations, {
        id: generateId(),
        type: state.currentTool,
        color: state.currentColor,
        strokeWidth: state.currentTool === 'highlighter' ? Math.max(14, state.strokeWidth * 3.5) : state.strokeWidth,
        opacity: state.currentTool === 'highlighter' ? 0.38 : 1,
        points: pts,
      }]);
    } else if (startPoint && cursorPos) {
      if (state.currentTool === 'line' || state.currentTool === 'arrow') {
        pushToHistory([...annotations, {
          id: generateId(),
          type: state.currentTool,
          color: state.currentColor,
          strokeWidth: state.strokeWidth,
          startPoint,
          endPoint: cursorPos,
        }]);
      } else if (state.currentTool === 'rect' || state.currentTool === 'circle') {
        pushToHistory([...annotations, {
          id: generateId(),
          type: state.currentTool,
          color: state.currentColor,
          strokeWidth: state.strokeWidth,
          box: {
            x: Math.min(startPoint.x, cursorPos.x),
            y: Math.min(startPoint.y, cursorPos.y),
            width: Math.abs(cursorPos.x - startPoint.x),
            height: Math.abs(cursorPos.y - startPoint.y),
          },
        }]);
      }
    }

    currentPoints = [];
    startPoint = null;
    cursorPos = null;
    redrawCanvas();
  }

  const onMouseMove = (e) => handleMove(e.clientX, e.clientY);
  drawCanvas.addEventListener('mousedown', (e) => handleDown(e.clientX, e.clientY));
  window.addEventListener('mousemove', onMouseMove);
  window.addEventListener('mouseup', handleUp);

  drawCanvas.addEventListener('touchstart', (e) => {
    if (state.currentTool === 'hand' || state.currentTool === 'cursor' || e.touches.length >= 2) return;
    e.preventDefault();
    handleDown(e.touches[0].clientX, e.touches[0].clientY);
  }, { passive: false });

  drawCanvas.addEventListener('touchmove', (e) => {
    if (!isDrawing || e.touches.length === 0) return;
    e.preventDefault();
    handleMove(e.touches[0].clientX, e.touches[0].clientY);
  }, { passive: false });

  drawCanvas.addEventListener('touchend', handleUp);

  function renderPageMedia() {
    clearEl(mediaSlot);
    if (pdfCanvasInst?.destroy) {
      pdfCanvasInst.destroy();
      pdfCanvasInst = null;
    }

    const activePage = state.page;
    const isPdf = Boolean(state.pdfFileId);
    const hasImg = isRealImageUrl(activePage?.imageUrl);

    if (isPdf && (!activePage?.imageUrl || activePage.imageUrl.startsWith('data:'))) {
      pdfCanvasInst = createPdfPageCanvas({
        pdfFileId: state.pdfFileId,
        pageNumber: activePage.pageNumber,
        onRendered: () => redrawCanvas(),
      });
      mediaSlot.appendChild(pdfCanvasInst.el);
    } else if (hasImg) {
      const img = el('img', {
        alt: `Page ${activePage?.pageNumber || 1}`,
        style: { width: '100%', height: 'auto', display: 'block', userSelect: 'none', pointerEvents: 'none' },
      });
      setSafeImageSrc(img, activePage.imageUrl);
      img.addEventListener('load', () => {
        redrawCanvas();
        renderTextBoxes();
      });
      mediaSlot.appendChild(img);
    } else {
      mediaSlot.appendChild(el('div', {
        style: {
          width: '100%',
          minHeight: '36rem',
          background: '#ffffff',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          color: '#94a3b8',
          fontWeight: '800',
        },
      }, t('صفحة فارغة جاهزة للحل بالقلم ✍️', 'Blank Page Ready for Pen Solving ✍️')));
    }

    const toolInteractive = state.currentTool !== 'hand' && state.currentTool !== 'cursor';
    drawCanvas.style.pointerEvents = toolInteractive ? 'auto' : 'none';
    drawCanvas.style.cursor = toolInteractive ? 'crosshair' : 'grab';
    const targetPx = Math.round(760 * (state.zoom || 1));
    stage.style.width = (state.zoom || 1) > 1 ? `${targetPx}px` : `min(100%, ${targetPx}px)`;
    requestAnimationFrame(() => {
      redrawCanvas();
      renderTextBoxes();
    });
  }

  const onKeyDown = (e) => {
    const target = e.target;
    const tag = target?.tagName?.toUpperCase?.() || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) {
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) redo();
      else undo();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      redo();
    }
  };
  window.addEventListener('keydown', onKeyDown);

  renderPageMedia();

  return {
    el: wrapper,
    undo,
    redo,
    clearPage: clearPageAnnotations,
    update(next) {
      const pageChanged = next.page && (next.page.id !== state.page?.id || next.page.pageNumber !== state.page?.pageNumber);
      const imageHydrated = !pageChanged && next.page && isRealImageUrl(next.page.imageUrl) && next.page.imageUrl !== state.page?.imageUrl;
      state = { ...state, ...next };
      if (pageChanged) {
        annotations = Array.isArray(next.page?.annotations) ? [...next.page.annotations] : [];
        undoStack = [];
        redoStack = [];
        editingTextId = null;
        notifyHistory();
        renderPageMedia();
      } else {
        let annotationsSynced = false;
        if (
          next.applyRemoteAnnotations &&
          !isDrawing &&
          !editingTextId &&
          Array.isArray(next.page?.annotations) &&
          JSON.stringify(next.page.annotations) !== JSON.stringify(annotations)
        ) {
          annotations = [...next.page.annotations];
          annotationsSynced = true;
        }
        if (imageHydrated) {
          renderPageMedia();
        } else {
          const toolInteractive = state.currentTool !== 'hand' && state.currentTool !== 'cursor';
          drawCanvas.style.pointerEvents = toolInteractive ? 'auto' : 'none';
          drawCanvas.style.cursor = toolInteractive ? 'crosshair' : 'grab';
          const targetPx = Math.round(760 * (state.zoom || 1));
          stage.style.width = (state.zoom || 1) > 1 ? `${targetPx}px` : `min(100%, ${targetPx}px)`;
          redrawCanvas();
          if (annotationsSynced) {
            renderTextBoxes();
          }
        }
      }
    },
    destroy() {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', handleUp);
      if (pdfCanvasInst?.destroy) pdfCanvasInst.destroy();
      clearEl(wrapper);
    },
  };
}
