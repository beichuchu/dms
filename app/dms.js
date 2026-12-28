const playbackButton = document.querySelector('#toggle-playback');
const playbackLabel = document.querySelector('#playback-label');
const frameRate = document.querySelector('#frame-rate');
const riskPanel = document.querySelector('#risk-panel');
const alertEvents = document.querySelector('#alert-events');
const riskTime = document.querySelector('#risk-time');

let isPlaying = true;
let elapsedSeconds = 0;
let riskAcknowledged = false;

function demoTime() {
  const start = (15 * 60 * 60) + (8 * 60) + 37 + elapsedSeconds;
  const hour = Math.floor(start / 3600) % 24;
  const minute = Math.floor((start % 3600) / 60);
  const second = start % 60;
  return [hour, minute, second].map((value) => String(value).padStart(2, '0')).join(':');
}

function updateTime() {
  const time = demoTime();
  riskTime.textContent = time;
  document.querySelectorAll('.event-time').forEach((element) => {
    if (element.dataset.live === 'true') element.textContent = time;
  });
}

playbackButton.addEventListener('click', () => {
  isPlaying = !isPlaying;
  playbackButton.textContent = isPlaying ? 'Ⅱ' : '▶';
  playbackButton.setAttribute('aria-label', isPlaying ? '暂停演示回放' : '继续演示回放');
  playbackButton.title = isPlaying ? '暂停演示回放' : '继续演示回放';
  playbackLabel.textContent = isPlaying ? '数据集回放 · 演示时间轴 10 帧/秒' : '演示回放已暂停';
  frameRate.textContent = isPlaying ? '29 ms' : '已暂停';
  document.querySelector('.live-dot').style.background = isPlaying ? '#69dfb5' : '#95a4b7';
});

document.querySelector('#acknowledge-risk').addEventListener('click', (event) => {
  if (riskAcknowledged) return;
  riskAcknowledged = true;
  riskPanel.classList.add('confirmed');
  document.querySelector('.risk-status').textContent = '已确认';
  document.querySelector('.risk-note').textContent = '已记录处置，请持续关注驾驶员状态。';
  event.currentTarget.textContent = '已记录';
  event.currentTarget.disabled = true;

  const row = document.createElement('div');
  row.className = 'event-row';
  const time = document.createElement('time');
  time.className = 'event-time';
  time.dataset.live = 'true';
  time.textContent = demoTime();
  const message = document.createElement('span');
  message.className = 'event-text';
  message.textContent = '处置 · 已确认困倦预警';
  row.append(time, message);
  alertEvents.prepend(row);
});

const detailsToggle = document.querySelector('#toggle-details');
const detailsGrid = document.querySelector('#details-grid');
detailsToggle.addEventListener('click', () => {
  const expanded = detailsToggle.getAttribute('aria-expanded') === 'true';
  detailsToggle.setAttribute('aria-expanded', String(!expanded));
  detailsGrid.hidden = expanded;
});

const apiDialog = document.querySelector('#api-dialog');
document.querySelector('#open-api-doc').addEventListener('click', () => apiDialog.showModal());
document.querySelector('#close-api-dialog').addEventListener('click', () => apiDialog.close());
apiDialog.addEventListener('click', (event) => {
  if (event.target === apiDialog) apiDialog.close();
});

setInterval(() => {
  if (!isPlaying) return;
  elapsedSeconds += 1;
  updateTime();
}, 1000);
