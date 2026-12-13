// Chạy trong MỌI frame của popup (kể cả iframe YouTube chat). App by Claude & MinhSoora
//  - Mọi frame: chèn custom CSS (adoptedStyleSheets: không bị CSP của trang chặn)
//  - Frame chính: nền đen mờ chỉnh được + thanh công cụ khi rê chuột (kéo, độ mờ, nút X) + tay nắm đổi kích thước
(function () {
  'use strict';
  var CSS = __CSS_JSON__;
  var TITLE = __TITLE_JSON__;
  var OPACITY = __OPACITY__;

  var isTop = false;
  try { isTop = window.top === window; } catch (e) { isTop = false; }

  function post(o) {
    try { window.ipc.postMessage(JSON.stringify(o)); } catch (e) { /* bỏ qua */ }
  }

  // ---------- 1) Custom CSS ----------
  function whenDom(fn) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fn);
    else fn();
  }

  function applyCss() {
    var imports = [];
    var body = CSS.replace(/@import\s+url\(\s*["']?([^"')]+)["']?\s*\)\s*;?/gi, function (_, u) {
      imports.push(u);
      return '';
    });
    try {
      var sheet = new CSSStyleSheet();
      sheet.replaceSync(body);
      document.adoptedStyleSheets = [].concat(Array.from(document.adoptedStyleSheets || []), [sheet]);
    } catch (e) {
      whenDom(function () {
        var s = document.createElement('style');
        s.textContent = body;
        (document.head || document.documentElement).appendChild(s);
      });
    }
    if (imports.length) {
      // Font Google: có thể bị CSP chặn, khi đó chữ tự dùng font dự phòng (Segoe UI / Arial)
      whenDom(function () {
        imports.forEach(function (u) {
          try {
            var l = document.createElement('link');
            l.rel = 'stylesheet';
            l.href = u;
            (document.head || document.documentElement).appendChild(l);
          } catch (e) { /* bỏ qua */ }
        });
      });
    }
  }
  applyCss();

  if (!isTop) return;

  // ---------- 2) UI của popup (chỉ frame chính) ----------
  function mk(tag, style, text) {
    var el = document.createElement(tag);
    if (style) {
      for (var k in style) el.style.setProperty(k, style[k], 'important');
    }
    if (text) el.textContent = text;
    return el;
  }

  function buildUi() {
    // Trang lỗi của Chromium: báo cho Rust để hiện trang lỗi riêng + tự thử lại
    if (location.protocol === 'chrome-error:') {
      post({ c: 'error' });
      return;
    }

    var opacity = OPACITY;

    // Nền đen mờ nằm sau nội dung trang
    var bg = mk('div', {
      position: 'fixed', inset: '0', 'z-index': '-2147483647',
      'pointer-events': 'none', 'border-radius': '10px'
    });
    function setBg() {
      bg.style.setProperty('background', 'rgba(0,0,0,' + (opacity / 100) + ')', 'important');
    }
    setBg();
    document.documentElement.appendChild(bg);

    // Lớp UI trên cùng (shadow DOM đóng để CSS của trang không ảnh hưởng)
    var host = mk('div', {
      all: 'initial', position: 'fixed', inset: '0',
      'z-index': '2147483647', 'pointer-events': 'none'
    });
    var root = host.attachShadow({ mode: 'closed' });

    var bar = mk('div', {
      position: 'absolute', top: '4px', left: '0', right: '0', height: '30px',
      display: 'flex', 'align-items': 'center', gap: '8px', padding: '0 6px 0 10px',
      background: 'rgba(24,12,18,0.82)', 'border-radius': '10px 10px 0 0',
      'pointer-events': 'auto', opacity: '0', transition: 'opacity .15s',
      'font-family': '"Segoe UI", sans-serif', 'font-size': '12px', color: '#ffd9e6',
      'user-select': 'none', 'box-sizing': 'border-box'
    });

    var title = mk('div', {
      flex: '1', 'min-width': '0', height: '100%', display: 'flex', 'align-items': 'center',
      overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap', cursor: 'move'
    }, '🌸 ' + TITLE);
    title.addEventListener('mousedown', function (e) {
      if (e.button !== 0) return;
      e.preventDefault();
      post({ c: 'drag' });
    });

    var label = mk('span', { opacity: '0.8' }, 'BG');

    var slider = document.createElement('input');
    slider.type = 'range';
    slider.min = '0';
    slider.max = '100';
    slider.value = String(opacity);
    [['width', '90px'], ['margin', '0'], ['cursor', 'pointer'], ['accent-color', '#f78fb3']].forEach(function (p) {
      slider.style.setProperty(p[0], p[1], 'important');
    });

    var pct = mk('span', { width: '34px', 'text-align': 'right' }, opacity + '%');

    var closeBtn = mk('div', {
      width: '22px', height: '22px', 'border-radius': '50%', background: '#ec6a98', color: '#fff',
      display: 'flex', 'align-items': 'center', 'justify-content': 'center',
      cursor: 'pointer', 'font-size': '16px', 'line-height': '1', 'font-weight': '700'
    }, '×');
    closeBtn.title = 'Close';
    closeBtn.addEventListener('mouseenter', function () { closeBtn.style.setProperty('background', '#d94d7f', 'important'); });
    closeBtn.addEventListener('mouseleave', function () { closeBtn.style.setProperty('background', '#ec6a98', 'important'); });
    closeBtn.addEventListener('click', function () { post({ c: 'close' }); });

    slider.addEventListener('input', function () {
      opacity = Number(slider.value);
      pct.textContent = opacity + '%';
      setBg();
    });
    slider.addEventListener('change', function () { post({ c: 'opacity', v: opacity }); });

    [title, label, slider, pct, closeBtn].forEach(function (el) { bar.appendChild(el); });
    root.appendChild(bar);

    // Tay nắm đổi kích thước (Rust gọi drag_resize_window)
    function addHandle(dir, pos, cursor) {
      var style = { position: 'absolute', 'pointer-events': 'auto', cursor: cursor };
      for (var k in pos) style[k] = pos[k];
      var h = mk('div', style);
      h.addEventListener('mousedown', function (e) {
        if (e.button !== 0) return;
        e.preventDefault();
        post({ c: 'resize', d: dir });
      });
      root.appendChild(h);
    }
    var T = '6px';
    var C = '14px';
    addHandle('n',  { top: '0', left: C, right: C, height: '4px' }, 'ns-resize');
    addHandle('s',  { bottom: '0', left: C, right: C, height: T }, 'ns-resize');
    addHandle('w',  { left: '0', top: C, bottom: C, width: T }, 'ew-resize');
    addHandle('e',  { right: '0', top: C, bottom: C, width: T }, 'ew-resize');
    addHandle('nw', { top: '0', left: '0', width: C, height: C }, 'nwse-resize');
    addHandle('ne', { top: '0', right: '0', width: C, height: C }, 'nesw-resize');
    addHandle('sw', { bottom: '0', left: '0', width: C, height: C }, 'nesw-resize');
    addHandle('se', { bottom: '0', right: '0', width: C, height: C }, 'nwse-resize');

    // "Đang tải chat..." cho tới khi trang tải xong
    var loading = mk('div', {
      position: 'absolute', left: '0', right: '0', top: '45%', 'text-align': 'center',
      color: '#ffd9e6', 'font-family': '"Segoe UI", sans-serif', 'font-size': '14px',
      'text-shadow': '0 0 3px #000', 'pointer-events': 'none'
    }, '🌸 Đang tải chat...');
    root.appendChild(loading);
    function hideLoading() { loading.style.setProperty('display', 'none', 'important'); }
    if (document.readyState === 'complete') hideLoading();
    else window.addEventListener('load', hideLoading);
    setTimeout(hideLoading, 30000);

    document.documentElement.appendChild(host);

    // Rust báo chuột có đang nằm trong cửa sổ không
    window.__ylcfHover = function (inside) {
      bar.style.setProperty('opacity', inside ? '1' : '0', 'important');
    };

    post({ c: 'ready' });
  }

  whenDom(buildUi);
})();
