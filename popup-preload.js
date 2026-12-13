// Preload cho cửa sổ popup chatbox - App by Claude & MinhSoora
//  - Mọi frame (kể cả iframe YouTube chat): chèn custom CSS (chat.css) bằng webFrame.insertCSS (không bị CSP chặn)
//  - Frame chính: nền đen mờ chỉnh được + thanh công cụ hiện khi rê chuột (kéo cửa sổ, thanh trượt độ mờ, nút X)
//    + các tay nắm để đổi kích thước (cửa sổ trong suốt không có viền Windows)
const { ipcRenderer, webFrame } = require('electron');

let isTop = false;
try { isTop = window === window.top; } catch (e) { isTop = false; }

// ---------- Custom CSS ----------
let cssApplied = false;
function applyCss() {
  if (cssApplied) return;
  try {
    const css = ipcRenderer.sendSync('ylcf-get-css');
    if (css) {
      webFrame.insertCSS(css);
      cssApplied = true;
    }
  } catch (e) { /* bỏ qua */ }
}
applyCss();
document.addEventListener('DOMContentLoaded', applyCss);

// ---------- UI của popup (chỉ frame chính) ----------
// Chỉ dùng createElement + style trực tiếp (không innerHTML / thẻ <style>) để không bị CSP của trang chặn.
function mk(tag, style, text) {
  const el = document.createElement(tag);
  if (style) {
    for (const k in style) el.style.setProperty(k, style[k], 'important');
  }
  if (text) el.textContent = text;
  return el;
}

function buildUi() {
  const init = ipcRenderer.sendSync('ylcf-get-init') || { title: '', opacity: 45 };
  let opacity = init.opacity;
  const MIN_W = 240;
  const MIN_H = 160;

  // 1) Nền đen mờ nằm sau nội dung trang
  const bg = mk('div', {
    position: 'fixed', inset: '0', 'z-index': '-2147483647',
    'pointer-events': 'none', 'border-radius': '10px'
  });
  const setBg = () => bg.style.setProperty('background', 'rgba(0,0,0,' + (opacity / 100) + ')', 'important');
  setBg();
  document.documentElement.appendChild(bg);

  // 2) Lớp UI nằm trên cùng (shadow DOM để CSS của trang không ảnh hưởng)
  const host = mk('div', {
    all: 'initial', position: 'fixed', inset: '0',
    'z-index': '2147483647', 'pointer-events': 'none'
  });
  const root = host.attachShadow({ mode: 'closed' });

  const bar = mk('div', {
    position: 'absolute', top: '4px', left: '0', right: '0', height: '30px',
    display: 'flex', 'align-items': 'center', gap: '8px', padding: '0 6px 0 10px',
    background: 'rgba(24,12,18,0.82)', 'border-radius': '10px 10px 0 0',
    'pointer-events': 'auto', opacity: '0', transition: 'opacity .15s',
    'font-family': '"Segoe UI", sans-serif', 'font-size': '12px', color: '#ffd9e6',
    'user-select': 'none', 'box-sizing': 'border-box'
  });

  const title = mk('div', {
    flex: '1', 'min-width': '0', height: '100%', display: 'flex', 'align-items': 'center',
    overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap',
    '-webkit-app-region': 'drag'
  }, '🌸 ' + init.title);

  const label = mk('span', { '-webkit-app-region': 'no-drag', opacity: '0.8' }, 'BG');

  const slider = document.createElement('input');
  slider.type = 'range';
  slider.min = '0';
  slider.max = '100';
  slider.value = String(opacity);
  [
    ['width', '90px'], ['margin', '0'], ['cursor', 'pointer'],
    ['accent-color', '#f78fb3'], ['-webkit-app-region', 'no-drag']
  ].forEach(([k, v]) => slider.style.setProperty(k, v, 'important'));

  const pct = mk('span', {
    width: '34px', 'text-align': 'right', '-webkit-app-region': 'no-drag'
  }, opacity + '%');

  const closeBtn = mk('div', {
    width: '22px', height: '22px', 'border-radius': '50%', background: '#ec6a98', color: '#fff',
    display: 'flex', 'align-items': 'center', 'justify-content': 'center',
    cursor: 'pointer', 'font-size': '16px', 'line-height': '1', 'font-weight': '700',
    '-webkit-app-region': 'no-drag'
  }, '×');
  closeBtn.title = 'Close';
  closeBtn.addEventListener('mouseenter', () => closeBtn.style.setProperty('background', '#d94d7f', 'important'));
  closeBtn.addEventListener('mouseleave', () => closeBtn.style.setProperty('background', '#ec6a98', 'important'));
  closeBtn.addEventListener('click', () => ipcRenderer.send('ylcf-close'));

  slider.addEventListener('input', () => {
    opacity = Number(slider.value);
    pct.textContent = opacity + '%';
    setBg();
  });
  slider.addEventListener('change', () => ipcRenderer.send('ylcf-opacity', opacity));

  bar.append(title, label, slider, pct, closeBtn);
  root.appendChild(bar);

  // 3) Tay nắm đổi kích thước
  function addHandle(dir, pos, cursor) {
    const style = Object.assign({
      position: 'absolute', 'pointer-events': 'auto', cursor: cursor,
      '-webkit-app-region': 'no-drag'
    }, pos);
    const h = mk('div', style);
    let start = null;

    h.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      h.setPointerCapture(e.pointerId);
      start = { sx: e.screenX, sy: e.screenY, b: ipcRenderer.sendSync('ylcf-get-bounds') };
    });
    h.addEventListener('pointermove', (e) => {
      if (!start || !start.b) return;
      const dx = e.screenX - start.sx;
      const dy = e.screenY - start.sy;
      let x = start.b.x, y = start.b.y, w = start.b.width, hh = start.b.height;
      if (dir.indexOf('e') >= 0) w += dx;
      if (dir.indexOf('s') >= 0) hh += dy;
      if (dir.indexOf('w') >= 0) { x += dx; w -= dx; }
      if (dir.indexOf('n') >= 0) { y += dy; hh -= dy; }
      if (w < MIN_W) { if (dir.indexOf('w') >= 0) x -= (MIN_W - w); w = MIN_W; }
      if (hh < MIN_H) { if (dir.indexOf('n') >= 0) y -= (MIN_H - hh); hh = MIN_H; }
      ipcRenderer.send('ylcf-set-bounds', { x: x, y: y, width: w, height: hh });
    });
    const stop = (e) => {
      start = null;
      try { h.releasePointerCapture(e.pointerId); } catch (err) { /* bỏ qua */ }
    };
    h.addEventListener('pointerup', stop);
    h.addEventListener('pointercancel', stop);
    root.appendChild(h);
  }

  const T = '6px';
  const C = '14px';
  addHandle('n',  { top: '0', left: C, right: C, height: '4px' }, 'ns-resize');
  addHandle('s',  { bottom: '0', left: C, right: C, height: T }, 'ns-resize');
  addHandle('w',  { left: '0', top: C, bottom: C, width: T }, 'ew-resize');
  addHandle('e',  { right: '0', top: C, bottom: C, width: T }, 'ew-resize');
  addHandle('nw', { top: '0', left: '0', width: C, height: C }, 'nwse-resize');
  addHandle('ne', { top: '0', right: '0', width: C, height: C }, 'nesw-resize');
  addHandle('sw', { bottom: '0', left: '0', width: C, height: C }, 'nesw-resize');
  addHandle('se', { bottom: '0', right: '0', width: C, height: C }, 'nwse-resize');

  // Dòng "Đang tải chat..." cho tới khi trang tải xong
  const loading = mk('div', {
    position: 'absolute', left: '0', right: '0', top: '45%', 'text-align': 'center',
    color: '#ffd9e6', 'font-family': '"Segoe UI", sans-serif', 'font-size': '14px',
    'text-shadow': '0 0 3px #000', 'pointer-events': 'none'
  }, '🌸 Đang tải chat...');
  root.appendChild(loading);
  const hideLoading = () => loading.style.setProperty('display', 'none', 'important');
  if (document.readyState === 'complete') hideLoading();
  else window.addEventListener('load', hideLoading);
  setTimeout(hideLoading, 30000);

  document.documentElement.appendChild(host);

  // Thanh công cụ chỉ hiện khi chuột nằm trong cửa sổ (main process báo về)
  ipcRenderer.on('ylcf-hover', (_e, inside) => {
    bar.style.setProperty('opacity', inside ? '1' : '0', 'important');
  });
}

if (isTop) {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', buildUi);
  } else {
    buildUi();
  }
}
