// Pure SVG interactive chart renderers (replaces Recharts cleanly with zero dependencies)
import { el } from './dom.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

function svgEl(tag, attrs = {}) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== undefined && v !== null) node.setAttribute(k, String(v));
  }
  return node;
}

export function createBarChart(data, {
  height = 200,
  barColor = '#f59e0b',
  barColorHover = '#ea580c',
  unitLabel = '',
} = {}) {
  const safeData = Array.isArray(data) && data.length ? data : [{ label: '-', value: 0 }];
  const W = 440;
  const H = height;
  const padL = 32;
  const padR = 14;
  const padT = 18;
  const padB = 34;
  const chartW = W - padL - padR;
  const chartH = H - padT - padB;
  const maxVal = Math.max(1, ...safeData.map((d) => Number(d.value) || 0));

  const wrapper = el('div', { style: { position: 'relative', width: '100%' } });
  const tooltip = el('div', {
    className: 'hidden',
    style: {
      position: 'absolute',
      top: '4px',
      insetInlineEnd: '8px',
      background: '#0f172a',
      color: '#ffffff',
      fontSize: '0.72rem',
      fontWeight: '800',
      padding: '0.25rem 0.55rem',
      borderRadius: '0.5rem',
      pointerEvents: 'none',
      zIndex: '5',
    },
  });

  const svg = svgEl('svg', {
    viewBox: `0 0 ${W} ${H}`,
    style: { width: '100%', height: `${H}px`, overflow: 'visible' },
  });

  // Gridlines
  for (let i = 0; i <= 3; i++) {
    const y = padT + (chartH / 3) * i;
    svg.appendChild(svgEl('line', {
      x1: padL, x2: W - padR, y1: y, y2: y,
      stroke: 'currentColor', 'stroke-opacity': '0.1', 'stroke-dasharray': '3 3',
    }));
    const tickVal = Math.round(((maxVal * (3 - i)) / 3) * 10) / 10;
    const txt = svgEl('text', {
      x: padL - 6, y: y + 4,
      'text-anchor': 'end', fill: 'currentColor', opacity: '0.55', 'font-size': '10', 'font-weight': '700',
    });
    txt.textContent = String(tickVal);
    svg.appendChild(txt);
  }

  const slotW = chartW / safeData.length;
  const barW = Math.min(34, Math.max(12, slotW * 0.56));

  safeData.forEach((item, idx) => {
    const val = Math.max(0, Number(item.value) || 0);
    const barH = Math.max(4, (val / maxVal) * chartH);
    const x = padL + idx * slotW + (slotW - barW) / 2;
    const y = padT + chartH - barH;

    const rect = svgEl('rect', {
      x, y, width: barW, height: barH, rx: 6,
      fill: item.color || barColor,
      style: 'transition: fill 0.15s, opacity 0.15s; cursor: pointer;',
    });

    rect.addEventListener('mouseenter', () => {
      rect.setAttribute('fill', barColorHover);
      tooltip.textContent = `${item.label}: ${val}${unitLabel ? ' ' + unitLabel : ''}`;
      tooltip.classList.remove('hidden');
    });
    rect.addEventListener('mouseleave', () => {
      rect.setAttribute('fill', item.color || barColor);
      tooltip.classList.add('hidden');
    });

    svg.appendChild(rect);

    const lbl = svgEl('text', {
      x: padL + idx * slotW + slotW / 2,
      y: H - 10,
      'text-anchor': 'middle',
      fill: 'currentColor',
      opacity: '0.75',
      'font-size': '10.5',
      'font-weight': '800',
    });
    lbl.textContent = String(item.label || '').slice(0, 10);
    svg.appendChild(lbl);
  });

  wrapper.appendChild(tooltip);
  wrapper.appendChild(svg);
  return wrapper;
}

export function createAreaChart(data, {
  height = 190,
  strokeColor = '#6366f1',
  unitLabel = '',
} = {}) {
  const safeData = Array.isArray(data) && data.length ? data : [{ label: '-', value: 0 }];
  const W = 440;
  const H = height;
  const padL = 32;
  const padR = 14;
  const padT = 18;
  const padB = 34;
  const chartW = W - padL - padR;
  const chartH = H - padT - padB;
  const maxVal = Math.max(1, ...safeData.map((d) => Number(d.value) || 0));

  const wrapper = el('div', { style: { position: 'relative', width: '100%' } });
  const tooltip = el('div', {
    className: 'hidden',
    style: {
      position: 'absolute',
      top: '4px',
      insetInlineEnd: '8px',
      background: '#0f172a',
      color: '#ffffff',
      fontSize: '0.72rem',
      fontWeight: '800',
      padding: '0.25rem 0.55rem',
      borderRadius: '0.5rem',
      pointerEvents: 'none',
    },
  });

  const svg = svgEl('svg', {
    viewBox: `0 0 ${W} ${H}`,
    style: { width: '100%', height: `${H}px`, overflow: 'visible' },
  });

  const gradId = `qArea_${Math.random().toString(36).slice(2, 8)}`;
  const defs = svgEl('defs');
  const lg = svgEl('linearGradient', { id: gradId, x1: '0', y1: '0', x2: '0', y2: '1' });
  lg.appendChild(svgEl('stop', { offset: '0%', 'stop-color': strokeColor, 'stop-opacity': '0.35' }));
  lg.appendChild(svgEl('stop', { offset: '100%', 'stop-color': strokeColor, 'stop-opacity': '0.02' }));
  defs.appendChild(lg);
  svg.appendChild(defs);

  const stepX = safeData.length > 1 ? chartW / (safeData.length - 1) : 0;
  const pts = safeData.map((d, i) => {
    const val = Math.max(0, Number(d.value) || 0);
    const x = safeData.length > 1 ? padL + i * stepX : padL + chartW / 2;
    const y = padT + chartH - (val / maxVal) * chartH;
    return { x, y, val, label: d.label };
  });

  if (pts.length > 1) {
    const lineD = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
    const areaD = `${lineD} L${pts[pts.length - 1].x.toFixed(1)},${(padT + chartH).toFixed(1)} L${pts[0].x.toFixed(1)},${(padT + chartH).toFixed(1)} Z`;
    svg.appendChild(svgEl('path', { d: areaD, fill: `url(#${gradId})` }));
    svg.appendChild(svgEl('path', { d: lineD, fill: 'none', stroke: strokeColor, 'stroke-width': 3, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
  }

  pts.forEach((p) => {
    const dot = svgEl('circle', {
      cx: p.x, cy: p.y, r: 4.5,
      fill: '#ffffff', stroke: strokeColor, 'stroke-width': 2.5,
      style: 'cursor: pointer;',
    });
    dot.addEventListener('mouseenter', () => {
      dot.setAttribute('r', '6.5');
      tooltip.textContent = `${p.label}: ${p.val}${unitLabel ? ' ' + unitLabel : ''}`;
      tooltip.classList.remove('hidden');
    });
    dot.addEventListener('mouseleave', () => {
      dot.setAttribute('r', '4.5');
      tooltip.classList.add('hidden');
    });
    svg.appendChild(dot);

    const lbl = svgEl('text', {
      x: p.x, y: H - 10, 'text-anchor': 'middle',
      fill: 'currentColor', opacity: '0.75', 'font-size': '10', 'font-weight': '800',
    });
    lbl.textContent = String(p.label || '').slice(0, 8);
    svg.appendChild(lbl);
  });

  wrapper.appendChild(tooltip);
  wrapper.appendChild(svg);
  return wrapper;
}

export function createDonutChart(segments, { size = 148, centerLabel = '', centerSub = '' } = {}) {
  const valid = (segments || []).filter((s) => Number(s.value) > 0);
  const total = valid.reduce((sum, s) => sum + Number(s.value), 0);
  const cx = size / 2;
  const cy = size / 2;
  const r = size * 0.36;
  const circumference = 2 * Math.PI * r;

  const svg = svgEl('svg', {
    width: size, height: size, viewBox: `0 0 ${size} ${size}`,
    style: { marginInline: 'auto' },
  });

  svg.appendChild(svgEl('circle', {
    cx, cy, r, fill: 'none', stroke: 'currentColor', 'stroke-opacity': '0.1', 'stroke-width': 16,
  }));

  if (total > 0) {
    let offset = 0;
    for (const seg of valid) {
      const frac = Number(seg.value) / total;
      const dashLen = frac * circumference;
      svg.appendChild(svgEl('circle', {
        cx, cy, r,
        fill: 'none',
        stroke: seg.color || '#f59e0b',
        'stroke-width': 16,
        'stroke-dasharray': `${dashLen.toFixed(2)} ${circumference.toFixed(2)}`,
        'stroke-dashoffset': (-offset).toFixed(2),
        transform: `rotate(-90 ${cx} ${cy})`,
      }));
      offset += dashLen;
    }
  }

  if (centerLabel) {
    const t1 = svgEl('text', {
      x: cx, y: cy + (centerSub ? -2 : 5), 'text-anchor': 'middle',
      fill: 'currentColor', 'font-size': '18', 'font-weight': '900',
    });
    t1.textContent = centerLabel;
    svg.appendChild(t1);
  }
  if (centerSub) {
    const t2 = svgEl('text', {
      x: cx, y: cy + 15, 'text-anchor': 'middle',
      fill: 'currentColor', opacity: '0.6', 'font-size': '10.5', 'font-weight': '700',
    });
    t2.textContent = centerSub;
    svg.appendChild(t2);
  }

  return svg;
}
