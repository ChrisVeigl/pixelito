// Shared UI logic. The same file is served by the firmware at /app.js (embedded
// at build time) and used by the WebSerial copy of the page in this folder.
const grid = document.querySelector('#grid');
const scene = document.querySelector('#scene');
const sceneValue = document.querySelector('#sceneValue');
const sceneType = document.querySelector('#sceneType');
const text = document.querySelector('#text');
const exportScenes = document.querySelector('#exportScenes');
const sceneFile = document.querySelector('#sceneFile');
const brightness = document.querySelector('#brightness');
const brightnessValue = document.querySelector('#brightnessValue');
const frame = document.querySelector('#frame');
const frameValue = document.querySelector('#frameValue');
const delay = document.querySelector('#delay');
const delayValue = document.querySelector('#delayValue');
const duration = document.querySelector('#duration');
const durationValue = document.querySelector('#durationValue');
const status = document.querySelector('#status');
const testButton = document.querySelector('#testScene');
const addSceneButton = document.querySelector('#addScene');
const addFrameButton = document.querySelector('#addFrame');
const copyPasteSceneButton = document.querySelector('#copyPasteScene');
const copyPasteFrameButton = document.querySelector('#copyPasteFrame');
const previousFrameButton = document.querySelector('#previousFrame');
const nextFrameButton = document.querySelector('#nextFrame');
const paletteElement = document.querySelector('#palette');
const saveDialog = document.querySelector('#saveDialog');
const saveProgress = document.querySelector('#saveProgress');
const saveProgressText = document.querySelector('#saveProgressText');
const connectUsbButton = document.querySelector('#connectUsb');
const panelLockButton = document.querySelector('#panelLock');
const panelLockClosed = document.querySelector('#panelLockClosed');
const panelLockOpen = document.querySelector('#panelLockOpen');
const wifiLockDialog = document.querySelector('#wifiLockDialog');
const isPanelPage = location.hostname === '192.168.4.1';
// On the website, browser-panel.js answers the requests while no panel is
// connected (it sets browserPanel). The firmware does not contain that file.
let browserPanel = null;
const browserPanelReady = isPanelPage ? null : new Promise(resolve => {
  const script = document.createElement('script');
  script.src = 'browser-panel.js';
  script.onload = script.onerror = resolve;
  document.head.append(script);
});
function browserNote() { return browserPanel && !usbConnected ? ' in this browser' : ''; }
const minDelayMs = 10;
const maxDelayMs = 2000;
const delaySliderSteps = 1000;
// Must match kMaxScenes / kMaxFrames in src/panel_config.h.
const maxScenes = 32;
const maxFrames = 32;
// 'animation' and 'fade' (frames cross-fade into each other) have editable frames; 'text' scrolls.
const sceneTypes = ['animation', 'text', 'fade'];
function hasFrames(sceneData) { return sceneData.type !== 'text'; }
// Must match the duration constants in src/panel_config.h.
const minDurationSeconds = 1;
const maxDurationSeconds = 300;
const defaultDurationSeconds = 10;
// The ends of the range are special: the smallest value plays an animation
// exactly once, the largest repeats it endlessly.
function durationLabel(seconds) {
  if (seconds <= minDurationSeconds) return '1 time';
  if (seconds >= maxDurationSeconds) return 'loop';
  return `${seconds} s`;
}
// The slider moves along an exponential curve, like the delay: small steps at
// first, larger ones later. Repeated values at the flat start are dropped, so
// every slider position is a distinct whole number of seconds.
const durationCurveSteps = 60;
const durationSteps = [...new Set(Array.from({ length: durationCurveSteps + 1 },
  (_, step) => Math.round(minDurationSeconds * Math.pow(maxDurationSeconds / minDurationSeconds, step / durationCurveSteps))))];
function durationToSlider(seconds) {
  let best = 0;
  durationSteps.forEach((value, index) => { if (Math.abs(value - seconds) < Math.abs(durationSteps[best] - seconds)) best = index; });
  return best;
}
function sliderToDuration(sliderValue) {
  return durationSteps[Math.max(0, Math.min(durationSteps.length - 1, Number(sliderValue)))];
}
// Must match kMaxTextBytes in src/panel_config.h (UTF-8 bytes per scrolltext).
const maxTextBytes = 6000;
// Long texts are uploaded in pieces so no single request line gets oversized.
const textChunkCharacters = 128;
const defaultRequestTimeoutMs = 5000;
const slowRequestTimeoutMs = 30000;
// A save is quick on the panel; a commit that stays silent for this long has
// most likely lost its response, so the stored scenes are checked instead.
const commitTimeoutMs = 10000;
let selected = 0;
function emptyScene() {
  return { type: 'animation', frames: [Array(64).fill('#000000')], brightness: 100, delay: 500, duration: defaultDurationSeconds, color: '#ffffff', text: '' };
}
let scenes = [emptyScene()];
let currentScene = 0;
let currentFrame = 0;
let textOffset = 0;
let testToken = 0;
let testActive = false;
let testStartRequest = null;
// Settings the running test has (null while none runs), see updateTestSettings().
let testSettings = null;
let testSettingsBusy = false;
// Clipboards for the Copy/Paste buttons (deep copies, independent of later edits).
// A button copies while its clipboard is empty and pastes (emptying it again) otherwise.
let copiedScene = null;
let copiedFrame = null;
let frameController = null;
let paintingPointerId = null;
let paintingChanged = false;
let suppressNextClick = false;
let longPressTimer = null;
let longPressActive = false;
let scrollGestureChanged = false;
let paintingIndex = -1;
let scrollStartX = 0;
let scrollStartY = 0;
let scrollHint = null;
let paintingPreviewTimer = null;
let paintingPreviewPending = false;

// Keep a small scroll buffer above the editor to avoid pull-to-refresh.
const topScrollGuard = 16;
const useTopScrollGuard = navigator.maxTouchPoints > 0 || matchMedia('(pointer: coarse)').matches;
function keepScrollBuffer() {
  if (useTopScrollGuard && window.scrollY < topScrollGuard) window.scrollTo(window.scrollX, topScrollGuard);
}
if (useTopScrollGuard) {
  document.documentElement.classList.add('touch-scroll-guard');
  window.addEventListener('scroll', keepScrollBuffer, { passive: true });
  window.addEventListener('load', keepScrollBuffer);
  window.addEventListener('pageshow', keepScrollBuffer);
  keepScrollBuffer();
}

const touchTooltip = document.querySelector('#touchTooltip');
let tooltipHideTimer = null;
function hideTouchTooltip() {
  clearTimeout(tooltipHideTimer);
  touchTooltip.hidden = true;
}
document.addEventListener('scroll', hideTouchTooltip, true);
document.querySelectorAll('button.icon-button').forEach(button => {
  let press = null;
  let suppressClick = false;
  let suppressTimer = null;
  button.addEventListener('pointerdown', event => {
    if (event.pointerType !== 'touch' || !event.isPrimary || button.disabled) return;
    hideTouchTooltip();
    clearTimeout(suppressTimer);
    suppressClick = false;
    if (press) clearTimeout(press.timer);
    press = { id: event.pointerId, x: event.clientX, y: event.clientY, shown: false };
    press.timer = setTimeout(() => {
      if (!button.title) return;
      press.shown = true;
      touchTooltip.textContent = button.title;
      touchTooltip.hidden = false;
      const target = button.getBoundingClientRect();
      const tip = touchTooltip.getBoundingClientRect();
      touchTooltip.style.left = `${Math.max(8, Math.min(window.innerWidth - tip.width - 8, target.left + (target.width - tip.width) / 2))}px`;
      touchTooltip.style.top = `${target.top >= tip.height + 8 ? target.top - tip.height - 4 : target.bottom + 4}px`;
    }, 500);
  });
  button.addEventListener('pointermove', event => {
    if (press && event.pointerId === press.id && Math.hypot(event.clientX - press.x, event.clientY - press.y) > 10) {
      clearTimeout(press.timer);
      if (!press.shown) press = null;
    }
  });
  const endPress = event => {
    if (!press || event.pointerId !== press.id) return;
    clearTimeout(press.timer);
    if (press.shown && event.type === 'pointerup') {
      suppressClick = true;
      suppressTimer = setTimeout(() => { suppressClick = false; }, 900);
      tooltipHideTimer = setTimeout(hideTouchTooltip, 2500);
    } else if (press.shown) {
      hideTouchTooltip();
    }
    press = null;
  };
  button.addEventListener('pointerup', endPress);
  button.addEventListener('pointercancel', endPress);
  button.addEventListener('contextmenu', event => {
    if (press || event.pointerType === 'touch') event.preventDefault();
  });
  button.addEventListener('click', event => {
    if (suppressClick && event.detail !== 0) {
      event.preventDefault();
      event.stopImmediatePropagation();
      suppressClick = false;
      clearTimeout(suppressTimer);
    }
  }, true);
});

function delayToSlider(delayMs) {
  return Math.round(Math.log(delayMs / minDelayMs) / Math.log(maxDelayMs / minDelayMs) * delaySliderSteps);
}
function sliderToDelay(sliderValue) {
  const logarithmicDelay = minDelayMs * Math.pow(maxDelayMs / minDelayMs, Number(sliderValue) / delaySliderSteps);
  const precision = logarithmicDelay < 100 ? 1 : 5;
  return Math.max(minDelayMs, Math.min(maxDelayMs, Math.round(logarithmicDelay / precision) * precision));
}

// WebSerial transport: lets the html/ replica page talk to the ESP32 over USB
// instead of Wi-Fi. It stays dormant when Connect USB is not available. Protocol:
// send "GET <path>\n", read one response
// line "@@<status> <body>"; any other line is firmware log output and is ignored.
let usbConnected = false;
let panelLocked = null;
let serialPort = null;
let serialWriter = null;
let serialReader = null;
let serialReadTask = null;
let serialPipeController = null;
let serialOpenTask = null;
let serialPortOpened = false;
let serialClosing = null;
let serialConnecting = false;
let serialGeneration = 0;
let serialSynchronizing = false;
let serialLineBuffer = '';
let serialScanIndex = 0;
const pendingSerialRequests = [];

function handleSerialLine(line) {
  if (!line.startsWith('@@')) return;
  const spaceIndex = line.indexOf(' ');
  const header = line.slice(2, spaceIndex < 0 ? line.length : spaceIndex);
  const [codeText, idText] = header.split('#');
  const code = Number(codeText);
  const body = spaceIndex < 0 ? '' : line.slice(spaceIndex + 1);
  // Every request carries an id that the panel echoes, so a lost or late
  // response can never be mistaken for the response to a different request.
  // Responses without an id (the panel could not parse the request) go to the oldest waiting request.
  if (idText === undefined && serialSynchronizing) return;
  let index = idText === undefined ? pendingSerialRequests.findIndex(entry => !entry.expired) : pendingSerialRequests.findIndex(entry => entry.id === Number(idText));
  if (index < 0) return;
  const pending = pendingSerialRequests[index];
  // Requests older than the answered one are never answered anymore.
  for (const stale of pendingSerialRequests.splice(0, index + 1)) {
    if (stale === pending || stale.expired) continue;
    clearTimeout(stale.timeout);
    stale.expired = true;
    stale.reject(new Error(`no response to ${stale.path.split('?')[0]}`));
  }
  if (pending.expired) return;
  clearTimeout(pending.timeout);
  if (code >= 200 && code < 300) pending.resolve(body); else pending.reject(new Error(body || 'request failed'));
}
function rejectPendingSerialRequests(message) {
  for (const pending of pendingSerialRequests.splice(0)) {
    clearTimeout(pending.timeout);
    if (!pending.expired) pending.reject(new Error(message));
  }
}
function usbConnectionLost(error) {
  if (error) console.warn('USB connection lost:', error);
  void disconnectUsb('USB connection lost.');
}
async function readSerialLoop(port) {
  const decoder = new TextDecoderStream();
  const pipeController = new AbortController();
  serialPipeController = pipeController;
  const readableClosed = port.readable.pipeTo(decoder.writable, { signal: pipeController.signal }).catch(error => {
    if (!pipeController.signal.aborted && usbConnected && serialPort === port) {
      usbConnectionLost(error);
    }
  });
  const reader = decoder.readable.getReader();
  serialReader = reader;
  try {
    while (usbConnected && serialPort === port) {
      const { value, done } = await reader.read();
      if (done) break;
      serialLineBuffer += value;
      // Only scan the newly received data; a response can be hundreds of KB.
      let newlineIndex;
      while ((newlineIndex = serialLineBuffer.indexOf('\n', serialScanIndex)) >= 0) {
        handleSerialLine(serialLineBuffer.slice(0, newlineIndex).replace(/\r$/, ''));
        serialLineBuffer = serialLineBuffer.slice(newlineIndex + 1);
        serialScanIndex = 0;
      }
      serialScanIndex = serialLineBuffer.length;
    }
  } catch (error) {
    if (usbConnected && serialPort === port) {
      usbConnectionLost(error);
    }
  } finally {
    serialReader = null;
    reader.releaseLock();
    if (usbConnected && serialPort === port) usbConnectionLost();
    await readableClosed;
  }
}
function disconnectUsb(message = 'USB disconnected') {
  if (serialClosing) return serialClosing;
  ++serialGeneration;
  usbConnected = false;
  serialSynchronizing = false;
  panelLocked = null;
  panelLockButton.hidden = true;
  panelLockButton.disabled = true;
  rejectPendingSerialRequests('USB disconnected');
  connectUsbButton.textContent = 'Connect USB';
  connectUsbButton.classList.remove('active');
  connectUsbButton.disabled = true;
  status.textContent = message;
  const port = serialPort;
  const reader = serialReader;
  const readTask = serialReadTask;
  const writer = serialWriter;
  const openTask = serialOpenTask;
  const cancelTask = reader && serialReader === reader
    ? reader.cancel().then(() => null, error => error)
    : null;
  if (serialPipeController) serialPipeController.abort();
  serialPipeController = null;
  serialClosing = (async () => {
    let cleanupError = null;
    if (openTask) {
      try {
        await openTask;
        serialPortOpened = true;
      } catch (error) {
        // The connection attempt reports its own open error.
      }
    }
    if (cancelTask) {
      cleanupError = await cancelTask;
    }
    if (readTask) {
      try {
        await readTask;
      } catch (error) {
        cleanupError = error;
      }
    }
    if (writer) {
      try {
        writer.releaseLock();
      } catch (error) {
        cleanupError = error;
      }
      if (serialWriter === writer) serialWriter = null;
    }
    try {
      if (port && serialPortOpened) await port.close();
      serialPortOpened = false;
      if (serialPort === port) serialPort = null;
    } catch (error) {
      cleanupError = error;
    }
    serialReadTask = null;
    serialOpenTask = null;
    if (cleanupError) {
      console.warn('USB cleanup failed:', cleanupError);
      if (message !== 'USB connection lost.') {
        status.textContent = `${message}; USB cleanup failed: ${cleanupError.message}`;
      }
    }
  })().finally(() => {
    serialClosing = null;
    connectUsbButton.disabled = false;
  });
  return serialClosing;
}
async function connectUsb() {
  if (serialConnecting || serialClosing) return;
  if (usbConnected) {
    await disconnectUsb();
    return;
  }
  if (!('serial' in navigator)) {
    status.textContent = 'WebSerial is not supported in this browser';
    return;
  }
  if (serialPort) {
    await disconnectUsb();
    if (serialPort) return;
  }
  serialConnecting = true;
  connectUsbButton.disabled = true;
  const generation = ++serialGeneration;
  try {
    const port = await navigator.serial.requestPort({ filters: [{ usbVendorId: 0x303a }] });
    if (generation !== serialGeneration) return;
    serialPort = port;
    serialOpenTask = port.open({ baudRate: 115200 });
    await serialOpenTask;
    serialPortOpened = true;
    if (generation !== serialGeneration) return;
    await port.setSignals({ dataTerminalReady: true, requestToSend: true });
    if (generation !== serialGeneration) return;
    serialWriter = port.writable.getWriter();
    serialWriter.closed.catch(error => {
      if (usbConnected && serialPort === port) usbConnectionLost(error);
    });
    serialLineBuffer = '';
    serialScanIndex = 0;
    cancelTest(); // a test running in the browser
    usbConnected = true;
    connectUsbButton.textContent = 'USB connected';
    connectUsbButton.classList.add('active');
    status.textContent = 'Connected over USB';
    serialReadTask = readSerialLoop(port);
    let synchronized = false;
    try {
      serialSynchronizing = true;
      let lockState;
      for (let attempt = 0; attempt < 2; ++attempt) {
        await serialWriter.write(new TextEncoder().encode('\x18\n'));
        try {
          lockState = await serialRequest('/api/lock');
          break;
        } catch (error) {
          if (attempt || error.message !== 'unsupported method') throw error;
        }
      }
      try {
        await serialRequest('/api/usb/connected');
      } catch (error) {
        if (usbConnected && serialPort === port) status.textContent = `Could not signal USB connection: ${error.message}`;
      }
      updatePanelLock(lockState);
      synchronized = true;
    } catch (error) {
      if (usbConnected && serialPort === port) status.textContent = `Could not read panel lock: ${error.message}`;
    } finally {
      serialSynchronizing = false;
    }
    if (!synchronized || !usbConnected || serialPort !== port) return;
    serialRequest('/api/scenes', slowRequestTimeoutMs).then(data => {
      if (!usbConnected || serialPort !== port) return;
      scenes = data.scenes.map(sceneData => ({ ...sceneData, frames: sceneData.frames.map(decodeFrame) }));
      currentScene = 0;
      currentFrame = 0;
      textOffset = 0;
      draw();
    }).catch(error => {
      if (usbConnected && serialPort === port) status.textContent = `USB request failed: ${error.message}`;
    });
  } catch (error) {
    if (generation === serialGeneration) await disconnectUsb(`Could not connect: ${error.message}`);
  } finally {
    serialConnecting = false;
    if (!serialClosing) connectUsbButton.disabled = false;
  }
}
let serialRequestId = 0;
function serialRequest(path, timeoutMs = defaultRequestTimeoutMs) {
  if (!usbConnected || !serialWriter) return Promise.reject(new Error('USB not connected'));
  return new Promise((resolve, reject) => {
    const id = ++serialRequestId;
    const pending = { id, path, resolve, reject, timeout: 0, expired: false };
    pending.timeout = setTimeout(() => {
      pending.expired = true;
      const index = pendingSerialRequests.indexOf(pending);
      if (index >= 0) pendingSerialRequests.splice(index, 1);
      reject(new Error(`no response to ${path.split('?')[0]}`));
    }, timeoutMs);
    pendingSerialRequests.push(pending);
    const line = `GET ${path}${path.includes('?') ? '&' : '?'}_id=${id}\n`;
    serialWriter.write(new TextEncoder().encode(line)).catch(error => {
      clearTimeout(pending.timeout);
      pending.expired = true;
      const index = pendingSerialRequests.indexOf(pending);
      if (index >= 0) pendingSerialRequests.splice(index, 1);
      reject(error);
    });
  }).then(body => parseJson(body, path));
}
function parseJson(text, path) {
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error(`invalid response to ${path.split('?')[0]}: "${text.slice(0, 60)}"`);
  }
}
if (connectUsbButton) connectUsbButton.addEventListener('click', connectUsb);
if ('serial' in navigator) {
  navigator.serial.addEventListener('disconnect', event => {
    if (event.target === serialPort) usbConnectionLost();
  });
}

function updatePanelLock(data) {
  if (!usbConnected && !isPanelPage) return;
  if (typeof data.locked !== 'boolean' ||
      (data.chainBlocked !== undefined && typeof data.chainBlocked !== 'boolean')) throw new Error('invalid lock state');
  panelLocked = data.locked;
  panelLockClosed.toggleAttribute('hidden', !panelLocked);
  panelLockOpen.toggleAttribute('hidden', panelLocked);
  panelLockButton.title = data.chainBlocked ? 'Hotspot disabled while linked to a right panel; restart to unlink'
    : isPanelPage && panelLocked ? 'Hotspot disabled until restart or USB unlock'
    : panelLocked ? 'Unlock panel (enable Wi-Fi hotspot)'
    : isPanelPage ? 'Disable Wi-Fi hotspot until restart' : 'Lock panel (disable Wi-Fi hotspot)';
  panelLockButton.setAttribute('aria-label', panelLockButton.title);
  panelLockButton.hidden = false;
  panelLockButton.disabled = Boolean(data.chainBlocked) || (isPanelPage && panelLocked);
}

let refreshingPanelLock = false;
async function refreshPanelLock() {
  if (!usbConnected || serialSynchronizing || panelLockButton.hidden || panelLockButton.disabled || refreshingPanelLock) return;
  const generation = serialGeneration;
  refreshingPanelLock = true;
  try {
    const data = await serialRequest('/api/lock');
    if (usbConnected && generation === serialGeneration && !panelLockButton.disabled) updatePanelLock(data);
  } catch (error) {
    if (usbConnected && generation === serialGeneration) status.textContent = `Could not read panel lock: ${error.message}`;
  } finally {
    refreshingPanelLock = false;
  }
}
setInterval(refreshPanelLock, 2000);

async function changePanelLock() {
  if ((!usbConnected && !isPanelPage) || panelLocked === null) return;
  const overUsb = usbConnected;
  panelLockButton.disabled = true;
  try {
    const data = await request(`/api/lock?value=${panelLocked ? 0 : 1}`);
    updatePanelLock(data);
    status.textContent = data.chainBlocked ? 'Wi-Fi hotspot disabled while linked to a right panel.'
      : data.locked && !overUsb ? 'Wi-Fi hotspot disabled until restart or USB unlock.'
      : data.locked ? 'Panel locked: Wi-Fi hotspot disabled' : 'Panel unlocked: Wi-Fi hotspot enabled';
  } catch (error) {
    if (overUsb && !usbConnected) return;
    status.textContent = `Could not change panel lock: ${error.message}`;
    if (!overUsb) {
      status.textContent += '; the hotspot may have turned off. Restart the panel or unlock over USB.';
      panelLocked = null;
      panelLockButton.disabled = true;
      return;
    }
    try {
      updatePanelLock(await serialRequest('/api/lock'));
    } catch (readError) {
      if (!usbConnected) return;
      panelLocked = null;
      panelLockButton.hidden = true;
      status.textContent += `; could not read lock state: ${readError.message}`;
    }
  }
}
panelLockButton.addEventListener('click', () => {
  if ((!usbConnected && !isPanelPage) || panelLocked === null) return;
  if (!usbConnected && !panelLocked) {
    wifiLockDialog.showModal();
  } else {
    void changePanelLock();
  }
});
document.querySelector('#wifiLockCancel').addEventListener('click', () => wifiLockDialog.close());
document.querySelector('#wifiLockConfirm').addEventListener('click', () => {
  wifiLockDialog.close();
  if (!usbConnected && isPanelPage && panelLocked === false) void changePanelLock();
});

function colorsToHex(values) { return values.map(value => value.slice(1)).join(''); }
function decodeFrame(encoded) {
  return Array.from({ length: 64 }, (_, index) => `#${encoded.slice(index * 6, index * 6 + 6)}`);
}
const glyphs = {
  '0':[0x3e,0x51,0x49,0x45,0x3e], '1':[0x00,0x42,0x7f,0x40,0x00],
  '2':[0x42,0x61,0x51,0x49,0x46], '3':[0x21,0x41,0x45,0x4b,0x31],
  '4':[0x18,0x14,0x12,0x7f,0x10], '5':[0x27,0x45,0x45,0x45,0x39],
  '6':[0x3c,0x4a,0x49,0x49,0x30], '7':[0x01,0x71,0x09,0x05,0x03],
  '8':[0x36,0x49,0x49,0x49,0x36], '9':[0x06,0x49,0x49,0x29,0x1e],
  A:[0x7e,0x11,0x11,0x11,0x7e], B:[0x7f,0x49,0x49,0x49,0x36],
  C:[0x3e,0x41,0x41,0x41,0x22], D:[0x7f,0x41,0x41,0x22,0x1c],
  E:[0x7f,0x49,0x49,0x49,0x41], F:[0x7f,0x09,0x09,0x09,0x01],
  G:[0x3e,0x41,0x49,0x49,0x7a], H:[0x7f,0x08,0x08,0x08,0x7f],
  I:[0x00,0x41,0x7f,0x41,0x00], J:[0x20,0x40,0x41,0x3f,0x01],
  K:[0x7f,0x08,0x14,0x22,0x41], L:[0x7f,0x40,0x40,0x40,0x40],
  M:[0x7f,0x02,0x0c,0x02,0x7f], N:[0x7f,0x04,0x08,0x10,0x7f],
  O:[0x3e,0x41,0x41,0x41,0x3e], P:[0x7f,0x09,0x09,0x09,0x06],
  Q:[0x3e,0x41,0x51,0x21,0x5e], R:[0x7f,0x09,0x19,0x29,0x46],
  S:[0x46,0x49,0x49,0x49,0x31], T:[0x01,0x01,0x7f,0x01,0x01],
  U:[0x3f,0x40,0x40,0x40,0x3f], V:[0x1f,0x20,0x40,0x20,0x1f],
  W:[0x3f,0x40,0x38,0x40,0x3f], X:[0x63,0x14,0x08,0x14,0x63],
  Y:[0x07,0x08,0x70,0x08,0x07], Z:[0x61,0x51,0x49,0x45,0x43],
  '!':[0x00,0x00,0x5f,0x00,0x00], '?':[0x02,0x01,0x51,0x09,0x06],
  '&':[0x36,0x49,0x55,0x22,0x50], '.':[0x00,0x60,0x60,0x00,0x00],
  ',':[0x00,0x50,0x30,0x00,0x00], 'ö':[0x3c,0xc2,0x42,0xc2,0x3c],
  'ä':[0x7c,0x92,0x12,0x92,0x7c], 'ü':[0x3e,0xc0,0x40,0xc0,0x3e],
  'ß':[0x7e,0x01,0x49,0x4e,0x30], '+':[0x08,0x08,0x3e,0x08,0x08],
  '*':[0x14,0x08,0x3e,0x08,0x14], '-':[0x08,0x08,0x08,0x08,0x08],
  '"':[0x00,0x07,0x00,0x07,0x00], '#':[0x14,0x7f,0x14,0x7f,0x14],
  '$':[0x24,0x2a,0x7f,0x2a,0x12], '%':[0x23,0x13,0x08,0x64,0x62],
  "'":[0x00,0x05,0x03,0x00,0x00], '(':[0x00,0x1c,0x22,0x41,0x00],
  ')':[0x00,0x41,0x22,0x1c,0x00], '/':[0x20,0x10,0x08,0x04,0x02],
  ' ':[0,0,0,0,0]
};
const uppercaseUmlauts = { 'Ö': 'ö', 'Ä': 'ä', 'Ü': 'ü' };
function normalizedText(value) {
  return Array.from(value, character => (character >= 'a' && character <= 'z') ? character.toUpperCase() : (uppercaseUmlauts[character] || character));
}
function utf8Length(value) {
  return new TextEncoder().encode(value).length;
}
// Cuts the text to the firmware's byte limit without splitting a character.
function limitTextBytes(value) {
  if (utf8Length(value) <= maxTextBytes) return value;
  let bytes = 0;
  let limited = '';
  for (const character of value) {
    bytes += utf8Length(character);
    if (bytes > maxTextBytes) break;
    limited += character;
  }
  return limited;
}
function textColors(sceneData, offset) {
  const output = Array(64).fill('#000000');
  const message = normalizedText(sceneData.text);
  for (let column = 0; column < 8; column += 1) {
    const source = offset + column;
    const glyph = glyphs[message[Math.floor(source / 6)]] || glyphs[' '];
    const glyphColumn = source % 6;
    // Bits 0..6 are rows 1..7; bit 7 is row 0 (umlaut dots). Keep in sync with kFont in src/text_renderer.cpp.
    for (let bit = 0; bit < 8; bit += 1) {
      if (glyphColumn < 5 && (glyph[glyphColumn] & (1 << bit)) !== 0) output[((bit + 1) % 8) * 8 + column] = sceneData.color;
    }
  }
  return output;
}
function activeColors() {
  const sceneData = scenes[currentScene];
  return sceneData.type === 'text' ? textColors(sceneData, textOffset) : sceneData.frames[currentFrame];
}
// Ends a running scene test in the UI and drops requests still in flight; the
// panel itself is stopped by the next live frame or an explicit /api/stop.
function setTestActive(active) {
  testActive = active;
  testButton.classList.toggle('active', active);
  testButton.title = active ? 'Stop scene test' : 'Test scene';
  testButton.setAttribute('aria-label', testButton.title);
  testButton.setAttribute('aria-pressed', String(active));
  testButton.querySelector('.play-icon').toggleAttribute('hidden', active);
  testButton.querySelector('.stop-icon').toggleAttribute('hidden', !active);
}
function cancelTest() {
  testToken += 1;
  testSettings = null;
  if (frameController) frameController.abort();
  if (browserPanel) browserPanel.stop();
  setTestActive(false);
}
function normalizeImportedScenes(value) {
  const imported = Array.isArray(value) ? value : value && value.scenes;
  if (!Array.isArray(imported) || imported.length < 1 || imported.length > maxScenes) throw new Error(`scene count must be between 1 and ${maxScenes}`);
  return imported.map(sceneData => {
    if (!sceneData || !sceneTypes.includes(sceneData.type)) throw new Error('invalid scene type');
    const frames = Array.isArray(sceneData.frames) ? sceneData.frames : [];
    if (hasFrames(sceneData) && (frames.length < 1 || frames.length > maxFrames)) throw new Error('invalid animation frame count');
    const normalizedFrames = frames.map(frameData => {
      if (!Array.isArray(frameData) || frameData.length !== 64 || frameData.some(value => !/^#[0-9a-f]{6}$/i.test(value))) throw new Error('invalid frame data');
      return frameData.map(value => value.toLowerCase());
    });
    const delayValue = Number(sceneData.delay);
    if (!Number.isInteger(delayValue) || delayValue < 10 || delayValue > 2000 || (delayValue >= 100 && delayValue % 5 !== 0)) throw new Error('invalid delay');
    const brightnessValue = Number(sceneData.brightness);
    if (!Number.isInteger(brightnessValue) || brightnessValue < 0 || brightnessValue > 100) throw new Error('invalid brightness');
    // Files from older versions stored a repeat count; convert it to the time it took
    // (never the special "once" and "loop" values at the ends of the range).
    const legacyRepeats = Number(sceneData.repeat || 1);
    const durationSeconds = sceneData.duration !== undefined ? Number(sceneData.duration)
      : sceneData.type === 'text' ? defaultDurationSeconds
      : Math.max(minDurationSeconds + 1, Math.min(maxDurationSeconds - 1, Math.round(legacyRepeats * Math.max(1, frames.length) * delayValue / 1000)));
    if (!Number.isInteger(durationSeconds) || durationSeconds < minDurationSeconds || durationSeconds > maxDurationSeconds) throw new Error('invalid duration');
    if (typeof sceneData.text !== 'string' || utf8Length(sceneData.text) > maxTextBytes || typeof sceneData.color !== 'string' || !/^#[0-9a-f]{6}$/i.test(sceneData.color)) throw new Error('invalid text or color data');
    return {
      type: sceneData.type,
      frames: normalizedFrames,
      brightness: brightnessValue,
      delay: delayValue,
      duration: durationSeconds,
      color: sceneData.color.toLowerCase(),
      text: sceneData.text
    };
  });
}
exportScenes.addEventListener('click', () => {
  const payload = JSON.stringify({ version: 1, scenes }, null, 2);
  let url;
  let link;
  try {
    url = URL.createObjectURL(new Blob([payload], { type: 'application/json' }));
    link = document.createElement('a');
    link.href = url;
    link.download = 'pixelito-scenes.json';
    link.hidden = true;
    document.body.append(link);
    link.click();
    setTimeout(() => {
      link.remove();
      URL.revokeObjectURL(url);
    }, 60000);
  } catch (error) {
    if (link) link.remove();
    if (url) URL.revokeObjectURL(url);
    status.textContent = `Could not download scenes: ${error.message}`;
  }
});
function applyImportedScenes(imported, message) {
  cancelTest();
  scenes = imported;
  currentScene = 0;
  currentFrame = 0;
  textOffset = 0;
  draw();
  sendCurrentFrame();
  status.textContent = message;
}
sceneFile.addEventListener('change', async () => {
  const file = sceneFile.files[0];
  if (!file) return;
  try {
    const contents = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error || new Error('file could not be read'));
      reader.onabort = () => reject(new Error('file reading was cancelled'));
      reader.readAsText(file, 'UTF-8');
    });
    applyImportedScenes(normalizeImportedScenes(JSON.parse(contents)), 'Scenes loaded');
  } catch (error) {
    status.textContent = `Could not load scenes: ${error.message}`;
  } finally {
    sceneFile.value = '';
  }
});
function setPixelColor(index) {
  cancelTest();
  const sceneData = scenes[currentScene];
  if (!hasFrames(sceneData)) return;
  sceneData.frames[currentFrame][index] = sceneData.color;
  draw();
  sendCurrentFrame();
}
function paintPixel(index) {
  const sceneData = scenes[currentScene];
  if (!hasFrames(sceneData)) return false;
  const frameData = sceneData.frames[currentFrame];
  const nextColor = sceneData.color;
  if (frameData[index] === nextColor) return false;
  frameData[index] = nextColor;
  const button = grid.children[index];
  if (button) {
    button.style.backgroundColor = nextColor;
    button.setAttribute('aria-pressed', nextColor !== '#000000');
  }
  paintingChanged = true;
  return true;
}
function previewPainting() {
  paintingPreviewPending = true;
  if (paintingPreviewTimer !== null) return;
  sendCurrentFrame();
  paintingPreviewPending = false;
  paintingPreviewTimer = setTimeout(function flushPaintingPreview() {
    if (paintingPreviewPending) {
      sendCurrentFrame();
      paintingPreviewPending = false;
      paintingPreviewTimer = setTimeout(flushPaintingPreview, 80);
    } else {
      paintingPreviewTimer = null;
    }
  }, 80);
}
function shiftCurrentFrame(rowStep, columnStep, focusGrid = false) {
  const sourceFrame = scenes[currentScene].frames[currentFrame];
  const shifted = Array(64).fill('#000000');
  for (let sourceRow = 0; sourceRow < 8; sourceRow += 1) {
    for (let sourceColumn = 0; sourceColumn < 8; sourceColumn += 1) {
      const targetRow = (sourceRow + rowStep + 8) % 8;
      const targetColumn = (sourceColumn + columnStep + 8) % 8;
      shifted[targetRow * 8 + targetColumn] = sourceFrame[sourceRow * 8 + sourceColumn];
    }
  }
  scenes[currentScene].frames[currentFrame] = shifted;
  draw(focusGrid);
  if (scrollHint) grid.append(scrollHint);
}
function showScrollHint() {
  const bounds = grid.getBoundingClientRect();
  scrollHint = document.createElement('div');
  scrollHint.className = 'scroll-hint';
  scrollHint.style.left = `${scrollStartX - bounds.left}px`;
  scrollHint.style.top = `${scrollStartY - bounds.top}px`;
  scrollHint.innerHTML = '<span class="up">&#8593;</span><span class="left">&#8592;</span><span class="right">&#8594;</span><span class="down">&#8595;</span>';
  grid.append(scrollHint);
}
function hideScrollHint() {
  if (scrollHint) scrollHint.remove();
  scrollHint = null;
}
function beginPainting(index, event) {
  const sceneData = scenes[currentScene];
  if (!hasFrames(sceneData)) return;
  event.preventDefault();
  cancelTest();
  paintingPointerId = event.pointerId;
  paintingIndex = index;
  scrollStartX = event.clientX;
  scrollStartY = event.clientY;
  paintingChanged = false;
  longPressActive = false;
  scrollGestureChanged = false;
  suppressNextClick = true;
  if (grid.setPointerCapture) grid.setPointerCapture(event.pointerId);
  longPressTimer = setTimeout(() => {
    longPressActive = true;
    showScrollHint();
  }, 550);
}
function continuePainting(event) {
  if (event.pointerId !== paintingPointerId) return;
  if (!longPressActive && Math.max(Math.abs(event.clientX - scrollStartX), Math.abs(event.clientY - scrollStartY)) >= 12) {
    clearTimeout(longPressTimer);
    longPressTimer = null;
  }
  if (!longPressActive && Math.max(Math.abs(event.clientX - scrollStartX), Math.abs(event.clientY - scrollStartY)) < 12) return;
  if (longPressActive) {
    const firstPixel = grid.children[0].getBoundingClientRect();
    const columnPitch = grid.children[1].getBoundingClientRect().left - firstPixel.left;
    const rowPitch = grid.children[8].getBoundingClientRect().top - firstPixel.top;
    if (columnPitch <= 0 || rowPitch <= 0) return;
    let deltaX = event.clientX - scrollStartX;
    let deltaY = event.clientY - scrollStartY;
    let shifted = false;
    while (Math.max(Math.abs(deltaX) / columnPitch, Math.abs(deltaY) / rowPitch) >= 1) {
      const horizontal = Math.abs(deltaX) / columnPitch >= Math.abs(deltaY) / rowPitch;
      const step = Math.sign(horizontal ? deltaX : deltaY);
      shiftCurrentFrame(horizontal ? 0 : step, horizontal ? step : 0);
      if (horizontal) scrollStartX += step * columnPitch; else scrollStartY += step * rowPitch;
      deltaX = event.clientX - scrollStartX;
      deltaY = event.clientY - scrollStartY;
      scrollGestureChanged = true;
      shifted = true;
      if (navigator.vibrate) navigator.vibrate(10);
    }
    if (shifted) previewPainting();
    return;
  }
  // The pixel where the drag started is painted too, not only the ones entered later.
  const startChanged = paintPixel(paintingIndex);
  const target = document.elementFromPoint(event.clientX, event.clientY);
  const button = target && target.closest('#grid .pixel');
  const targetChanged = button && paintPixel(Array.prototype.indexOf.call(grid.children, button));
  if (startChanged || targetChanged) previewPainting();
}
function endPainting(event) {
  if (event.pointerId !== paintingPointerId) return;
  clearTimeout(longPressTimer);
  hideScrollHint();
  if (grid.hasPointerCapture(event.pointerId)) grid.releasePointerCapture(event.pointerId);
  if (!longPressActive && !paintingChanged) paintPixel(paintingIndex);
  paintingPointerId = null;
  paintingIndex = -1;
  clearTimeout(paintingPreviewTimer);
  paintingPreviewTimer = null;
  paintingPreviewPending = false;
  if (paintingChanged || scrollGestureChanged) sendCurrentFrame();
  paintingChanged = false;
  longPressActive = false;
  scrollGestureChanged = false;
  setTimeout(() => { suppressNextClick = false; }, 0);
}
grid.addEventListener('pointerdown', event => {
  const button = event.target.closest('#grid .pixel');
  if (button) {
    beginPainting(Array.prototype.indexOf.call(grid.children, button), event);
  }
});
grid.addEventListener('click', event => {
  if (!suppressNextClick) return;
  suppressNextClick = false;
  event.preventDefault();
  event.stopPropagation();
}, true);
grid.addEventListener('pointermove', continuePainting);
window.addEventListener('pointerup', endPainting);
window.addEventListener('pointercancel', endPainting);
function updateClipboardButtons() {
  for (const [button, copied, name] of [[copyPasteSceneButton, copiedScene, 'scene'], [copyPasteFrameButton, copiedFrame, 'frame']]) {
    button.title = copied ? `Paste the copied ${name} after this one` : `Copy this ${name}`;
    button.setAttribute('aria-label', `${copied ? 'Paste' : 'Copy'} ${name}`);
    button.querySelector('.copy-icon').toggleAttribute('hidden', Boolean(copied));
    button.querySelector('.paste-icon').toggleAttribute('hidden', !copied);
  }
  addSceneButton.disabled = scenes.length >= maxScenes;
  addFrameButton.disabled = scenes[currentScene].frames.length >= maxFrames;
  previousFrameButton.disabled = currentFrame === 0;
  nextFrameButton.disabled = currentFrame >= scenes[currentScene].frames.length - 1;
}
function draw(focusGrid = true) {
  const sceneData = scenes[currentScene];
  const colors = activeColors();
  sceneType.value = sceneData.type;
  if (text.value !== sceneData.text) text.value = sceneData.text;
  updatePaletteSelection();
  brightness.value = sceneData.brightness;
  brightnessValue.value = `${sceneData.brightness}%`;
  delay.value = delayToSlider(sceneData.delay);
  delayValue.value = `${sceneData.delay} ms`;
  const durationSeconds = Math.max(minDurationSeconds, Math.min(maxDurationSeconds, sceneData.duration || defaultDurationSeconds));
  sceneData.duration = durationSeconds;
  duration.max = durationSteps.length - 1;
  duration.value = durationToSlider(durationSeconds);
  durationValue.value = durationLabel(durationSeconds);
  scene.value = currentScene;
  scene.max = Math.max(0, scenes.length - 1);
  sceneValue.value = `${currentScene + 1} / ${scenes.length}`;
  const textFrameCount = Math.max(1, normalizedText(sceneData.text).length * 6 + 8);
  const frameCount = sceneData.type === 'text' ? textFrameCount : sceneData.frames.length;
  const framePosition = sceneData.type === 'text' ? textOffset : currentFrame;
  frame.max = Math.max(0, frameCount - 1);
  frame.value = framePosition;
  frameValue.value = `${framePosition + 1} / ${frameCount}`;
  updateClipboardButtons();
  document.querySelectorAll('.frame-control').forEach(control => {
    control.style.visibility = hasFrames(sceneData) ? '' : 'hidden';
  });
  grid.hidden = !hasFrames(sceneData);
  document.querySelector('.text-only').style.display = sceneData.type === 'text' ? 'flex' : 'none';
  document.querySelector('.duration-only').style.visibility = hasFrames(sceneData) ? '' : 'hidden';
  grid.replaceChildren(...colors.map((value, index) => {
    const button = document.createElement('button');
    button.className = 'pixel' + (index === selected ? ' selected' : '');
    button.style.backgroundColor = value;
    button.title = `Pixel ${index + 1}`;
    button.setAttribute('aria-label', `Pixel ${index + 1}`);
    button.setAttribute('aria-pressed', value.toLowerCase() !== '#000000');
    button.addEventListener('click', () => {
      selected = index;
      setPixelColor(index);
    });
    return button;
  }));
  if (focusGrid && !grid.hidden) grid.children[selected].focus({ preventScroll: true });
}
async function request(path, timeoutMs = defaultRequestTimeoutMs) {
  if (usbConnected) return serialRequest(path, timeoutMs);
  if (!isPanelPage) await browserPanelReady;
  if (browserPanel) return browserPanel.request(path);
  const options = typeof AbortSignal.timeout === 'function' ? { signal: AbortSignal.timeout(timeoutMs) } : {};
  const response = await fetch(path, options);
  if (!response.ok) throw new Error((await response.text()) || 'request failed');
  return parseJson(await response.text(), path);
}
// Shows the current editor view on the panel as one live frame. Any live frame
// also ends a running test on the panel, so the UI state is reset as well.
function sendCurrentFrame() {
  cancelTest();
  const path = `/api/frame?colors=${colorsToHex(activeColors())}&brightness=${scenes[currentScene].brightness}`;
  let result;
  if (usbConnected || browserPanel) {
    result = request(path);
  } else {
    frameController = new AbortController();
    result = fetch(path, { signal: frameController.signal }).then(response => {
      if (!response.ok) throw new Error('request failed');
      return response.json();
    });
  }
  result.catch(error => {
    if (error.name !== 'AbortError') status.textContent = 'Could not reach the panel';
  });
}
function textPieces(sceneData) {
  const characters = Array.from(sceneData.text);
  const pieces = [];
  for (let index = 0; index < characters.length; index += textChunkCharacters) {
    pieces.push(characters.slice(index, index + textChunkCharacters).join(''));
  }
  return pieces;
}
function sceneRequestCount(sceneData) {
  return 1 + textPieces(sceneData).length + (hasFrames(sceneData) ? sceneData.frames.length : 0);
}
function scenesMatch(left, right) {
  const canonicalize = sceneData => JSON.stringify([sceneData.type, sceneData.brightness, sceneData.delay, sceneData.duration,
    sceneData.color.toLowerCase(), sceneData.text, hasFrames(sceneData) ? sceneData.frames.map(values => values.join('').toLowerCase()) : []]);
  return left.length === right.length && left.every((sceneData, index) => canonicalize(sceneData) === canonicalize(right[index]));
}
// Stages one complete scene (settings, text pieces, frames) on the panel.
// `onStep(detail)` is called after each request; `isCancelled()` aborts the upload.
async function uploadScene(sceneIndex, sceneData, onStep, isCancelled = () => false) {
  const done = detail => {
    if (isCancelled()) throw new Error('cancelled');
    onStep(detail);
  };
  await request(`/api/store/scene?index=${sceneIndex}&type=${sceneData.type}&brightness=${sceneData.brightness}&delay=${sceneData.delay}&duration=${sceneData.duration}&color=${sceneData.color.slice(1)}`);
  done('settings');
  let textBytes = 0;
  for (const piece of textPieces(sceneData)) {
    await request(`/api/store/scene/text?scene=${sceneIndex}&offset=${textBytes}&text=${encodeURIComponent(piece)}`);
    textBytes += utf8Length(piece);
    done(`text ${textBytes} bytes`);
  }
  if (!hasFrames(sceneData)) return;
  for (let frameIndex = 0; frameIndex < sceneData.frames.length; frameIndex += 1) {
    await request(`/api/store/scene/frame?scene=${sceneIndex}&frame=${frameIndex}&colors=${colorsToHex(sceneData.frames[frameIndex])}`);
    done(`frame ${frameIndex + 1}`);
  }
}
function sceneSettings() {
  const sceneData = scenes[currentScene];
  return `brightness=${sceneData.brightness}&delay=${sceneData.delay}&duration=${sceneData.duration}`;
}
// Passes slider changes on to the running test. Only one request is under way at
// a time; the latest slider positions follow when it is answered.
async function updateTestSettings() {
  if (testSettings === null || testSettingsBusy) return;
  const token = testToken;
  testSettingsBusy = true;
  try {
    while (token === testToken && testSettings !== sceneSettings()) {
      testSettings = sceneSettings();
      await request(`/api/test/settings?${testSettings}`);
    }
  } catch (error) {
    if (token === testToken) status.textContent = `Could not change the running test: ${error.message}`;
  } finally {
    testSettingsBusy = false;
    if (token !== testToken) updateTestSettings(); // a new test started meanwhile
  }
}
// Uploads the current scene once; the panel then loops it on its own at the
// configured speed, without any further traffic and without saving it.
async function testScene() {
  cancelTest();
  const token = testToken;
  setTestActive(true);
  status.textContent = 'Uploading scene...';
  const uploadedSettings = sceneSettings();
  try {
    await uploadScene(0, scenes[currentScene], () => {}, () => token !== testToken);
    const startRequest = request('/api/test');
    testStartRequest = startRequest;
    try {
      await startRequest;
    } finally {
      if (testStartRequest === startRequest) testStartRequest = null;
    }
    if (token !== testToken) return;
    status.textContent = `Testing the scene${browserNote() || ' on the panel'} (press Stop to end)`;
    testSettings = uploadedSettings;
    updateTestSettings(); // sliders moved during the upload
  } catch (error) {
    if (token !== testToken) return;
    setTestActive(false);
    status.textContent = `Could not test scene: ${error.message}`;
  }
}
document.querySelector('#all').addEventListener('click', () => {
  cancelTest();
  const sceneData = scenes[currentScene];
  if (hasFrames(sceneData)) {
    sceneData.frames[currentFrame].fill(sceneData.color);
    draw();
  }
  request(`/api/all?color=${sceneData.color.slice(1)}`).catch(error => {
    status.textContent = `Could not fill matrix: ${error.message}`;
  });
});
function cloneScene(sceneData) {
  return { ...sceneData, frames: sceneData.frames.map(values => [...values]) };
}
// Insert a frame after the current one and select it.
function insertFrameAfterCurrent(frameData) {
  const sceneData = scenes[currentScene];
  sceneData.frames.splice(currentFrame + 1, 0, [...frameData]);
  currentFrame += 1;
  draw();
  sendCurrentFrame();
}
addFrameButton.addEventListener('click', () => {
  const sceneData = scenes[currentScene];
  if (!hasFrames(sceneData) || sceneData.frames.length >= maxFrames) return;
  cancelTest();
  insertFrameAfterCurrent(Array(64).fill('#000000'));
});
copyPasteFrameButton.addEventListener('click', () => {
  const sceneData = scenes[currentScene];
  if (!hasFrames(sceneData)) return;
  if (!copiedFrame) {
    copiedFrame = [...sceneData.frames[currentFrame]];
    updateClipboardButtons();
    return;
  }
  const pasted = copiedFrame;
  copiedFrame = null;
  if (sceneData.frames.length >= maxFrames) {
    status.textContent = `The scene already holds ${maxFrames} frames.`;
    updateClipboardButtons();
    return;
  }
  cancelTest();
  insertFrameAfterCurrent(pasted);
});
document.querySelector('#deleteFrame').addEventListener('click', () => {
  const sceneData = scenes[currentScene];
  if (!hasFrames(sceneData) || sceneData.frames.length === 1) return;
  cancelTest();
  sceneData.frames.splice(currentFrame, 1);
  currentFrame = Math.min(currentFrame, sceneData.frames.length - 1);
  draw();
  sendCurrentFrame();
});
testButton.addEventListener('click', async () => {
  if (!testActive) {
    testScene();
    return;
  }
  const pendingStart = testStartRequest;
  cancelTest();
  testButton.disabled = true;
  let startError = null;
  if (pendingStart) {
    try {
      await pendingStart;
    } catch (error) {
      startError = error;
    }
  }
  try {
    await request('/api/stop');
    status.textContent = startError ? `Could not start scene test: ${startError.message}` : '';
  } catch (error) {
    status.textContent = `Could not stop scene: ${error.message}`;
  } finally {
    testButton.disabled = false;
  }
});
document.querySelector('#save').addEventListener('click', async () => {
  cancelTest();
  const total = scenes.reduce((count, sceneData) => count + sceneRequestCount(sceneData), 0) + 1;
  saveProgress.max = total;
  saveProgress.value = 0;
  saveProgressText.textContent = `Preparing ${scenes.length} scenes...`;
  saveDialog.showModal();
  try {
    let progress = 0;
    for (let sceneIndex = 0; sceneIndex < scenes.length; sceneIndex += 1) {
      await uploadScene(sceneIndex, scenes[sceneIndex], detail => {
        progress += 1;
        saveProgress.value = progress;
        saveProgressText.textContent = `Uploading scene ${sceneIndex + 1}, ${detail}...`;
      });
    }
    saveProgressText.textContent = 'Writing to flash...';
    try {
      await request(`/api/store/scenes/commit?count=${scenes.length}`, commitTimeoutMs);
    } catch (error) {
      // The panel may have saved the scenes and started them although the
      // response never arrived; only report a failure if they are not there.
      saveProgressText.textContent = 'Verifying saved scenes...';
      let saved;
      try {
        const data = await request('/api/scenes', slowRequestTimeoutMs);
        saved = data.scenes.map(sceneData => ({ ...sceneData, frames: sceneData.frames.map(decodeFrame) }));
      } catch (verifyError) {
        throw error;
      }
      if (!scenesMatch(saved, scenes)) throw error;
    }
    saveProgress.value = total;
    saveProgressText.textContent = 'Scenes saved';
    status.textContent = `Scenes saved${browserNote()}`;
    setTimeout(() => saveDialog.close(), 700);
  } catch (error) {
    saveProgressText.textContent = 'Could not save scenes';
    status.textContent = `Could not save scenes: ${error.message}`;
    setTimeout(() => saveDialog.close(), 1500);
  }
});
frame.addEventListener('input', () => {
  cancelTest();
  const position = Number(frame.value);
  if (scenes[currentScene].type === 'text') {
    textOffset = position;
  } else {
    currentFrame = position;
  }
  draw();
});
frame.addEventListener('change', sendCurrentFrame);
function moveFrame(delta) {
  const sceneData = scenes[currentScene];
  if (!hasFrames(sceneData)) return;
  const next = Math.max(0, Math.min(sceneData.frames.length - 1, currentFrame + delta));
  if (next === currentFrame) return;
  cancelTest();
  currentFrame = next;
  draw();
  sendCurrentFrame();
}
previousFrameButton.addEventListener('click', () => moveFrame(-1));
nextFrameButton.addEventListener('click', () => moveFrame(1));
scene.addEventListener('input', () => {
  cancelTest();
  currentScene = Number(scene.value);
  currentFrame = 0;
  textOffset = 0;
  draw();
  sendCurrentFrame();
});
sceneType.addEventListener('change', () => {
  cancelTest();
  const sceneData = scenes[currentScene];
  sceneData.type = sceneType.value;
  if (hasFrames(sceneData) && (!sceneData.frames || sceneData.frames.length === 0)) {
    sceneData.frames = [Array(64).fill('#000000')];
  }
  currentFrame = 0;
  textOffset = 0;
  draw();
  sendCurrentFrame();
});
// Insert a scene after the current one and select it.
function insertSceneAfterCurrent(sceneData) {
  scenes.splice(currentScene + 1, 0, sceneData);
  currentScene += 1;
  currentFrame = 0;
  textOffset = 0;
  draw();
  sendCurrentFrame();
}
addSceneButton.addEventListener('click', () => {
  if (scenes.length >= maxScenes) return;
  cancelTest();
  insertSceneAfterCurrent(emptyScene());
});
copyPasteSceneButton.addEventListener('click', () => {
  if (!copiedScene) {
    copiedScene = cloneScene(scenes[currentScene]);
    updateClipboardButtons();
    return;
  }
  const pasted = copiedScene;
  copiedScene = null;
  if (scenes.length >= maxScenes) {
    status.textContent = `The editor already holds ${maxScenes} scenes.`;
    updateClipboardButtons();
    return;
  }
  cancelTest();
  insertSceneAfterCurrent(cloneScene(pasted));
});
document.querySelector('#deleteScene').addEventListener('click', () => {
  if (scenes.length === 1) return;
  cancelTest();
  scenes.splice(currentScene, 1);
  currentScene = Math.min(currentScene, scenes.length - 1);
  currentFrame = 0;
  draw();
  sendCurrentFrame();
});

// Asks in a dialog of the page. window.confirm() is no option: the iOS Wi-Fi
// sign-in window suppresses it (so it always "cancels"), and other browsers put
// the page address above the question.
const confirmDialog = document.querySelector('#confirmDialog');
const confirmOk = document.querySelector('#confirmOk');
let answerConfirm = () => {};
function confirmAction(message, actionLabel) {
  document.querySelector('#confirmMessage').textContent = message;
  confirmOk.textContent = actionLabel;
  confirmDialog.showModal();
  return new Promise(resolve => { answerConfirm = resolve; });
}
function closeConfirm(confirmed) {
  confirmDialog.close();
  answerConfirm(confirmed);
}
confirmOk.addEventListener('click', () => closeConfirm(true));
document.querySelector('#confirmCancel').addEventListener('click', () => closeConfirm(false));
// Escape or the back gesture. The event may arrive late, when the next question is already open.
confirmDialog.addEventListener('close', () => {
  if (!confirmDialog.open) answerConfirm(false);
});

// Scene library: named single scenes kept in the panel's flash memory.
const maxLibraryNameBytes = 32; // must match kMaxLibraryNameBytes in src/panel_config.h
const trashIcon = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14M10 10v6M14 10v6"/></svg>';
const storeDialog = document.querySelector('#storeDialog');
const storeName = document.querySelector('#storeName');
const storeMessage = document.querySelector('#storeMessage');
const storeConfirm = document.querySelector('#storeConfirm');
const loadDialog = document.querySelector('#loadDialog');
const loadMessage = document.querySelector('#loadMessage');
const libraryList = document.querySelector('#libraryList');
let lastStoredName = '';
function fetchLibrary() {
  return request('/api/library', slowRequestTimeoutMs).then(data => data.scenes);
}
document.querySelector('#storeScene').addEventListener('click', () => {
  storeName.value = lastStoredName;
  storeMessage.textContent = '';
  storeConfirm.disabled = false;
  storeDialog.showModal();
  storeName.select();
});
document.querySelector('#storeCancel').addEventListener('click', () => storeDialog.close());
async function storeCurrentScene() {
  const name = storeName.value.trim();
  if (!name || utf8Length(name) > maxLibraryNameBytes) {
    storeMessage.textContent = `Enter a name of 1 to ${maxLibraryNameBytes} bytes.`;
    return;
  }
  storeConfirm.disabled = true;
  try {
    storeMessage.textContent = 'Checking stored scenes...';
    const existing = await fetchLibrary();
    if (existing.some(item => item.name === name) && !await confirmAction(`Replace the stored scene "${name}"?`, 'Replace')) {
      storeMessage.textContent = '';
      return;
    }
    // The scene is staged as scene 0 on the panel and then written to flash.
    await uploadScene(0, scenes[currentScene], detail => { storeMessage.textContent = `Uploading ${detail}...`; });
    storeMessage.textContent = 'Writing to flash...';
    await request(`/api/library/store?name=${encodeURIComponent(name)}`, slowRequestTimeoutMs);
    lastStoredName = name;
    status.textContent = `Scene stored as "${name}"${browserNote()}`;
    storeDialog.close();
  } catch (error) {
    storeMessage.textContent = `Could not store the scene: ${error.message}`;
  } finally {
    storeConfirm.disabled = false;
  }
}
storeConfirm.addEventListener('click', storeCurrentScene);
storeName.addEventListener('keydown', event => {
  if (event.key === 'Enter') {
    event.preventDefault();
    if (!storeConfirm.disabled) storeCurrentScene();
  }
});
function renderLibrary(items) {
  libraryList.replaceChildren(...items.map(item => {
    const row = document.createElement('li');
    const nameButton = document.createElement('button');
    nameButton.className = 'library-name';
    nameButton.textContent = item.name;
    nameButton.title = 'Insert this scene after the current scene';
    nameButton.addEventListener('click', () => loadLibraryScene(item));
    const deleteButton = document.createElement('button');
    deleteButton.className = 'icon-button';
    deleteButton.title = `Delete "${item.name}"`;
    deleteButton.setAttribute('aria-label', `Delete ${item.name}`);
    deleteButton.innerHTML = trashIcon;
    deleteButton.addEventListener('click', () => deleteLibraryScene(item));
    row.append(nameButton, deleteButton);
    return row;
  }));
  loadMessage.textContent = items.length ? '' : 'No scenes stored yet.';
}
async function refreshLibrary() {
  loadMessage.textContent = 'Loading...';
  try {
    renderLibrary(await fetchLibrary());
  } catch (error) {
    libraryList.replaceChildren();
    loadMessage.textContent = `Could not read the stored scenes: ${error.message}`;
  }
}
async function loadLibraryScene(item) {
  if (scenes.length >= maxScenes) {
    loadMessage.textContent = `The editor already holds ${maxScenes} scenes; delete one first.`;
    return;
  }
  loadMessage.textContent = `Loading "${item.name}"...`;
  try {
    const data = await request(`/api/library/load?id=${item.id}`, slowRequestTimeoutMs);
    const loaded = normalizeImportedScenes([{ ...data, frames: data.frames.map(decodeFrame) }])[0];
    cancelTest();
    scenes.splice(currentScene + 1, 0, loaded);
    currentScene += 1;
    currentFrame = 0;
    textOffset = 0;
    draw();
    sendCurrentFrame();
    status.textContent = `Scene "${item.name}" loaded`;
    loadDialog.close();
  } catch (error) {
    loadMessage.textContent = `Could not load the scene: ${error.message}`;
  }
}
async function deleteLibraryScene(item) {
  if (!await confirmAction(`Delete the stored scene "${item.name}"?`, 'Delete')) return;
  try {
    await request(`/api/library/delete?id=${item.id}`);
    await refreshLibrary();
  } catch (error) {
    loadMessage.textContent = `Could not delete the scene: ${error.message}`;
  }
}
// Adds the default scenes built into the firmware that are missing on the panel.
const restoreScenesButton = document.querySelector('#restoreScenes');
restoreScenesButton.addEventListener('click', async () => {
  restoreScenesButton.disabled = true;
  loadMessage.textContent = 'Restoring default scenes...';
  let message;
  try {
    const { added } = await request('/api/library/restore', slowRequestTimeoutMs);
    message = added ? `${added} default scene${added === 1 ? '' : 's'} restored.` : 'No default scenes are missing.';
  } catch (error) {
    message = `Could not restore the default scenes: ${error.message}`;
  }
  await refreshLibrary();
  // Keep the refresh's own error, if any: it matters more than this message.
  if (!loadMessage.textContent || loadMessage.textContent === 'No scenes stored yet.') loadMessage.textContent = message;
  restoreScenesButton.disabled = false;
});
document.querySelector('#loadScene').addEventListener('click', () => {
  libraryList.replaceChildren();
  loadDialog.showModal();
  refreshLibrary();
});
document.querySelector('#loadClose').addEventListener('click', () => loadDialog.close());

// Demo scenes: html/demos.json is fetched relative to this page, so the same
// code works when the page is hosted statically, served locally or served by
// the panel (which embeds the file). Frames in the bundle are hex strings.
const demoDialog = document.querySelector('#demoDialog');
const demoMessage = document.querySelector('#demoMessage');
const demoList = document.querySelector('#demoList');
function demoScenes(demo) {
  return demo.scenes.map(sceneData => ({
    ...sceneData,
    frames: (sceneData.frames || []).map(encoded => {
      if (typeof encoded !== 'string' || !/^[0-9a-f]{384}$/i.test(encoded)) throw new Error('invalid frame data');
      return decodeFrame(encoded);
    })
  }));
}
function loadDemo(demo) {
  try {
    applyImportedScenes(normalizeImportedScenes(demoScenes(demo)), `Demo "${demo.name}" loaded`);
    demoDialog.close();
  } catch (error) {
    demoMessage.textContent = `Could not load the demo: ${error.message}`;
  }
}
function renderDemos(demos) {
  demoList.replaceChildren(...demos.map(demo => {
    const row = document.createElement('li');
    const button = document.createElement('button');
    button.className = 'library-name';
    button.textContent = demo.description ? `${demo.name} - ${demo.description}` : demo.name;
    button.title = 'Replace the scenes in the editor with this demo';
    button.addEventListener('click', () => loadDemo(demo));
    row.append(button);
    return row;
  }));
  demoMessage.textContent = demos.length ? 'Loading a demo replaces the scenes in the editor.' : 'No demos available.';
}
async function refreshDemos() {
  demoMessage.textContent = 'Loading...';
  try {
    const response = await fetch('demos.json', { cache: 'no-cache' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const bundle = await response.json();
    if (!bundle || !Array.isArray(bundle.demos)) throw new Error('unexpected file format');
    renderDemos(bundle.demos);
  } catch (error) {
    demoList.replaceChildren();
    demoMessage.textContent = location.protocol === 'file:'
      ? 'Demos need the page to be served over http(s), not opened as a file.'
      : `Could not load the demos: ${error.message}`;
  }
}
document.querySelector('#demoScenes').addEventListener('click', () => {
  demoList.replaceChildren();
  demoDialog.showModal();
  refreshDemos();
});
document.querySelector('#demoClose').addEventListener('click', () => demoDialog.close());

// Sharing: a scene is packed into a compact binary form (colors as palette
// indices), deflated and base64url-encoded into the link's #fragment. The
// fragment never reaches the panel; the page itself reads it after loading.
const shareBaseUrl = 'http://192.168.4.1/';
const shareFragmentPattern = /^#s=([zr])([A-Za-z0-9_-]+)$/;
const shareFormatVersion = 1;
function toBase64Url(bytes) {
  let binary = '';
  for (let index = 0; index < bytes.length; index += 0x8000) binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}
function fromBase64Url(text) {
  const binary = atob(text.replaceAll('-', '+').replaceAll('_', '/'));
  return Uint8Array.from(binary, character => character.charCodeAt(0));
}
async function pipeBytes(bytes, transform) {
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(transform)).arrayBuffer());
}
function packScene(sceneData) {
  const textBytes = new TextEncoder().encode(sceneData.text);
  const frames = hasFrames(sceneData) ? sceneData.frames : [];
  const colors = frames.flat().map(value => value.slice(1).toLowerCase());
  const palette = [...new Set(colors)];
  const indexed = palette.length <= 255;
  // Bits 8..11 of the duration share the type byte (the high nibble is zero in older links).
  const bytes = [shareFormatVersion, sceneTypes.indexOf(sceneData.type) | ((sceneData.duration >> 8) << 4), sceneData.brightness, sceneData.delay >> 8, sceneData.delay & 255,
    sceneData.duration & 255, ...hexBytes(sceneData.color.slice(1)), textBytes.length >> 8, textBytes.length & 255, ...textBytes, frames.length];
  if (frames.length) {
    bytes.push(indexed ? palette.length : 0);
    if (indexed) {
      palette.forEach(value => bytes.push(...hexBytes(value)));
      colors.forEach(value => bytes.push(palette.indexOf(value)));
    } else {
      colors.forEach(value => bytes.push(...hexBytes(value)));
    }
  }
  return Uint8Array.from(bytes);
}
function hexBytes(hex) {
  return [0, 2, 4].map(offset => parseInt(hex.slice(offset, offset + 2), 16));
}
function bytesHex(bytes) {
  return `#${Array.from(bytes, value => value.toString(16).padStart(2, '0')).join('')}`;
}
function unpackScene(bytes) {
  let position = 0;
  const take = count => {
    if (position + count > bytes.length) throw new Error('the link is incomplete');
    position += count;
    return bytes.subarray(position - count, position);
  };
  const [version, typeByte, brightnessValue, delayHigh, delayLow, durationLow] = take(6);
  const typeIndex = typeByte & 15;
  if (version !== shareFormatVersion || typeIndex >= sceneTypes.length) throw new Error('unsupported link');
  const color = bytesHex(take(3));
  const textLength = (take(1)[0] << 8) | take(1)[0];
  const text = new TextDecoder('utf-8', { fatal: true }).decode(take(textLength));
  const frameCount = take(1)[0];
  const frames = [];
  if (frameCount) {
    const paletteSize = take(1)[0];
    const palette = Array.from({ length: paletteSize }, () => bytesHex(take(3)));
    for (let frameIndex = 0; frameIndex < frameCount; frameIndex += 1) {
      frames.push(Array.from({ length: 64 }, () => (paletteSize ? palette[take(1)[0]] : bytesHex(take(3)))));
    }
  }
  // Out-of-range palette indices end up as undefined and are rejected by the scene validation.
  return { type: sceneTypes[typeIndex], brightness: brightnessValue, delay: (delayHigh << 8) | delayLow, duration: ((typeByte >> 4) << 8) | durationLow, color, text, frames };
}
async function buildShareLink(sceneData) {
  const packed = packScene(sceneData);
  let flag = 'r';
  let payload = packed;
  if (typeof CompressionStream === 'function') {
    payload = await pipeBytes(packed, new CompressionStream('deflate-raw'));
    flag = 'z';
  }
  return `${shareBaseUrl}#s=${flag}${toBase64Url(payload)}`;
}
async function sceneFromFragment(fragment) {
  const match = shareFragmentPattern.exec(fragment);
  if (!match) return null;
  let bytes;
  try {
    bytes = fromBase64Url(match[2]);
    if (match[1] === 'z') {
      if (typeof DecompressionStream !== 'function') throw new Error('this browser cannot open shared scenes');
      bytes = await pipeBytes(bytes, new DecompressionStream('deflate-raw'));
    }
  } catch (error) {
    throw new Error(error.message.startsWith('this browser') ? error.message : 'the link is damaged');
  }
  return normalizeImportedScenes([unpackScene(bytes)])[0];
}
async function importSharedScene() {
  if (!shareFragmentPattern.test(location.hash)) return;
  const fragment = location.hash;
  history.replaceState(null, '', location.pathname + location.search);
  try {
    const shared = await sceneFromFragment(fragment);
    if (scenes.length >= maxScenes) throw new Error(`the editor already holds ${maxScenes} scenes`);
    cancelTest();
    scenes.splice(currentScene + 1, 0, shared);
    currentScene += 1;
    currentFrame = 0;
    textOffset = 0;
    draw();
    sendCurrentFrame();
    status.textContent = 'Shared scene added after the previous scene. Press "Save & Run" to keep it on the panel.';
  } catch (error) {
    status.textContent = `Could not open the shared scene: ${error.message}`;
  }
}
window.addEventListener('hashchange', importSharedScene);

const shareDialog = document.querySelector('#shareDialog');
const shareLink = document.querySelector('#shareLink');
const shareMessage = document.querySelector('#shareMessage');
async function copyShareLink() {
  shareLink.select();
  let copied = false;
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(shareLink.value);
      copied = true;
    }
  } catch (error) {
    // Fall back to the legacy copy command below.
  }
  if (!copied) {
    shareLink.select();
    try { copied = document.execCommand('copy'); } catch (error) { copied = false; }
  }
  shareMessage.textContent = copied ? 'The link was copied to the clipboard.' : 'Could not copy automatically: select the link above and copy it.';
}
document.querySelector('#shareScene').addEventListener('click', async () => {
  try {
    shareLink.value = await buildShareLink(scenes[currentScene]);
  } catch (error) {
    status.textContent = `Could not create the link: ${error.message}`;
    return;
  }
  shareMessage.textContent = '';
  shareDialog.showModal();
  copyShareLink();
});
document.querySelector('#shareCopy').addEventListener('click', copyShareLink);
document.querySelector('#shareClose').addEventListener('click', () => shareDialog.close());
shareLink.addEventListener('focus', () => shareLink.select());

// File transfer and USB connection are available in the separately hosted editor.
function updatePageControls(hostname) {
  const panelPage = hostname === '192.168.4.1';
  connectUsbButton.hidden = panelPage;
  document.querySelector('#importScenes').hidden = panelPage;
  exportScenes.hidden = panelPage;
  // The project pages are only on the website, not in the firmware.
  document.querySelector('#siteLinks').hidden = panelPage;
}
updatePageControls(location.hostname);
if (isPanelPage) {
  request('/api/lock').then(updatePanelLock).catch(error => {
    status.textContent = `Could not read panel lock: ${error.message}`;
  });
}
text.addEventListener('input', () => {
  cancelTest();
  // Scrolltext is a single line: pasted line breaks become spaces.
  const singleLine = text.value.replace(/\r?\n/g, ' ');
  if (singleLine !== text.value) text.value = singleLine;
  const limited = limitTextBytes(singleLine);
  if (limited !== singleLine) {
    text.value = limited;
    status.textContent = `Text was cut to the limit of ${maxTextBytes} bytes`;
  }
  scenes[currentScene].text = limited;
  textOffset = 0;
  draw(false);
  sendCurrentFrame();
});
text.addEventListener('keydown', event => {
  if (event.key === 'Enter') event.preventDefault();
});
delay.addEventListener('input', () => {
  scenes[currentScene].delay = sliderToDelay(delay.value);
  delayValue.value = `${scenes[currentScene].delay} ms`;
  updateTestSettings();
});
duration.addEventListener('input', () => {
  const durationSeconds = sliderToDuration(duration.value);
  durationValue.value = durationLabel(durationSeconds);
  scenes[currentScene].duration = durationSeconds;
  updateTestSettings();
});
brightness.addEventListener('input', () => {
  brightnessValue.value = `${brightness.value}%`;
  scenes[currentScene].brightness = Number(brightness.value);
  if (testActive) updateTestSettings(); else sendCurrentFrame();
});
// Color palette below the grid: click selects a color, a long press opens the
// color picker to change that palette entry (on touchscreens once the finger is
// lifted). The palette is kept in localStorage.
const defaultPalette = ['#000000', '#ffffff', '#ff0000', '#00ff00', '#0000ff', '#ff6b35'];
const paletteStorageKey = 'pixelitoPalette';
const swatchLongPressMs = 500;
const paletteSwatches = [];
function loadPalette() {
  try {
    const stored = JSON.parse(localStorage.getItem(paletteStorageKey));
    if (Array.isArray(stored) && stored.length === defaultPalette.length && stored.every(value => /^#[0-9a-f]{6}$/i.test(value))) {
      return stored.map(value => value.toLowerCase());
    }
  } catch (error) {
    // Storage unavailable or corrupt: use the defaults.
  }
  return [...defaultPalette];
}
const palette = loadPalette();
function savePalette() {
  try {
    localStorage.setItem(paletteStorageKey, JSON.stringify(palette));
  } catch (error) {
    // The palette then simply is not remembered.
  }
}
function updatePaletteSelection() {
  const selectedColor = scenes[currentScene].color.toLowerCase();
  paletteSwatches.forEach((swatch, index) => swatch.classList.toggle('selected', palette[index] === selectedColor));
}
function selectColor(value) {
  scenes[currentScene].color = value;
  updatePaletteSelection();
  if (scenes[currentScene].type === 'text') {
    draw();
    sendCurrentFrame();
  }
}
function buildPalette() {
  palette.forEach((value, index) => {
    const swatch = document.createElement('button');
    swatch.type = 'button';
    swatch.className = 'swatch';
    swatch.style.backgroundColor = value;
    swatch.title = 'Click to use this color, long-press to change it';
    swatch.setAttribute('aria-label', `Palette color ${index + 1}`);
    const picker = document.createElement('input');
    picker.type = 'color';
    picker.value = value;
    picker.tabIndex = -1;
    picker.setAttribute('aria-hidden', 'true');
    swatch.append(picker);
    let longPressTimer = null;
    let longPressed = false;
    let openOnRelease = false;
    const cancelLongPress = () => clearTimeout(longPressTimer);
    const disarm = () => {
      openOnRelease = false;
      swatch.classList.remove('armed');
    };
    // iOS (and Android without a recent tap) only opens a picker from a finished
    // touch, never from a timer while the finger is still down. So a held touch
    // just arms the swatch, and the picker opens when the finger is lifted.
    const openAfterTouch = () => {
      if (!openOnRelease) return;
      swatch.classList.remove('armed');
      // iOS ties its picker to focus; blur first so it also reopens a second time.
      picker.blur();
      picker.focus({ preventScroll: true });
      try {
        if (typeof picker.showPicker === 'function') {
          picker.showPicker();
          openOnRelease = false;
        } else {
          picker.click();
        }
      } catch (error) {
        // Not accepted as a user gesture: the click event following touchend retries.
      }
    };
    swatch.addEventListener('pointerdown', event => {
      longPressed = false;
      disarm();
      cancelLongPress();
      longPressTimer = setTimeout(() => {
        longPressed = true;
        picker.value = palette[index];
        if (event.pointerType !== 'mouse') {
          openOnRelease = true;
          swatch.classList.add('armed');
        } else if (typeof picker.showPicker === 'function') picker.showPicker(); else picker.click();
      }, swatchLongPressMs);
    });
    ['pointerup', 'pointerleave', 'pointercancel'].forEach(name => swatch.addEventListener(name, cancelLongPress));
    swatch.addEventListener('pointercancel', disarm);
    swatch.addEventListener('touchend', openAfterTouch);
    swatch.addEventListener('contextmenu', event => event.preventDefault());
    swatch.addEventListener('click', () => {
      if (longPressed) {
        openAfterTouch();
        disarm();
        longPressed = false;
        return;
      }
      selectColor(palette[index]);
    });
    picker.addEventListener('click', event => event.stopPropagation());
    picker.addEventListener('input', event => {
      event.stopPropagation();
      palette[index] = picker.value.toLowerCase();
      swatch.style.backgroundColor = palette[index];
      savePalette();
      selectColor(palette[index]);
    });
    paletteSwatches.push(swatch);
    paletteElement.append(swatch);
  });
}
buildPalette();
grid.addEventListener('keydown', event => {
  const row = Math.floor(selected / 8);
  const column = selected % 8;
  if (event.ctrlKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown' || event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
    event.preventDefault();
    if (!hasFrames(scenes[currentScene])) return;
    cancelTest();
    shiftCurrentFrame(event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0,
      event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0, true);
    sendCurrentFrame();
    return;
  }
  if (event.key === 'Enter') {
    event.preventDefault();
    setPixelColor(selected);
  } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown' || event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    event.preventDefault();
    const nextRow = (row + (event.key === 'ArrowUp' ? 7 : event.key === 'ArrowDown' ? 1 : 0)) % 8;
    const nextColumn = (column + (event.key === 'ArrowLeft' ? 7 : event.key === 'ArrowRight' ? 1 : 0)) % 8;
    selected = nextRow * 8 + nextColumn;
    draw();
  }
});
const initialRequestGeneration = serialGeneration;
request('/api/scenes', slowRequestTimeoutMs).then(data => {
  if (serialGeneration !== initialRequestGeneration) return;
  scenes = data.scenes.map(sceneData => ({ ...sceneData, frames: sceneData.frames.map(decodeFrame) }));
  currentScene = 0;
  currentFrame = 0;
  draw();
}).catch(() => {
  if (serialGeneration !== initialRequestGeneration) return;
  draw();
  if (!browserPanel) status.textContent = 'Panel not reachable: join its Wi-Fi or click "Connect USB"';
})
  .then(() => {
    if (browserPanel && serialGeneration === initialRequestGeneration) status.textContent = 'No panel connected: scenes are kept in this browser';
  })
  .finally(importSharedScene);
