// Logic giao diện chính - App by Claude & MinhSoora
const form = document.getElementById('fetch-form');
const usernameInput = document.getElementById('username');
const widthInput = document.getElementById('width');
const heightInput = document.getElementById('height');
const topInput = document.getElementById('always-on-top');
const opacityInput = document.getElementById('opacity');
const opacityValue = document.getElementById('opacity-value');
const editCssBtn = document.getElementById('edit-css');
const lowMemInput = document.getElementById('low-memory');
const fetchBtn = document.getElementById('fetch-btn');
const statusEl = document.getElementById('status');
const countEl = document.getElementById('popup-count');
const closeAllBtn = document.getElementById('close-all');
const aboutBtn = document.getElementById('about-btn');

function setStatus(type, message) {
  statusEl.className = 'status' + (type ? ' ' + type : '');
  statusEl.textContent = message || '';
}

function updateCount(count) {
  countEl.textContent = `${count} popup đang mở`;
}

function setOpacityUi(value) {
  opacityInput.value = String(value);
  opacityValue.textContent = value + '%';
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();

  const username = usernameInput.value.trim();
  if (!username) {
    setStatus('error', 'Vui lòng nhập username hoặc Channel ID (ví dụ: @MinhSoora).');
    usernameInput.focus();
    return;
  }

  fetchBtn.disabled = true;
  setStatus('loading', 'Đang fetch chatbox...');

  try {
    const result = await window.api.fetchChatbox({
      username,
      width: parseInt(widthInput.value, 10),
      height: parseInt(heightInput.value, 10),
      alwaysOnTop: topInput.checked,
      opacity: parseInt(opacityInput.value, 10)
    });

    if (result.ok) {
      setStatus('success', `Đã mở chatbox của ${result.username}. Nếu chưa thấy chat, popup sẽ tự thử lại.`);
    } else {
      setStatus('error', result.error || 'Đã xảy ra lỗi không xác định.');
    }
  } catch (err) {
    setStatus('error', 'Không thể fetch chatbox. Vui lòng thử lại.');
  } finally {
    fetchBtn.disabled = false;
  }
});

opacityInput.addEventListener('input', () => {
  opacityValue.textContent = opacityInput.value + '%';
});
opacityInput.addEventListener('change', () => {
  window.api.saveSettings({ opacity: parseInt(opacityInput.value, 10) });
});

lowMemInput.addEventListener('change', () => {
  window.api.saveSettings({ lowMemory: lowMemInput.checked });
  setStatus('success', 'Đã lưu. Hãy đóng và mở lại ứng dụng để áp dụng.');
});

editCssBtn.addEventListener('click', async () => {
  const res = await window.api.openCustomCss();
  if (res && res.ok) {
    setStatus('success', 'Đã mở custom.css. Lưu file rồi mở popup mới để áp dụng.');
  } else {
    setStatus('error', 'Không mở được custom.css.');
  }
});

closeAllBtn.addEventListener('click', async () => {
  await window.api.closeAllPopups();
  setStatus('', '');
});

aboutBtn.addEventListener('click', () => window.api.showAbout());

window.api.onPopupCount(updateCount);
window.api.getPopupCount().then(updateCount);
window.api.getSettings().then((s) => {
  setOpacityUi(s.opacity);
  lowMemInput.checked = !!s.lowMemory;
});
window.api.onSettingsChanged((s) => setOpacityUi(s.opacity));
