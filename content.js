(async () => {
  const STOPPED = Symbol('stopped');
  const STOPPED_SESSION_KEY = '7speaking-bot-stopped';
  const SLOW_SESSION_KEY = '7speaking-bot-slow';
  const API_KEY_STORAGE_KEY = 'geminiApiKey';
  const MODEL_STORAGE_KEY = 'geminiModel';
  const DEFAULT_MODEL = 'gemini-3.5-flash-lite';
  const GEMINI_ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models';

  const stopWaiters = new Set();
  const PACE_SESSION_KEY = '7speaking-bot-pace-slow';
  const SLOW_MIN_SEC_KEY = '7speaking-bot-slow-min-sec';
  const SLOW_MAX_SEC_KEY = '7speaking-bot-slow-max-sec';
  const READ_SEC_KEY = '7speaking-bot-read-sec';

  const DEFAULT_SLOW_MIN_SEC = 60;   // 1 min
  const DEFAULT_SLOW_MAX_SEC = 150;  // 2 min 30
  const DEFAULT_READ_SEC = 300;      // 5 min

  function readStoredInt(key, fallback, minVal = 1, maxVal = 7200) {
    try {
      const raw = sessionStorage.getItem(key);
      if (raw === null || raw === '') return fallback;
      const parsed = Number.parseInt(raw, 10);
      if (!Number.isFinite(parsed) || Number.isNaN(parsed)) return fallback;
      return Math.min(maxVal, Math.max(minVal, parsed));
    } catch (_) {
      return fallback;
    }
  }

  let stopRequested = sessionStorage.getItem(STOPPED_SESSION_KEY) === 'true';
  let slowMode = sessionStorage.getItem(SLOW_SESSION_KEY) === 'true';
  let paceSlowMode = sessionStorage.getItem(PACE_SESSION_KEY) === 'true';
  let slowMinSec = readStoredInt(SLOW_MIN_SEC_KEY, DEFAULT_SLOW_MIN_SEC, 1, 7200);
  let slowMaxSec = Math.max(slowMinSec, readStoredInt(SLOW_MAX_SEC_KEY, DEFAULT_SLOW_MAX_SEC, 1, 7200));
  let readingSec = readStoredInt(READ_SEC_KEY, DEFAULT_READ_SEC, 1, 7200);
  let running = false;
  let lastError = '';
  let statusMessage = '';
  let controlPanel;
  let geminiApiKey = '';
  let geminiModel = DEFAULT_MODEL;
  const processedSignatures = new Set();
  let capturedLessonContext = '';
  const LESSON_CONTEXT_SESSION_KEY = '7speaking-bot-lesson-context';

  function throwIfStopped() {
    if (stopRequested) {
      throw STOPPED;
    }
  }

  function wait(ms) {
    throwIfStopped();

    return new Promise((resolve, reject) => {
      const cancel = () => {
        clearTimeout(timeout);
        stopWaiters.delete(cancel);
        reject(STOPPED);
      };

      const timeout = setTimeout(() => {
        stopWaiters.delete(cancel);

        if (stopRequested) {
          reject(STOPPED);
        } else {
          resolve();
        }
      }, ms * (slowMode ? 3 : 1));

      stopWaiters.add(cancel);
    });
  }

  function clickElement(element) {
    throwIfStopped();
    element.click();
  }

  async function loadSettings() {
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
      const data = await chrome.storage.local.get([API_KEY_STORAGE_KEY, MODEL_STORAGE_KEY]);
      geminiApiKey = (data[API_KEY_STORAGE_KEY] || '').trim();
      const savedModel = (data[MODEL_STORAGE_KEY] || '').trim();
      geminiModel = (!savedModel || savedModel === 'gemini-2.5-flash') ? DEFAULT_MODEL : savedModel;
    } else {
      geminiApiKey = (localStorage.getItem('7speaking-gemini-key') || '').trim();
      const savedLocalModel = (localStorage.getItem('7speaking-gemini-model') || '').trim();
      geminiModel = (!savedLocalModel || savedLocalModel === 'gemini-2.5-flash') ? DEFAULT_MODEL : savedLocalModel;
    }
  }

  async function saveSettings(newKey, newModel) {
    geminiApiKey = (newKey || '').trim();
    geminiModel = (newModel || DEFAULT_MODEL).trim() || DEFAULT_MODEL;

    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
      await chrome.storage.local.set({
        [API_KEY_STORAGE_KEY]: geminiApiKey,
        [MODEL_STORAGE_KEY]: geminiModel
      });
    } else {
      localStorage.setItem('7speaking-gemini-key', geminiApiKey);
      localStorage.setItem('7speaking-gemini-model', geminiModel);
    }
  }

  let isPanelCollapsed = false;
  let countdownProgress = null; // null or { fraction: 0..1, label: string }

  function injectBotStyles() {
    if (document.getElementById('seven-speaking-bot-styles')) return;
    const style = document.createElement('style');
    style.id = 'seven-speaking-bot-styles';
    style.textContent = `
      #seven-speaking-bot-controls {
        position: fixed;
        top: 14px;
        right: 14px;
        z-index: 2147483647;
        width: 390px;
        max-width: calc(100vw - 28px);
        background: rgba(17, 24, 39, 0.92);
        backdrop-filter: blur(14px);
        -webkit-backdrop-filter: blur(14px);
        color: #f9fafb;
        border: 1px solid rgba(255, 255, 255, 0.12);
        border-radius: 14px;
        box-shadow: 0 18px 40px rgba(0, 0, 0, 0.38), 0 2px 8px rgba(0, 0, 0, 0.22);
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, sans-serif;
        font-size: 12.5px;
        line-height: 1.4;
        overflow: hidden;
        transition: width 0.2s ease, box-shadow 0.2s ease;
        user-select: none;
      }
      #seven-speaking-bot-controls.is-collapsed {
        width: 240px;
      }
      .ssb-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 10px 12px;
        background: linear-gradient(135deg, rgba(99, 102, 241, 0.22), rgba(16, 185, 129, 0.14));
        border-bottom: 1px solid rgba(255, 255, 255, 0.08);
        cursor: move;
      }
      .ssb-title-wrap {
        display: flex;
        align-items: center;
        gap: 8px;
        font-weight: 600;
        font-size: 13px;
        letter-spacing: 0.2px;
      }
      .ssb-dot {
        width: 9px;
        height: 9px;
        border-radius: 50%;
        background: #9ca3af;
        box-shadow: 0 0 0 3px rgba(156, 163, 175, 0.2);
        transition: all 0.25s ease;
        flex-shrink: 0;
      }
      .ssb-dot.is-running {
        background: #10b981;
        box-shadow: 0 0 0 3px rgba(16, 185, 129, 0.28), 0 0 10px #10b981;
        animation: ssb-pulse 1.6s infinite;
      }
      .ssb-dot.is-error {
        background: #ef4444;
        box-shadow: 0 0 0 3px rgba(239, 68, 68, 0.28);
      }
      @keyframes ssb-pulse {
        0%, 100% { transform: scale(1); opacity: 1; }
        50% { transform: scale(1.25); opacity: 0.75; }
      }
      .ssb-badge-ver {
        font-size: 10.5px;
        font-weight: 600;
        padding: 1px 6px;
        border-radius: 999px;
        background: rgba(255, 255, 255, 0.1);
        color: #d1d5db;
      }
      .ssb-collapse-btn {
        background: rgba(255, 255, 255, 0.08);
        border: 1px solid rgba(255, 255, 255, 0.1);
        color: #e5e7eb;
        border-radius: 7px;
        width: 24px;
        height: 24px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
        font-size: 13px;
        padding: 0;
        transition: background 0.15s ease;
      }
      .ssb-collapse-btn:hover {
        background: rgba(255, 255, 255, 0.18);
      }
      .ssb-body {
        padding: 11px 12px 12px;
        display: flex;
        flex-direction: column;
        gap: 9px;
      }
      #seven-speaking-bot-controls.is-collapsed .ssb-body {
        display: none;
      }
      .ssb-primary-row {
        display: grid;
        grid-template-columns: 1.2fr 1fr;
        gap: 7px;
      }
      .ssb-grid-row {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 7px;
      }
      .ssb-btn {
        appearance: none;
        border: 1px solid rgba(255, 255, 255, 0.12);
        background: rgba(255, 255, 255, 0.06);
        color: #f3f4f6;
        border-radius: 9px;
        padding: 7px 10px;
        font-size: 12px;
        font-weight: 500;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 6px;
        transition: all 0.16s ease;
        text-align: center;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .ssb-btn:hover:not(:disabled) {
        background: rgba(255, 255, 255, 0.13);
        border-color: rgba(255, 255, 255, 0.24);
        transform: translateY(-1px);
      }
      .ssb-btn:active:not(:disabled) {
        transform: translateY(0);
      }
      .ssb-btn:disabled {
        opacity: 0.5;
        cursor: not-allowed;
      }
      .ssb-btn-start {
        background: linear-gradient(135deg, #10b981, #059669);
        border-color: rgba(16, 185, 129, 0.5);
        color: #fff;
        font-weight: 600;
        box-shadow: 0 4px 12px rgba(16, 185, 129, 0.25);
      }
      .ssb-btn-start:hover:not(:disabled) {
        background: linear-gradient(135deg, #34d399, #10b981);
      }
      .ssb-btn-stop {
        background: linear-gradient(135deg, #ef4444, #dc2626);
        border-color: rgba(239, 68, 68, 0.5);
        color: #fff;
        font-weight: 600;
        box-shadow: 0 4px 12px rgba(239, 68, 68, 0.25);
      }
      .ssb-btn-stop:hover:not(:disabled) {
        background: linear-gradient(135deg, #f87171, #ef4444);
      }
      .ssb-btn-active {
        background: rgba(99, 102, 241, 0.26);
        border-color: rgba(129, 140, 248, 0.55);
        color: #e0e7ff;
      }
      .ssb-btn-active:hover:not(:disabled) {
        background: rgba(99, 102, 241, 0.36);
      }
      .ssb-btn-key-ok {
        border-color: rgba(16, 185, 129, 0.4);
        color: #a7f3d0;
      }
      .ssb-btn-key-warn {
        border-color: rgba(245, 158, 11, 0.55);
        background: rgba(245, 158, 11, 0.16);
        color: #fde68a;
      }
      .ssb-status-card {
        background: rgba(0, 0, 0, 0.32);
        border: 1px solid rgba(255, 255, 255, 0.08);
        border-radius: 9px;
        padding: 8px 10px;
        display: flex;
        flex-direction: column;
        gap: 6px;
      }
      .ssb-status-text {
        color: #e5e7eb;
        font-size: 12px;
        word-break: break-word;
      }
      .ssb-status-text.is-error {
        color: #fca5a5;
      }
      .ssb-progress-track {
        width: 100%;
        height: 5px;
        background: rgba(255, 255, 255, 0.1);
        border-radius: 999px;
        overflow: hidden;
        display: none;
      }
      .ssb-progress-track.is-visible {
        display: block;
      }
      .ssb-progress-fill {
        height: 100%;
        width: 0%;
        background: linear-gradient(90deg, #6366f1, #10b981);
        border-radius: 999px;
        transition: width 0.35s ease;
      }
    `;
    document.head.appendChild(style);
  }

  function updateControls() {
    if (!controlPanel) {
      return;
    }

    const dot = controlPanel.querySelector('[data-role="dot"]');
    const stopButton = controlPanel.querySelector('[data-action="toggle"]');
    const slowButton = controlPanel.querySelector('[data-action="slow"]');
    const paceButton = controlPanel.querySelector('[data-action="pace"]');
    const slowTimeButton = controlPanel.querySelector('[data-action="slow-time"]');
    const timingButton = controlPanel.querySelector('[data-action="timing"]');
    const keyButton = controlPanel.querySelector('[data-action="key"]');
    const status = controlPanel.querySelector('[data-role="status"]');
    const progressTrack = controlPanel.querySelector('[data-role="progress-track"]');
    const progressFill = controlPanel.querySelector('[data-role="progress-fill"]');

    const isActivelyRunning = running && !stopRequested;
    dot.className = 'ssb-dot' + (lastError ? ' is-error' : isActivelyRunning ? ' is-running' : '');

    stopButton.disabled = running && stopRequested;
    stopButton.className = 'ssb-btn ' + (isActivelyRunning ? 'ssb-btn-stop' : 'ssb-btn-start');
    stopButton.textContent = running
      ? stopRequested ? '⏳ Arrêt…' : '⏹ Arrêter'
      : '▶ Démarrer';

    slowButton.className = 'ssb-btn' + (slowMode ? ' ssb-btn-active' : '');
    slowButton.textContent = `⚡ Auto : ${slowMode ? 'ON' : 'OFF'}`;

    paceButton.className = 'ssb-btn' + (paceSlowMode ? ' ssb-btn-active' : '');
    paceButton.textContent = `🐢 Lent : ${paceSlowMode ? 'ON' : 'OFF'}`;

    slowTimeButton.textContent = `⏱ Lent ${formatSecondsCompact(slowMinSec)}-${formatSecondsCompact(slowMaxSec)}`;
    timingButton.textContent = `📖 Lecture ${formatSecondsCompact(readingSec)}`;

    keyButton.className = 'ssb-btn ' + (geminiApiKey ? 'ssb-btn-key-ok' : 'ssb-btn-key-warn');
    keyButton.textContent = geminiApiKey ? '🔑 Gemini ✓' : '🔑 Clé !';

    const text = lastError || statusMessage || (isActivelyRunning ? 'En cours…' : 'En pause');
    status.className = 'ssb-status-text' + (lastError ? ' is-error' : '');
    status.textContent = text;
    status.title = text;

    if (countdownProgress && isActivelyRunning) {
      progressTrack.classList.add('is-visible');
      const pct = Math.max(0, Math.min(100, Math.round(countdownProgress.fraction * 100)));
      progressFill.style.width = `${pct}%`;
    } else {
      progressTrack.classList.remove('is-visible');
      progressFill.style.width = '0%';
    }
  }

  function stopAutomation(message = 'Arrêté') {
    stopRequested = true;
    runEpoch += 1;
    running = false;
    countdownProgress = null;
    statusMessage = message;
    sessionStorage.setItem(STOPPED_SESSION_KEY, 'true');

    for (const cancel of [...stopWaiters]) {
      cancel();
    }

    updateControls();
  }

  let runEpoch = 0;

  function isCurrentEpoch(epoch) {
    return epoch === runEpoch && !stopRequested;
  }

  function startAutomation() {
    runEpoch += 1;
    const myEpoch = runEpoch;

    for (const cancel of [...stopWaiters]) {
      cancel();
    }

    stopRequested = false;
    lastError = '';
    countdownProgress = null;
    statusMessage = 'Démarrage…';
    sessionStorage.removeItem(STOPPED_SESSION_KEY);
    running = true;
    updateControls();

    routes(myEpoch)
      .catch(error => {
        if (error !== STOPPED && myEpoch === runEpoch) {
          console.error('7Speaking Bot stopped because of an error:', error);
          lastError = error instanceof Error ? error.message : String(error);
          countdownProgress = null;
          updateControls();
        }
      })
      .finally(() => {
        if (myEpoch === runEpoch) {
          running = false;
          countdownProgress = null;
          updateControls();
        }
      });
  }

  function makePanelDraggable(panel, handle) {
    let dragging = false;
    let startX = 0;
    let startY = 0;
    let startLeft = 0;
    let startTop = 0;

    handle.addEventListener('mousedown', e => {
      if (e.target.closest('button')) return;
      dragging = true;
      const rect = panel.getBoundingClientRect();
      startX = e.clientX;
      startY = e.clientY;
      startLeft = rect.left;
      startTop = rect.top;
      panel.style.right = 'auto';
      panel.style.left = `${startLeft}px`;
      panel.style.top = `${startTop}px`;
      e.preventDefault();
    });

    window.addEventListener('mousemove', e => {
      if (!dragging) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      const nextLeft = Math.max(8, Math.min(window.innerWidth - panel.offsetWidth - 8, startLeft + dx));
      const nextTop = Math.max(8, Math.min(window.innerHeight - 48, startTop + dy));
      panel.style.left = `${nextLeft}px`;
      panel.style.top = `${nextTop}px`;
    });

    window.addEventListener('mouseup', () => {
      dragging = false;
    });
  }

  function createControlPanel() {
    if (controlPanel || !document.body) {
      return;
    }

    injectBotStyles();

    controlPanel = document.createElement('div');
    controlPanel.id = 'seven-speaking-bot-controls';

    const header = document.createElement('div');
    header.className = 'ssb-header';
    header.title = 'Glisser pour déplacer le panneau';

    const titleWrap = document.createElement('div');
    titleWrap.className = 'ssb-title-wrap';

    const dot = document.createElement('span');
    dot.dataset.role = 'dot';
    dot.className = 'ssb-dot';

    const titleText = document.createElement('span');
    titleText.textContent = '7Speaking AI';

    const verBadge = document.createElement('span');
    verBadge.className = 'ssb-badge-ver';
    verBadge.textContent = 'v7.22';

    titleWrap.append(dot, titleText, verBadge);

    const collapseButton = document.createElement('button');
    collapseButton.type = 'button';
    collapseButton.className = 'ssb-collapse-btn';
    collapseButton.textContent = '—';
    collapseButton.title = 'Réduire / Agrandir';
    collapseButton.addEventListener('click', () => {
      isPanelCollapsed = !isPanelCollapsed;
      controlPanel.classList.toggle('is-collapsed', isPanelCollapsed);
      collapseButton.textContent = isPanelCollapsed ? '+' : '—';
    });

    header.append(titleWrap, collapseButton);

    const body = document.createElement('div');
    body.className = 'ssb-body';

    const primaryRow = document.createElement('div');
    primaryRow.className = 'ssb-primary-row';

    const stopButton = document.createElement('button');
    stopButton.type = 'button';
    stopButton.className = 'ssb-btn ssb-btn-start';
    stopButton.dataset.action = 'toggle';
    stopButton.addEventListener('click', () => {
      if (running && !stopRequested) {
        stopAutomation();
      } else {
        startAutomation();
      }
    });

    const slowButton = document.createElement('button');
    slowButton.type = 'button';
    slowButton.className = 'ssb-btn';
    slowButton.dataset.action = 'slow';
    slowButton.title = 'Enchaîne automatiquement les questions et les tests';
    slowButton.addEventListener('click', () => {
      slowMode = !slowMode;
      sessionStorage.setItem(SLOW_SESSION_KEY, String(slowMode));
      updateControls();
    });

    primaryRow.append(stopButton, slowButton);

    const row2 = document.createElement('div');
    row2.className = 'ssb-grid-row';

    const paceButton = document.createElement('button');
    paceButton.type = 'button';
    paceButton.className = 'ssb-btn';
    paceButton.dataset.action = 'pace';
    paceButton.title = 'Active ou désactive la pause aléatoire entre chaque action';
    paceButton.addEventListener('click', () => {
      paceSlowMode = !paceSlowMode;
      sessionStorage.setItem(PACE_SESSION_KEY, String(paceSlowMode));
      updateControls();
    });

    function promptSlowDuration() {
      const minAnswer = window.prompt(
        'Mode lent — durée MINIMUM entre 2 itérations (ex: 60, 1m, 1m30s) :',
        formatSecondsCompact(slowMinSec)
      );
      if (minAnswer === null) return;

      const maxAnswer = window.prompt(
        'Mode lent — durée MAXIMUM entre 2 itérations (ex: 150, 2m30s, 3m) :',
        formatSecondsCompact(slowMaxSec)
      );
      if (maxAnswer === null) return;

      const parsedMin = parseDurationToSeconds(minAnswer, slowMinSec);
      const parsedMax = parseDurationToSeconds(maxAnswer, slowMaxSec);

      saveTimingSettings(parsedMin, Math.max(parsedMin, parsedMax), readingSec);
      lastError = '';
      statusMessage = `Temps du mode lent : ${formatSecondsCompact(slowMinSec)} à ${formatSecondsCompact(slowMaxSec)}.`;
      updateControls();
    }

    const slowTimeButton = document.createElement('button');
    slowTimeButton.type = 'button';
    slowTimeButton.className = 'ssb-btn';
    slowTimeButton.dataset.action = 'slow-time';
    slowTimeButton.title = 'Modifier l’intervalle min/max du mode lent';
    slowTimeButton.addEventListener('click', promptSlowDuration);

    row2.append(paceButton, slowTimeButton);

    const row3 = document.createElement('div');
    row3.className = 'ssb-grid-row';

    const timingButton = document.createElement('button');
    timingButton.type = 'button';
    timingButton.className = 'ssb-btn';
    timingButton.dataset.action = 'timing';
    timingButton.title = 'Modifier le temps de lecture/vidéo avant le test';
    timingButton.addEventListener('click', () => {
      const readAnswer = window.prompt(
        'Mode lecture / vidéo — durée avant le test (ex: 300, 5m, 3m) :',
        formatSecondsCompact(readingSec)
      );
      if (readAnswer === null) return;

      const parsedRead = parseDurationToSeconds(readAnswer, readingSec);
      saveTimingSettings(slowMinSec, slowMaxSec, parsedRead);
      lastError = '';
      statusMessage = `Temps de lecture / vidéo : ${formatSecondsCompact(readingSec)}.`;
      updateControls();
    });

    const keyButton = document.createElement('button');
    keyButton.type = 'button';
    keyButton.className = 'ssb-btn';
    keyButton.dataset.action = 'key';
    keyButton.title = 'Configurer la clé API et le modèle Gemini';
    keyButton.addEventListener('click', async () => {
      const enteredKey = window.prompt(
        'Entre ta clé API Gemini (Google AI Studio) :',
        geminiApiKey
      );
      if (enteredKey === null) {
        return;
      }
      const enteredModel = window.prompt(
        'Modèle Gemini à utiliser :',
        geminiModel || DEFAULT_MODEL
      );
      await saveSettings(enteredKey, enteredModel === null ? geminiModel : enteredModel);
      lastError = '';
      statusMessage = geminiApiKey ? 'Clé Gemini enregistrée.' : 'Clé Gemini effacée.';
      updateControls();
    });

    row3.append(timingButton, keyButton);

    const statusCard = document.createElement('div');
    statusCard.className = 'ssb-status-card';

    const status = document.createElement('span');
    status.dataset.role = 'status';
    status.className = 'ssb-status-text';

    const progressTrack = document.createElement('div');
    progressTrack.dataset.role = 'progress-track';
    progressTrack.className = 'ssb-progress-track';

    const progressFill = document.createElement('div');
    progressFill.dataset.role = 'progress-fill';
    progressFill.className = 'ssb-progress-fill';

    progressTrack.appendChild(progressFill);
    statusCard.append(status, progressTrack);

    body.append(primaryRow, row2, row3, statusCard);
    controlPanel.append(header, body);
    document.body.appendChild(controlPanel);

    makePanelDraggable(controlPanel, header);
    updateControls();
  }

  function isPath(regex) {
    return regex.test(location.pathname);
  }

  async function waitForQuerySelector(selector) {
    console.log(`Waiting for querySelector('${selector}')`);
    throwIfStopped();

    const existingElement = document.querySelector(selector);

    if (existingElement) {
      return existingElement;
    }

    return new Promise((resolve, reject) => {
      let interval;
      const cleanup = () => {
        clearInterval(interval);
        clearTimeout(timeout);
        stopWaiters.delete(cancel);
      };
      const cancel = () => {
        cleanup();
        reject(STOPPED);
      };
      const timeout = setTimeout(() => {
        cleanup();
        reject(new Error(`Timed out waiting for querySelector('${selector}')`));
      }, 15000);

      interval = setInterval(() => {
        if (stopRequested) {
          cancel();
          return;
        }

        const e = document.querySelector(selector);

        if (e) {
          cleanup();
          resolve(e);
        }
      }, 250);

      stopWaiters.add(cancel);
    });
  }

  function extractQuestionData() {
    const root =
      document.querySelector('.question-container') ||
      document.querySelector('.question_content') ||
      document.querySelector('.quiz__container') ||
      document.body;

    const promptText = (root.innerText || '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 3000);

    const choiceButtons = [...document.querySelectorAll('.answer-container button')].map((btn, idx) => ({
      index: idx,
      text: (btn.querySelector('.question__customLabel')?.innerText || btn.innerText || '').trim(),
      element: btn
    })).filter(item => item.text.length > 0);

    const variantLabels = [...document.querySelectorAll('.question_variant label')].map((lbl, idx) => ({
      index: idx,
      text: (lbl.innerText || '').trim(),
      element: lbl
    })).filter(item => item.text.length > 0);

    function queryAllDeep(selector, rootNode = document) {
      const results = [...rootNode.querySelectorAll(selector)];
      for (const el of rootNode.querySelectorAll('*')) {
        if (el.shadowRoot) {
          results.push(...queryAllDeep(selector, el.shadowRoot));
        }
      }
      return results;
    }

    const ignoredTypes = new Set(['hidden', 'checkbox', 'radio', 'submit', 'button', 'file', 'image', 'reset', 'search']);
    const textInputs = queryAllDeep('input, textarea, [contenteditable="true"]').filter(el => {
      if (el.disabled || el.readOnly || el.closest('#seven-speaking-bot-controls')) return false;
      if (el.tagName === 'INPUT') {
        const type = (el.getAttribute('type') || 'text').toLowerCase();
        if (ignoredTypes.has(type)) return false;
      }
      const placeholder = (el.getAttribute('placeholder') || el.getAttribute('aria-label') || '').toLowerCase();
      if (placeholder.includes('recherch') || placeholder.includes('search')) return false;
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    });

    return {
      promptText,
      choiceButtons,
      variantLabels,
      textInputs
    };
  }

  async function askGeminiForAnswer(questionData) {
    throwIfStopped();

    if (!geminiApiKey) {
      throw new Error('Clé API Gemini manquante. Clique sur "Clé Gemini !" pour la configurer.');
    }

    const optionsList = (
      questionData.choiceButtons.length > 0
        ? questionData.choiceButtons
        : questionData.variantLabels
    ).map((opt, i) => `${i + 1}: ${opt.text}`);

    const hasTextInput = questionData.textInputs.length > 0;
    const contextSection = capturedLessonContext
      ? '\nTexte et analyse de la leçon (récupérés avant le test) :\n' + capturedLessonContext
      : '';

    const instructions = [
      'Tu es un assistant qui répond à des questions de quiz ou d\'exercice en t\'appuyant en priorité sur le texte et l\'analyse de la leçon si fournis.',
      'Réponds UNIQUEMENT par un objet JSON valide, sans balises markdown ni texte autour.',
      'Formats attendus :',
      hasTextInput
        ? '- Cette question demande une saisie texte libre : {"choiceIndex": null, "answerText": "uniquement le mot ou texte exact à écrire dans le champ, sans phrase ni explication"}'
        : '- Pour un choix parmi des options numérotées : {"choiceIndex": 1, "answerText": "..."} (où choiceIndex commence à 1)',
      '- Respecte strictement les indices éventuels (ex: première lettre demandée, temps du verbe, singulier/pluriel).',
      contextSection,
      '',
      'Contenu de la question :',
      questionData.promptText,
      optionsList.length > 0 && !hasTextInput ? '\nOptions disponibles :\n' + optionsList.join('\n') : ''
    ].join('\n');

    const url = `${GEMINI_ENDPOINT}/${encodeURIComponent(geminiModel)}:generateContent?key=${encodeURIComponent(geminiApiKey)}`;

    statusMessage = 'Envoi de la question à Gemini…';
    updateControls();

    const payload = JSON.stringify({
      contents: [
        {
          parts: [{ text: instructions }]
        }
      ],
      generationConfig: {
        temperature: 0.1,
        responseMimeType: 'application/json'
      }
    });

    let response;
    const retryDelaysMs = [1200, 2500, 5000];

    for (let attempt = 0; attempt <= retryDelaysMs.length; attempt += 1) {
      throwIfStopped();

      if (attempt > 0) {
        statusMessage = `Surcharge Gemini (503) — nouvel essai ${attempt}/${retryDelaysMs.length}…`;
        updateControls();
        await wait(retryDelaysMs[attempt - 1]);
      }

      response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: payload
      });

      throwIfStopped();

      if (response.status !== 503 && response.status !== 429) {
        break;
      }

      if (attempt === retryDelaysMs.length) {
        const errText = await response.text().catch(() => '');
        throw new Error(`Erreur API Gemini (${response.status}): ${errText.slice(0, 200)}`);
      }
    }

    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      throw new Error(`Erreur API Gemini (${response.status}): ${errText.slice(0, 200)}`);
    }

    const data = await response.json();
    const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';

    if (!rawText) {
      throw new Error('Réponse Gemini vide.');
    }

    const cleaned = rawText.replace(/^```json\s*/i, '').replace(/^```\s*/i, '').replace(/```\s*$/i, '').trim();
    return JSON.parse(cleaned);
  }

  function findReactProps(el) {
    if (!el) return null;
    for (const key of Object.keys(el)) {
      if (
        key.startsWith('__reactProps$') ||
        key.startsWith('__reactInternalInstance$') ||
        key.startsWith('__reactFiber$')
      ) {
        let cur = el[key];
        if (cur && typeof cur === 'object' && 'onChange' in cur) {
          return cur;
        }
        let hops = 0;
        while (cur && hops < 12) {
          if (cur.memoizedProps && typeof cur.memoizedProps.onChange === 'function') {
            return cur.memoizedProps;
          }
          cur = cur.return;
          hops += 1;
        }
      }
    }
    return null;
  }

  function getInputCurrentText(input) {
    if (!input) return '';
    if (input.isContentEditable) return (input.textContent || '').trim();
    return (input.value || '').trim();
  }

  function setNativeInputValue(input, value) {
    throwIfStopped();
    input.scrollIntoView({ block: 'center', behavior: 'instant' });
    input.focus();
    input.click();

    if (input.isContentEditable) {
      input.textContent = '';
      try {
        document.execCommand('selectAll', false, null);
        document.execCommand('insertText', false, value);
      } catch (_) {}
      if (getInputCurrentText(input) !== value) {
        input.textContent = value;
      }
      input.dispatchEvent(new InputEvent('input', { bubbles: true, data: value, inputType: 'insertText' }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
      return getInputCurrentText(input) === value;
    }

    // Method 1: Native browser selection + execCommand('insertText') which triggers genuine trusted-like React input events
    try {
      input.select();
      document.execCommand('selectAll', false, null);
      document.execCommand('delete', false, null);
      document.execCommand('insertText', false, value);
    } catch (_) {}

    if (getInputCurrentText(input) !== value) {
      const proto = input.tagName === 'TEXTAREA'
        ? window.HTMLTextAreaElement.prototype
        : window.HTMLInputElement.prototype;
      const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');

      if (descriptor && descriptor.set) {
        descriptor.set.call(input, value);
      } else {
        input.value = value;
      }

      const tracker = input._valueTracker;
      if (tracker && typeof tracker.setValue === 'function') {
        tracker.setValue('__force_react_update__');
      }

      input.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, cancelable: true, data: value, inputType: 'insertText' }));
      input.dispatchEvent(new InputEvent('input', { bubbles: true, data: value, inputType: 'insertText' }));
    }

    const reactProps = findReactProps(input) || findReactProps(input.parentElement);
    if (reactProps && typeof reactProps.onChange === 'function') {
      try {
        reactProps.onChange({
          target: input,
          currentTarget: input
        });
      } catch (_) {}
    }

    input.dispatchEvent(new Event('change', { bubbles: true }));
    return getInputCurrentText(input).length > 0;
  }

  async function applyGeminiAnswer(questionData, geminiResult) {
    throwIfStopped();
    statusMessage = 'Renvoi de la réponse sur la page…';
    updateControls();

    const options =
      questionData.choiceButtons.length > 0
        ? questionData.choiceButtons
        : questionData.variantLabels;

    if (questionData.textInputs.length > 0) {
      let textToFill = '';
      if (typeof geminiResult.answerText === 'string' && geminiResult.answerText.trim()) {
        textToFill = geminiResult.answerText.trim();
      } else if (typeof geminiResult.choiceIndex === 'number' && options[geminiResult.choiceIndex - 1]) {
        textToFill = options[geminiResult.choiceIndex - 1].text.trim();
      }

      if (textToFill) {
        const targetInput = questionData.textInputs[0];
        const filled = setNativeInputValue(targetInput, textToFill);
        await wait(350);
        if (!filled || getInputCurrentText(targetInput).length === 0) {
          throw new Error(`Le champ texte est resté vide (réponse prévue : "${textToFill}").`);
        }
        return;
      }
    }

    if (typeof geminiResult.choiceIndex === 'number' && options.length > 0) {
      const target = options[geminiResult.choiceIndex - 1];
      if (target && target.element) {
        clickElement(target.element);
        await wait(250);
        return;
      }
    }

    if (typeof geminiResult.answerText === 'string' && geminiResult.answerText.trim()) {
      const normalizedAnswer = geminiResult.answerText.trim().toLowerCase();

      if (options.length > 0) {
        const matchedOption = options.find(
          opt =>
            opt.text.toLowerCase() === normalizedAnswer ||
            opt.text.toLowerCase().includes(normalizedAnswer) ||
            normalizedAnswer.includes(opt.text.toLowerCase())
        );
        if (matchedOption && matchedOption.element) {
          clickElement(matchedOption.element);
          await wait(250);
          return;
        }
      }

      if (questionData.textInputs.length > 0) {
        setNativeInputValue(questionData.textInputs[0], geminiResult.answerText.trim());
        await wait(300);
        return;
      }
    }

    throw new Error('Impossible d\'appliquer la réponse renvoyée par Gemini sur la page.');
  }

  async function clickSubmitOrNextIfPresent() {
    const submitBtn =
      document.querySelector('.question__form button[type="submit"]') ||
      document.querySelector('.buttons_container button:last-child');

    if (submitBtn && !submitBtn.disabled) {
      clickElement(submitBtn);
      await wait(600);
    }
  }

  let lastQuestionKey = '';
  let sameQuestionAttempts = 0;

  async function waitCountdown(totalSeconds, labelPrefix, epoch = runEpoch) {
    let remainingSec = totalSeconds;
    while (remainingSec > 0) {
      if (!isCurrentEpoch(epoch)) throw STOPPED;
      const rMin = Math.floor(remainingSec / 60);
      const rSec = remainingSec % 60;
      const remFmt = rMin > 0 ? `${rMin}m${String(rSec).padStart(2, '0')}s` : `${rSec}s`;
      countdownProgress = {
        fraction: totalSeconds > 0 ? (totalSeconds - remainingSec) / totalSeconds : 1,
        label: labelPrefix
      };
      statusMessage = `${labelPrefix} — lancement du test dans ${remFmt}…`;
      updateControls();
      const stepMs = Math.min(1000, remainingSec * 1000);
      await wait(stepMs);
      remainingSec -= 1;
    }
    countdownProgress = null;
    updateControls();
  }

  function hasVideoOrTextContent() {
    const hasVideo = Boolean(
      document.querySelector('video, iframe[src*="youtube"], iframe[src*="vimeo"], [class*="video"], [class*="player"]')
    );
    const bodyText = (document.body?.innerText || '').trim();
    const articleEl = document.querySelector('article, [class*="article"], [class*="transcript"], [class*="reading"], [class*="text-content"], .document__content, .lesson__content');
    const articleText = (articleEl?.innerText || '').trim();
    const hasSubstantialText = articleText.length >= 250 || (!document.querySelector('.quiz__container, .question-container, .question_content') && bodyText.length >= 600);
    return { hasVideo, hasSubstantialText };
  }

  function extractLessonTextSnapshot() {
    const root =
      document.querySelector('article, [class*="article"], [class*="transcript"], [class*="reading"], [class*="text-content"], .document__content, .lesson__content') ||
      document.querySelector('main') ||
      document.body;

    const raw = (root?.innerText || '')
      .replace(/\n{3,}/g, '\n\n')
      .replace(/[ \t]+/g, ' ')
      .trim();

    return raw.slice(0, 8000);
  }

  async function analyzeLessonContextWithGemini(snapshotText, epoch = runEpoch) {
    if (!snapshotText || snapshotText.length < 100 || !geminiApiKey) {
      return '';
    }
    if (!isCurrentEpoch(epoch)) throw STOPPED;

    statusMessage = `Analyse du texte / contenu pendant la pause (${formatSecondsCompact(readingSec)})…`;
    updateControls();

    const prompt = [
      'Analyse ce texte / contenu de leçon ou vidéo et résume les idées clés, le vocabulaire important, les expressions idiomatiques et les faits précis utiles pour répondre à un quiz ou un exercice de compréhension.',
      'Sois concis, clair et structuré.',
      '',
      'Contenu :',
      snapshotText
    ].join('\n');

    const url = `${GEMINI_ENDPOINT}/${encodeURIComponent(geminiModel)}:generateContent?key=${encodeURIComponent(geminiApiKey)}`;
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.2 }
      })
    });

    if (!response.ok) {
      return '';
    }

    const data = await response.json();
    const analysis = (data?.candidates?.[0]?.content?.parts?.[0]?.text || '').trim();
    return analysis.slice(0, 4000);
  }

  async function waitFiveMinutesBeforeTestIfNeeded(epoch = runEpoch) {
    const { hasVideo, hasSubstantialText } = hasVideoOrTextContent();
    if (!hasVideo && !hasSubstantialText) {
      return;
    }

    const snapshot = extractLessonTextSnapshot();
    if (snapshot) {
      capturedLessonContext = snapshot.slice(0, 4000);
      try {
        sessionStorage.setItem(LESSON_CONTEXT_SESSION_KEY, capturedLessonContext);
      } catch (_) {}
    }

    const readLabelCompact = formatSecondsCompact(readingSec);
    const modeLabel = hasVideo ? `Vidéo en cours (${readLabelCompact})` : `Lecture du texte (${readLabelCompact})`;
    const countdownPromise = waitCountdown(readingSec, modeLabel, epoch);
    const analysisPromise = analyzeLessonContextWithGemini(snapshot, epoch)
      .then(summary => {
        if (summary && isCurrentEpoch(epoch)) {
          capturedLessonContext = `${capturedLessonContext}\n\n--- Analyse du texte ---\n${summary}`.slice(0, 6000);
          try {
            sessionStorage.setItem(LESSON_CONTEXT_SESSION_KEY, capturedLessonContext);
          } catch (_) {}
        }
      })
      .catch(() => {});

    await countdownPromise;
    await analysisPromise;
  }

  async function waitBetweenIterations(epoch = runEpoch) {
    if (!paceSlowMode) {
      await wait(700);
      return;
    }
    const minMs = Math.max(1, slowMinSec) * 1000;
    const maxMs = Math.max(minMs, slowMaxSec * 1000);
    const delayMs = Math.floor(minMs + Math.random() * (maxMs - minMs + 1));
    const totalSec = Math.round(delayMs / 1000);
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    const formatted = mins > 0 ? `${mins}m${String(secs).padStart(2, '0')}s` : `${secs}s`;

    let remainingSec = totalSec;
    while (remainingSec > 0) {
      if (!isCurrentEpoch(epoch)) throw STOPPED;
      const rMin = Math.floor(remainingSec / 60);
      const rSec = remainingSec % 60;
      const remFmt = rMin > 0 ? `${rMin}m${String(rSec).padStart(2, '0')}s` : `${rSec}s`;
      countdownProgress = {
        fraction: totalSec > 0 ? (totalSec - remainingSec) / totalSec : 1,
        label: 'Mode lent'
      };
      statusMessage = `Mode lent (${formatted}) — prochaine action dans ${remFmt}…`;
      updateControls();
      const stepMs = Math.min(1000, remainingSec * 1000);
      await wait(stepMs);
      remainingSec -= 1;
    }
    countdownProgress = null;
    updateControls();
  }

  function parseDurationToSeconds(rawInput, fallbackSeconds) {
    if (rawInput === null || rawInput === undefined) return fallbackSeconds;
    const str = String(rawInput).trim().toLowerCase().replace(/,/g, '.');
    if (!str) return fallbackSeconds;

    // Format mm:ss or hh:mm:ss
    if (/^\d+(?::\d{1,2}){1,2}$/.test(str)) {
      const parts = str.split(':').map(n => Number.parseInt(n, 10));
      if (parts.length === 2) {
        return Math.max(1, parts[0] * 60 + parts[1]);
      }
      if (parts.length === 3) {
        return Math.max(1, parts[0] * 3600 + parts[1] * 60 + parts[2]);
      }
    }

    // Format with m / min and/or s / sec
    const minMatch = str.match(/(\d+(?:\.\d+)?)\s*(?:m|min|mins|minute|minutes)\b/);
    const secMatch = str.match(/(\d+(?:\.\d+)?)\s*(?:s|sec|secs|seconde|secondes)\b/);
    if (minMatch || secMatch) {
      const mins = minMatch ? Number.parseFloat(minMatch[1]) : 0;
      const secs = secMatch ? Number.parseFloat(secMatch[1]) : 0;
      const total = Math.round(mins * 60 + secs);
      return total >= 1 ? total : fallbackSeconds;
    }

    // Plain number in seconds
    const num = Number.parseFloat(str);
    if (Number.isFinite(num) && !Number.isNaN(num) && num >= 1) {
      return Math.round(num);
    }

    return fallbackSeconds;
  }

  function formatSecondsCompact(totalSec) {
    const safe = Math.max(0, Math.round(totalSec));
    const mins = Math.floor(safe / 60);
    const secs = safe % 60;
    if (mins > 0 && secs > 0) return `${mins}m${String(secs).padStart(2, '0')}s`;
    if (mins > 0) return `${mins}m`;
    return `${secs}s`;
  }

  function saveTimingSettings(newMinSec, newMaxSec, newReadSec) {
    slowMinSec = Math.max(1, Math.min(7200, Math.round(newMinSec)));
    slowMaxSec = Math.max(slowMinSec, Math.min(7200, Math.round(newMaxSec)));
    readingSec = Math.max(1, Math.min(7200, Math.round(newReadSec)));
    try {
      sessionStorage.setItem(SLOW_MIN_SEC_KEY, String(slowMinSec));
      sessionStorage.setItem(SLOW_MAX_SEC_KEY, String(slowMaxSec));
      sessionStorage.setItem(READ_SEC_KEY, String(readingSec));
    } catch (_) {}
  }

  function getQuestionKey(questionData) {
    const optionsSig = (
      questionData.choiceButtons.length > 0
        ? questionData.choiceButtons
        : questionData.variantLabels
    ).map(o => o.text).join('|');
    return `${location.pathname}|${questionData.promptText.slice(0, 500)}|${optionsSig}`;
  }

  function findActionButton(pattern) {
    return [...document.querySelectorAll('button, a[role="button"]')].find(btn => {
      if (btn.disabled || btn.closest('#seven-speaking-bot-controls')) return false;
      const rect = btn.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return false;
      const label = (btn.innerText || btn.getAttribute('aria-label') || '').trim().toLowerCase();
      return pattern.test(label);
    });
  }

  async function clickValidateIfAvailable() {
    const validateBtn =
      document.querySelector('.question__form button[type="submit"]') ||
      findActionButton(/^(valider|validate|soumettre|submit|vérifier|verifier|check)$/);

    if (validateBtn && !validateBtn.disabled) {
      clickElement(validateBtn);
      await wait(700);
      return true;
    }
    return false;
  }

  async function clickNextIfAvailable() {
    const nextBtn = findActionButton(/^(suivant|next|continuer|continue|question suivante|next question)$/);
    if (nextBtn) {
      clickElement(nextBtn);
      await wait(800);
      return true;
    }

    const fallbackSubmit = document.querySelector('.buttons_container button:last-child');
    if (fallbackSubmit && !fallbackSubmit.disabled && !fallbackSubmit.closest('#seven-speaking-bot-controls')) {
      clickElement(fallbackSubmit);
      await wait(800);
      return true;
    }

    return false;
  }

  function isTestFinishedScreen() {
    if (document.querySelector('.result-container, [class*="resultContainer"], [class*="result-container"], [class*="summary"], [class*="score"]')) {
      const text = (document.body.innerText || '').toLowerCase();
      if (
        text.includes('résultat') ||
        text.includes('score') ||
        text.includes('terminé') ||
        text.includes('félicitations') ||
        text.includes('completed') ||
        text.includes('votre note')
      ) {
        return true;
      }
    }
    return Boolean(findActionButton(/^(terminer|finish|test suivant|next test|nouveau test|retour à l'accueil|back to home|continuer vers|activité suivante|next activity)$/));
  }

  async function advanceToNextTestIfFinished() {
    const nextModuleBtn = findActionButton(/^(test suivant|next test|nouveau test|activité suivante|next activity|continuer vers)$/);
    if (nextModuleBtn) {
      clickElement(nextModuleBtn);
      await wait(1200);
      return true;
    }

    const finishBtn = findActionButton(/^(terminer|finish|retour|back|accueil|home|retour à l'accueil|back to home)$/);
    if (finishBtn) {
      clickElement(finishBtn);
      await wait(1200);
      return true;
    }

    if (isTestFinishedScreen()) {
      if (isPath(/^\/workshop\/exams-tests/)) {
        const nextExam = document.querySelector('.lists .list__items:not(.done), .lists .list__items.active');
        if (nextExam) {
          clickElement(nextExam);
          await wait(1200);
          return true;
        }
      }
      location.href = 'https://user.7speaking.com/workshop/news-based-lessons/news-lessons';
      await wait(1500);
      return true;
    }

    return false;
  }

  async function waitForQuestionChange(previousKey, maxWaitMs = 5000) {
    const start = Date.now();
    while (Date.now() - start < maxWaitMs) {
      throwIfStopped();
      await wait(250);
      const currentData = extractQuestionData();
      const currentKey = getQuestionKey(currentData);
      if (currentKey !== previousKey || document.querySelector('.result-container')) {
        return true;
      }
    }
    return false;
  }

  function isQuestionAlreadyAnswered() {
    const nextBtn = findActionButton(/^(suivant|next|continuer|continue|question suivante|next question)$/);
    const hasCorrectionBanner = Boolean(
      document.querySelector('[class*="correct"], [class*="wrong"], [class*="error"], [class*="success"]')
    );
    return Boolean(nextBtn && hasCorrectionBanner);
  }

  async function solveCurrentQuestion(epoch = runEpoch) {
    if (!isCurrentEpoch(epoch)) throw STOPPED;
    await wait(500);
    if (!isCurrentEpoch(epoch)) throw STOPPED;

    if (await advanceToNextTestIfFinished()) {
      statusMessage = 'Test terminé — passage au suivant.';
      updateControls();
      if (slowMode && isCurrentEpoch(epoch)) {
        await routes(epoch);
      } else {
        stopAutomation('Test terminé — passage au suivant.');
      }
      return;
    }

    const questionData = extractQuestionData();
    const key = getQuestionKey(questionData);

    if (isQuestionAlreadyAnswered()) {
      const moved = await clickNextIfAvailable();
      if (moved && slowMode && isCurrentEpoch(epoch)) {
        await waitBetweenIterations(epoch);
        await solveCurrentQuestion(epoch);
        return;
      }
      stopAutomation(moved ? 'Passage à la question suivante.' : 'Clique sur Suivant pour continuer.');
      return;
    }

    if (key === lastQuestionKey) {
      sameQuestionAttempts += 1;
      const moved = (await clickValidateIfAvailable()) || (await clickNextIfAvailable()) || (await advanceToNextTestIfFinished());
      if (moved || await waitForQuestionChange(key, 2500)) {
        sameQuestionAttempts = 0;
        if (slowMode && isCurrentEpoch(epoch)) {
          await waitBetweenIterations(epoch);
          await solveCurrentQuestion(epoch);
        } else {
          stopAutomation('Passage à la suite effectué.');
        }
        return;
      }
      if (sameQuestionAttempts >= 2) {
        sameQuestionAttempts = 0;
        if (await advanceToNextTestIfFinished()) {
          if (slowMode && isCurrentEpoch(epoch)) {
            await waitBetweenIterations(epoch);
            await routes(epoch);
          } else {
            stopAutomation('Test terminé — passage au suivant.');
          }
          return;
        }
        stopAutomation('Réponse envoyée — vérifie ou passe à la suite.');
        return;
      }
    } else {
      lastQuestionKey = key;
      sameQuestionAttempts = 0;
    }

    try {
      const geminiResult = await askGeminiForAnswer(questionData);
      if (!isCurrentEpoch(epoch)) throw STOPPED;
      await applyGeminiAnswer(questionData, geminiResult);
      if (!isCurrentEpoch(epoch)) throw STOPPED;

      await clickValidateIfAvailable();
      let changed = await waitForQuestionChange(key, 2000);

      if (!changed) {
        await clickNextIfAvailable();
        changed = await waitForQuestionChange(key, 2500);
      }

      if (!changed && document.querySelector('.result-container')) {
        await advanceToNextTestIfFinished();
        statusMessage = 'Test terminé — passage au suivant.';
        updateControls();
        if (slowMode && isCurrentEpoch(epoch)) {
          await routes(epoch);
        } else {
          stopAutomation('Test terminé — passage au suivant.');
        }
        return;
      }

      if (slowMode && isCurrentEpoch(epoch)) {
        statusMessage = changed ? 'Réponse validée — question suivante…' : 'Réponse envoyée — recherche du bouton suivant…';
        updateControls();
        await waitBetweenIterations(epoch);
        await solveCurrentQuestion(epoch);
      } else {
        stopAutomation(changed ? 'Réponse envoyée par Gemini.' : 'Réponse envoyée — vérifie ou passe à la suite.');
      }
    } catch (err) {
      if (err === STOPPED) throw err;
      lastQuestionKey = '';
      sameQuestionAttempts = 0;
      throw err;
    }
  }

  async function routes(epoch = runEpoch) {
    if (!isCurrentEpoch(epoch)) throw STOPPED;
    console.log(`Analysing current route`);

    function pickRandomElement(selectorList) {
      const candidates = [];
      const seen = new Set();
      for (const sel of selectorList) {
        for (const el of document.querySelectorAll(sel)) {
          if (seen.has(el)) continue;
          seen.add(el);
          if (el.disabled || el.closest('#seven-speaking-bot-controls')) continue;
          const rect = el.getBoundingClientRect();
          if (rect.width === 0 || rect.height === 0) continue;
          candidates.push(el);
        }
      }
      if (candidates.length === 0) return null;
      const idx = Math.floor(Math.random() * candidates.length);
      return candidates[idx];
    }

    const NEWS_LESSONS_URL = 'https://user.7speaking.com/workshop/news-based-lessons/news-lessons';

    if (isPath(/^\/home/)) {
      if (!slowMode) {
        stopAutomation('Ouvre une activité manuellement, puis clique sur Démarrer.');
        return;
      }
      statusMessage = 'Direction Actualités / Leçons…';
      updateControls();
      location.href = NEWS_LESSONS_URL;
      return;
    } else if (isPath(/^\/workshop\/news-based-lessons\/news-lessons/)) {
      if (!slowMode) {
        stopAutomation('Page Actualités / Leçons prête. Active Auto ou clique sur Démarrer.');
        return;
      }
      statusMessage = 'Recherche aléatoire d\'une leçon / test…';
      updateControls();
      await waitForQuerySelector('a[href*="/document/"], a[href*="/workshop/"], a[href*="/quiz"], [class*="card"] a, [class*="lesson"] a, [class*="news"] a, .MuiButtonBase-root');
      await wait(500);
      const randomLesson = pickRandomElement([
        'a[href*="/document/"]',
        'a[href*="/workshop/news-based-lessons/"]',
        'a[href*="/quiz"]',
        '[class*="card"] a',
        '[class*="lesson"] a',
        '[class*="news"] a',
        '.scrollableList .MuiButtonBase-root',
        '.MuiCard-root button, .MuiCard-root a'
      ]);
      if (!randomLesson) {
        stopAutomation('Aucune leçon ou test trouvé sur news-lessons.');
        return;
      }
      clickElement(randomLesson);
      await wait(1200);
      await routes(epoch);
    } else if (isPath(/^\/(news|actualites|actualités|lessons|lecons|leçons)/i)) {
      if (!slowMode) {
        stopAutomation('Ouvre une activité manuellement, puis clique sur Démarrer.');
        return;
      }
      statusMessage = 'Redirection vers Actualités / Leçons…';
      updateControls();
      location.href = NEWS_LESSONS_URL;
      return;
    } else if (isPath(/^\/workshop\/exams-tests/)) {
      const search = new URLSearchParams(location.search);
      if (search.has('id')) {
        await solveCurrentQuestion(epoch);
      } else {
        const nextExam = await waitForQuerySelector('.lists .list__items.active, .lists .list__items:not(.done)');
        await wait(400);
        clickElement(nextExam);
        await wait(400);
        const modalConfirmButton = document.querySelector('.confirmCloseDialog__buttons button:last-child');
        if (modalConfirmButton) {
          clickElement(modalConfirmButton);
        }
        await wait(1200);
        await routes(epoch);
      }
    } else if (isPath(/^\/workshop/)) {
      console.log(`Current route is /workshop`);

      await waitForQuerySelector('.banner');
      await wait(600);
      await waitFiveMinutesBeforeTestIfNeeded(epoch);

      const buttons = document.querySelectorAll('.bottom-pagination .pagination button');

      if (buttons.length > 0) {
        clickElement(buttons[buttons.length - 1]);
        await wait(300);
      }

      let quizButton = document.querySelector('.category-action-bottom button');

      if (!quizButton) {
        quizButton = document.querySelector('button.cardMode__goToQuiz:not(.finalCard__btns button)');
      }

      if (!quizButton) {
        if (slowMode) {
          location.href = 'https://user.7speaking.com/workshop/news-based-lessons/news-lessons';
          return;
        }
        stopAutomation('Bouton du quiz introuvable. Ouvre le quiz manuellement.');
        return;
      }

      await wait(300);
      clickElement(quizButton);

      await routes(epoch);
    } else if (isPath(/^\/document\/\d+/)) {
      console.log(`Current route is /document`);

      await wait(800);
      await waitFiveMinutesBeforeTestIfNeeded(epoch);

      const e = await waitForQuerySelector('.appBarTabs__testTab');
      await wait(300);
      clickElement(e);

      await routes(epoch);
    } else if (isPath(/^\/quiz/)) {
      console.log(`Current route is /quiz`);

      await waitForQuerySelector('.quiz__container');

      if (isTestFinishedScreen()) {
        if (slowMode) {
          statusMessage = 'Quiz terminé — passage au module suivant…';
          updateControls();
          await advanceToNextTestIfFinished();
          await routes(epoch);
        } else {
          stopAutomation('Quiz terminé.');
        }
      } else {
        await solveCurrentQuestion(epoch);
      }
    }
  }

  async function initialize() {
    await loadSettings();
    try {
      const savedCtx = sessionStorage.getItem(LESSON_CONTEXT_SESSION_KEY);
      if (savedCtx) {
        capturedLessonContext = savedCtx;
      }
    } catch (_) {}
    createControlPanel();

    if (!stopRequested) {
      startAutomation();
    }
  }

  if (document.readyState === 'loading') {
    window.addEventListener('DOMContentLoaded', initialize, { once: true });
  } else {
    initialize();
  }
})();
