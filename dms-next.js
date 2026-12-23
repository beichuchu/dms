const queue = document.querySelector('#event-queue');
const toast = document.querySelector('#toast');
const savedReviews = new Map();
const eventIds = {
  drowsy: 'EVT-20250916-143208',
  phone: 'EVT-20250916-142541',
  gaze: 'EVT-20250916-141916',
  belt: 'EVT-20250916-140652',
  distract: 'EVT-20250916-135803',
};
let toastTimer;

function notify(message) {
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('show'), 2400);
}

const eventDetails = {
  drowsy: { title: '持续闭眼', time: '14:32:08', driver: '周建国', vehicle: 'A-027 · 苏E·6K72P', location: 'G2 京沪高速 · 无锡段', speed: '86', level: '高风险', note: '检测到 2.1 秒' },
  phone: { title: '手持电话', time: '14:25:41', driver: '李海峰', vehicle: 'B-012 · 沪A·7M32X', location: '沪昆高速 · 嘉兴段', speed: '91', level: '高风险', note: '持续 8.4 秒' },
  gaze: { title: '视线偏离', time: '14:19:16', driver: '王晓东', vehicle: 'A-041 · 苏B·3F19Q', location: '常台高速 · 苏州段', speed: '74', level: '中风险', note: '检测到 3.7 秒' },
  belt: { title: '安全带提醒', time: '14:06:52', driver: '赵凯', vehicle: 'C-008 · 浙A·2P91K', location: '杭甬高速 · 绍兴段', speed: '62', level: '低风险', note: '未系安全带' },
  distract: { title: '短时分心', time: '13:58:03', driver: '陈志强', vehicle: 'B-016 · 沪C·1D68R', location: '沈海高速 · 昆山段', speed: '79', level: '中风险', note: '视线偏离 2.8 秒' },
};

queue.addEventListener('click', (event) => {
  const item = event.target.closest('.queue-item');
  if (!item) return;
  queue.querySelectorAll('.queue-item').forEach((button) => button.classList.toggle('selected', button === item));
  const data = eventDetails[item.dataset.event];
  item.dataset.eventId = eventIds[item.dataset.event];
  document.querySelector('.video-warning b').textContent = data.title;
  document.querySelector('.video-warning small').textContent = `${data.note} · ${data.time}`;
  document.querySelector('.context-title b').textContent = data.title;
  document.querySelector('.context-title small').textContent = `${data.time} · ${data.level}事件`;
  const context = document.querySelectorAll('.context-item b');
  context[0].textContent = data.location;
  context[1].innerHTML = `${data.speed} <small>km/h</small>`;
  context[2].textContent = data.driver;
  document.querySelector('.driver-name').innerHTML = `${data.driver} <small>· ${data.vehicle.split(' · ')[0].replace(' · ', '')}</small>`;
  const review = document.querySelector('#review-event');
  review.textContent = item.dataset.status === 'reviewed' ? '已复核' : '标记已复核';
  review.classList.toggle('done', item.dataset.status === 'reviewed');
  openReviewDrawer(item, data);
  renderSavedReview(savedReviews.get(item.dataset.eventId));
});

document.querySelectorAll('.queue-tab').forEach((tab) => tab.addEventListener('click', () => {
  document.querySelectorAll('.queue-tab').forEach((candidate) => candidate.classList.toggle('selected', candidate === tab));
  queue.querySelectorAll('.queue-item').forEach((item) => {
    const matches = tab.dataset.filter === 'all' || (tab.dataset.filter === 'high' && item.dataset.level === 'high') || (tab.dataset.filter === 'pending' && item.dataset.status === 'pending');
    item.hidden = !matches;
  });
}));

document.querySelector('#jump-event').addEventListener('click', () => {
  document.querySelector('.video-warning').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  notify('已定位到事件发生时刻');
});

const playButton = document.querySelector('#play-toggle');
playButton.addEventListener('click', () => {
  const playing = playButton.getAttribute('aria-label') === '暂停视频';
  playButton.setAttribute('aria-label', playing ? '播放视频' : '暂停视频');
  playButton.textContent = playing ? '▶' : 'Ⅱ';
  notify(playing ? '演示回放已暂停' : '演示回放继续播放');
});

document.querySelector('#speed-toggle').addEventListener('click', (event) => {
  const speeds = ['1×', '1.5×', '2×', '0.5×'];
  const index = speeds.indexOf(event.currentTarget.textContent);
  event.currentTarget.textContent = speeds[(index + 1) % speeds.length];
});

document.querySelector('#scrub-track').addEventListener('click', (event) => {
  const rect = event.currentTarget.getBoundingClientRect();
  const percent = Math.max(0, Math.min(100, ((event.clientX - rect.left) / rect.width) * 100));
  document.querySelector('.scrub-fill').style.width = `${percent}%`;
  document.querySelector('.scrub-thumb').style.left = `${percent}%`;
  document.querySelectorAll('.marker').forEach((marker) => marker.classList.toggle('passed', marker.offsetLeft / rect.width * 100 < percent));
});

const drawer = document.querySelector('#review-drawer');
const backdrop = document.querySelector('#drawer-backdrop');

function openReviewDrawer(item, data) {
  const evidence = {
    drowsy: ['2.1 秒', '0.36', '96%'],
    phone: ['8.4 秒', '—', '98%'],
    gaze: ['3.7 秒', '0.22', '91%'],
    belt: ['持续', '—', '94%'],
    distract: ['2.8 秒', '0.19', '89%'],
  }[item.dataset.event];
  const vehicle = data.vehicle.split(' · ');
  document.querySelector('#drawer-title').textContent = data.title;
  document.querySelector('#drawer-event-id').textContent = `EVT-20250916-${data.time.replaceAll(':', '')}`;
  document.querySelector('#drawer-time').textContent = `今天 ${data.time}`;
  document.querySelector('#drawer-severity').textContent = data.level;
  document.querySelector('#drawer-severity').className = `risk-tag ${item.dataset.level === 'high' ? 'critical-tag' : item.dataset.level === 'medium' ? 'medium-tag' : 'low-tag'}`;
  document.querySelector('#evidence-type').textContent = data.title;
  document.querySelector('#evidence-duration').textContent = evidence[0];
  document.querySelector('#evidence-ear').textContent = evidence[1];
  document.querySelector('#evidence-confidence').textContent = evidence[2];
  document.querySelector('#drawer-location').textContent = data.location;
  document.querySelector('#drawer-speed').textContent = data.speed;
  document.querySelector('#drawer-driver').textContent = data.driver;
  document.querySelector('#drawer-driver-avatar').textContent = data.driver.slice(0, 1);
  document.querySelector('#drawer-vehicle').textContent = `车辆 ${vehicle.join(' · ')}`;
  document.querySelector('.clip-alert').innerHTML = `<i></i>${data.title} · ${evidence[0]}`;
  const state = document.querySelector('.review-state');
  state.innerHTML = item.dataset.status === 'reviewed' ? '<i></i>已复核' : '<i></i>待复核';
  document.querySelector('#drawer-review').textContent = item.dataset.status === 'reviewed' ? '已复核' : '标记已复核';
  document.querySelector('#drawer-review').disabled = item.dataset.status === 'reviewed';
  document.querySelector('#drawer-review').classList.toggle('done', item.dataset.status === 'reviewed');
  document.querySelector('#history-count').textContent = item.dataset.status === 'reviewed' ? '3 条' : '2 条';
  renderSavedReview(savedReviews.get(item.dataset.eventId));
  drawer.classList.add('open');
  drawer.setAttribute('aria-hidden', 'false');
  backdrop.hidden = false;
  document.body.classList.add('drawer-open');
  document.querySelector('#drawer-review').focus();
}

function closeReviewDrawer() {
  const selectedItem = queue.querySelector('.queue-item.selected');
  if (selectedItem) selectedItem.focus();
  drawer.classList.remove('open');
  drawer.setAttribute('aria-hidden', 'true');
  backdrop.hidden = true;
  document.body.classList.remove('drawer-open');
}

function markReviewed() {
  const item = queue.querySelector('.queue-item.selected');
  if (!item || item.dataset.status === 'reviewed') return;
  const data = eventDetails[item.dataset.event];
  item.dataset.status = 'reviewed';
  item.querySelector('.risk-tag').textContent = '已复核';
  item.querySelector('.risk-tag').className = 'risk-tag low-tag';
  document.querySelector('#review-event').textContent = '已复核';
  document.querySelector('#review-event').classList.add('done');
  document.querySelector('.review-state').innerHTML = '<i></i>已复核';
  document.querySelector('#drawer-review').textContent = '已复核';
  document.querySelector('#drawer-review').classList.add('done');
  document.querySelector('#drawer-review').disabled = true;
  document.querySelector('#history-list').insertAdjacentHTML('beforeend', `<li><i class="history-dot blue-dot"></i><div><b>林管理员完成事件复核</b><small>14:35:12 · 处置状态：已确认</small></div></li>`);
  document.querySelector('#history-count').textContent = '3 条';
  notify(`已复核：${data.title}`);
}

document.querySelector('#drawer-close').addEventListener('click', closeReviewDrawer);
backdrop.addEventListener('click', closeReviewDrawer);
document.addEventListener('keydown', (event) => { if (event.key === 'Escape' && drawer.classList.contains('open')) closeReviewDrawer(); });
document.querySelector('#drawer-review').addEventListener('click', async () => {
  if (await saveReview()) closeReviewDrawer();
});
document.querySelector('#review-event').addEventListener('click', saveReview);
document.querySelector('#drawer-coach').addEventListener('click', () => {
  const item = queue.querySelector('.queue-item.selected');
  const data = item ? eventDetails[item.dataset.event] : null;
  if (!data) return;
  document.querySelector('#history-list').insertAdjacentHTML('beforeend', `<li><i class="history-dot blue-dot"></i><div><b>已为${data.driver}创建驾驶辅导</b><small>14:35:12 · 待驾驶员确认</small></div></li>`);
  document.querySelector('#history-count').textContent = `${document.querySelectorAll('#history-list li').length} 条`;
  notify(`已创建${data.driver}的驾驶辅导任务`);
});
document.querySelector('#clip-toggle').addEventListener('click', (event) => {
  const playing = event.currentTarget.dataset.playing !== 'true';
  event.currentTarget.dataset.playing = String(playing);
  event.currentTarget.textContent = playing ? 'Ⅱ 暂停' : '▶ 播放';
  notify(playing ? '事件片段播放中' : '事件片段已暂停');
});
document.querySelectorAll('.clip-views button').forEach((button) => button.addEventListener('click', () => {
  document.querySelectorAll('.clip-views button').forEach((view) => view.classList.toggle('active', view === button));
  document.querySelector('.clip-badge').textContent = `${button.textContent} · ${document.querySelector('#drawer-time').textContent.replace('今天 ', '')}`;
}));

function renderSavedReview(review) {
  const history = document.querySelector('#history-list');
  history.querySelector('[data-review-entry="true"]')?.remove();
  if (!review) return;
  const entry = document.createElement('li');
  entry.dataset.reviewEntry = 'true';
  const dot = document.createElement('i');
  dot.className = 'history-dot blue-dot';
  const content = document.createElement('div');
  const title = document.createElement('b');
  title.textContent = `${review.reviewedBy}完成事件复核`;
  const time = document.createElement('small');
  time.textContent = `${new Date(review.reviewedAt).toLocaleString('zh-CN')} · 状态：已确认`;
  content.append(title, time);
  entry.append(dot, content);
  history.append(entry);
  document.querySelector('#history-count').textContent = `${history.children.length} 条`;
}

function applySavedReview(review) {
  const item = [...queue.querySelectorAll('.queue-item')].find((candidate) => eventIds[candidate.dataset.event] === review.eventId);
  if (!item) return;
  item.dataset.eventId = review.eventId;
  item.dataset.status = 'reviewed';
  const badge = item.querySelector('.risk-tag');
  badge.textContent = '已复核';
  badge.className = 'risk-tag low-tag';
  if (item.classList.contains('selected')) {
    document.querySelector('#review-event').textContent = '已复核';
    document.querySelector('#review-event').classList.add('done');
    document.querySelector('.review-state').innerHTML = '<i></i>已复核';
    document.querySelector('#drawer-review').textContent = '已复核';
    document.querySelector('#drawer-review').disabled = true;
    document.querySelector('#drawer-review').classList.add('done');
    renderSavedReview(review);
  }
}

async function loadSavedReviews() {
  try {
    const response = await fetch('/api/dms/reviews', { headers: { accept: 'application/json' } });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const result = await response.json();
    for (const review of result.reviews ?? []) {
      savedReviews.set(review.eventId, review);
      applySavedReview(review);
    }
  } catch {
    notify('暂时无法读取后台复核记录');
  }
}

async function saveReview() {
  const item = queue.querySelector('.queue-item.selected');
  if (!item || item.dataset.status === 'reviewed') return false;
  const eventId = item.dataset.eventId || eventIds[item.dataset.event];
  const data = eventDetails[item.dataset.event];
  const drawerButton = document.querySelector('#drawer-review');
  const pageButton = document.querySelector('#review-event');
  drawerButton.disabled = true;
  pageButton.disabled = true;
  drawerButton.textContent = '正在保存…';
  pageButton.textContent = '正在保存…';
  try {
    const response = await fetch('/api/dms/reviews', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ eventId, reviewer: '林管理员' }),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || `HTTP ${response.status}`);
    savedReviews.set(eventId, result.review);
    applySavedReview(result.review);
    renderSavedReview(result.review);
    notify(`复核结果已保存：${data.title}`);
    return true;
  } catch (error) {
    drawerButton.disabled = false;
    pageButton.disabled = false;
    drawerButton.textContent = '标记已复核';
    pageButton.textContent = '标记已复核';
    notify(`保存失败：${error.message}`);
    return false;
  }
}

loadSavedReviews();
