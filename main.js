const {
  app,
  BaseWindow,
  BrowserWindow,
  Menu,
  Tray,
  WebContentsView,
  desktopCapturer,
  dialog,
  ipcMain,
  nativeImage,
  powerSaveBlocker,
  screen,
  session,
  shell,
} = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');

const TEAMS_URLS = {
  personal: 'https://teams.live.com/v2',
  work: 'https://teams.microsoft.com/v2',
};

const ICON_PATH = path.join(__dirname, 'assets', 'icon.png');
const IS_SNAP = Boolean(process.env.SNAP);
const LAUNCH_SCRIPT = path.join(__dirname, 'launch.sh');
const STATE_PATH = path.join(app.getPath('userData'), 'window-state.json');
const AUTOSTART_DIR = path.join(os.homedir(), '.config', 'autostart');
const AUTOSTART_FILE = path.join(AUTOSTART_DIR, 'my-teams.desktop');

// Enable native Wayland & PipeWire WebRTC screen capture before app ready.
if (process.platform === 'linux') {
  if (process.env.WAYLAND_DISPLAY || process.env.XDG_SESSION_TYPE === 'wayland') {
    app.commandLine.appendSwitch('ozone-platform-hint', 'auto');
  }
  app.commandLine.appendSwitch('enable-features', 'WebRTCPipeWireCapturer');
  app.commandLine.appendSwitch('enable-webrtc-pipewire-capturer');
}

const ALLOWED_HOST_SUFFIXES = [
  'teams.live.com',
  'teams.microsoft.com',
  'microsoft.com',
  'microsoftonline.com',
  'microsoft.net',
  'live.com',
  'windows.net',
  'skype.com',
  'office.com',
  'office365.com',
  'sharepoint.com',
  'msauth.net',
  'msftauth.net',
  'microsoftusercontent.com',
  'svc.ms',
];

const ALLOWED_PERMISSIONS = new Set([
  'media',
  'mediaKeySystem',
  'display-capture',
  'notifications',
  'clipboard-read',
  'clipboard-sanitized-write',
  'fullscreen',
  'openExternal',
  'pointerLock',
  'geolocation',
]);

const TITLEBAR_HEIGHT = 36;
const MIN_ZOOM = 0.5;
const MAX_ZOOM = 2.5;
const ZOOM_STEP = 0.1;

let mainWindow = null;
let titlebarView = null;
let teamsView = null;
let tray = null;
let baseTrayIcon = null;
let badgeTrayIcon = null;
let isQuitting = false;
let currentMode = 'work';
let alwaysOnTop = false;
let keepAwake = false;
let startMinimized = false;
let zoomFactor = 1.0;
let unreadCount = 0;
let sleepBlockerId = null;
let activePickerWindow = null;

function isAllowedUrl(urlString) {
  if (!urlString) return false;
  try {
    const parsed = new URL(urlString);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    const host = parsed.hostname.toLowerCase();
    return ALLOWED_HOST_SUFFIXES.some(
      (suffix) => host === suffix || host.endsWith('.' + suffix)
    );
  } catch {
    return false;
  }
}

function loadState() {
  try {
    const data = JSON.parse(fs.readFileSync(STATE_PATH, 'utf8'));
    const rawZoom = Number(data.zoomFactor);
    return {
      width: Number(data.width) || 1280,
      height: Number(data.height) || 820,
      x: typeof data.x === 'number' ? data.x : undefined,
      y: typeof data.y === 'number' ? data.y : undefined,
      maximized: Boolean(data.maximized),
      mode: data.mode === 'personal' ? 'personal' : 'work',
      alwaysOnTop: Boolean(data.alwaysOnTop),
      keepAwake: Boolean(data.keepAwake),
      startMinimized: Boolean(data.startMinimized),
      zoomFactor: Number.isFinite(rawZoom)
        ? Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, rawZoom))
        : 1.0,
    };
  } catch {
    return {
      width: 1280,
      height: 820,
      maximized: false,
      mode: 'work',
      alwaysOnTop: false,
      keepAwake: false,
      startMinimized: false,
      zoomFactor: 1.0,
    };
  }
}

function saveState() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  try {
    const bounds = mainWindow.getNormalBounds();
    fs.mkdirSync(path.dirname(STATE_PATH), { recursive: true });
    fs.writeFileSync(
      STATE_PATH,
      JSON.stringify(
        {
          ...bounds,
          maximized: mainWindow.isMaximized(),
          mode: currentMode,
          alwaysOnTop,
          keepAwake,
          startMinimized,
          zoomFactor: Math.round(zoomFactor * 100) / 100,
        },
        null,
        2
      )
    );
  } catch (err) {
    console.error('[teams-client] Failed to save window state:', err.message);
  }
}

function isAutostartEnabled() {
  if (IS_SNAP) return false;
  return fs.existsSync(AUTOSTART_FILE);
}

function writeAutostartFile() {
  if (IS_SNAP) return;
  fs.mkdirSync(AUTOSTART_DIR, { recursive: true });
  const execLine = startMinimized ? `${LAUNCH_SCRIPT} --minimized` : LAUNCH_SCRIPT;
  const content = [
    '[Desktop Entry]',
    'Type=Application',
    'Name=My Teams',
    'Comment=Personal Microsoft Teams client with Wayland/PipeWire screen sharing',
    `Exec=${execLine}`,
    `Icon=${ICON_PATH}`,
    'Terminal=false',
    'Categories=Network;InstantMessaging;Chat;VideoConference;',
    'X-GNOME-Autostart-enabled=true',
    '',
  ].join('\n');
  fs.writeFileSync(AUTOSTART_FILE, content, 'utf8');
}

function toggleAutostart() {
  try {
    if (isAutostartEnabled()) {
      fs.unlinkSync(AUTOSTART_FILE);
    } else {
      writeAutostartFile();
    }
  } catch (err) {
    console.error('[teams-client] Failed to update autostart:', err.message);
  }
  buildAppMenu();
  updateTrayMenu();
}

function toggleStartMinimized() {
  startMinimized = !startMinimized;
  saveState();
  if (isAutostartEnabled()) {
    try {
      writeAutostartFile();
    } catch (err) {
      console.error('[teams-client] Failed to rewrite autostart file:', err.message);
    }
  }
  buildAppMenu();
  updateTrayMenu();
}

function setKeepAwake(enabled) {
  keepAwake = Boolean(enabled);
  if (keepAwake) {
    if (sleepBlockerId === null || !powerSaveBlocker.isStarted(sleepBlockerId)) {
      sleepBlockerId = powerSaveBlocker.start('prevent-display-sleep');
    }
  } else if (sleepBlockerId !== null) {
    if (powerSaveBlocker.isStarted(sleepBlockerId)) {
      powerSaveBlocker.stop(sleepBlockerId);
    }
    sleepBlockerId = null;
  }
  saveState();
  buildAppMenu();
  updateTrayMenu();
}

function setAlwaysOnTop(enabled) {
  alwaysOnTop = Boolean(enabled);
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.setAlwaysOnTop(alwaysOnTop);
  }
  saveState();
  sendTitlebarState();
  buildAppMenu();
  updateTrayMenu();
}

function applyZoom(nextZoom) {
  zoomFactor = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(nextZoom * 100) / 100));
  if (teamsView && !teamsView.webContents.isDestroyed()) {
    teamsView.webContents.setZoomFactor(zoomFactor);
  }
  saveState();
}

function buildBadgeIcon(icon24) {
  const size = icon24.getSize();
  const bitmap = Buffer.from(icon24.toBitmap());
  const w = size.width;
  const h = size.height;
  const cx = w - 5;
  const cy = 5;
  const rOuter = 4.6;
  const rInner = 3.5;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dist = Math.hypot(x - cx, y - cy);
      if (dist <= rOuter) {
        const idx = (y * w + x) * 4;
        if (dist <= rInner) {
          // BGRA solid red dot (#e53935)
          bitmap[idx] = 0x35;
          bitmap[idx + 1] = 0x39;
          bitmap[idx + 2] = 0xe5;
          bitmap[idx + 3] = 0xff;
        } else {
          // Subtle dark border for contrast on any panel theme
          bitmap[idx] = 0x1f;
          bitmap[idx + 1] = 0x1f;
          bitmap[idx + 2] = 0x1f;
          bitmap[idx + 3] = 0xff;
        }
      }
    }
  }
  return nativeImage.createFromBitmap(bitmap, { width: w, height: h });
}

function updateUnreadIndicator(title) {
  const match = typeof title === 'string' ? title.match(/^\((\d+)\)\s*/) : null;
  const nextCount = match ? parseInt(match[1], 10) : 0;
  if (nextCount === unreadCount) return;
  unreadCount = nextCount;

  if (!tray) return;
  if (unreadCount > 0) {
    tray.setToolTip(`Microsoft Teams — ${unreadCount} unread`);
    if (badgeTrayIcon) tray.setImage(badgeTrayIcon);
  } else {
    tray.setToolTip('Microsoft Teams');
    if (baseTrayIcon) tray.setImage(baseTrayIcon);
  }
}

async function clearCacheAndReset() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const result = await dialog.showMessageBox(mainWindow, {
    type: 'warning',
    buttons: ['Cancel', 'Clear & Reload'],
    defaultId: 0,
    cancelId: 0,
    title: 'Clear Cache & Sign Out',
    message: 'Reset Teams session and cached data?',
    detail:
      'This clears cookies, local storage, service workers, and HTTP cache for My Teams, then reloads the sign-in screen.',
  });
  if (result.response !== 1) return;

  try {
    const teamsSession = session.fromPartition('persist:teams');
    await teamsSession.clearStorageData({
      storages: ['cookies', 'localstorage', 'serviceworkers', 'cachestorage', 'indexeddb'],
    });
    await teamsSession.clearCache();
    unreadCount = 0;
    if (tray) {
      tray.setToolTip('Microsoft Teams');
      if (baseTrayIcon) tray.setImage(baseTrayIcon);
    }
    if (teamsView && !teamsView.webContents.isDestroyed()) {
      teamsView.webContents.loadURL(TEAMS_URLS[currentMode]);
    }
  } catch (err) {
    console.error('[teams-client] Failed to clear session:', err);
  }
}

function sendTitlebarState() {
  if (!titlebarView || titlebarView.webContents.isDestroyed()) return;
  const navHistory = teamsView && !teamsView.webContents.isDestroyed()
    ? teamsView.webContents.navigationHistory
    : null;
  titlebarView.webContents.send('window:state', {
    canGoBack: navHistory ? navHistory.canGoBack() : false,
    canGoForward: navHistory ? navHistory.canGoForward() : false,
    mode: currentMode,
    alwaysOnTop,
  });
}

function buildUserAgent(defaultUA) {
  return defaultUA
    .replace(/\sElectron\/[^\s]+/i, '')
    .replace(/\smy-teams-client\/[^\s]+/i, '')
    .trim();
}

function configurePermissions(targetSession) {
  targetSession.setPermissionCheckHandler((webContents, permission, requestingOrigin) => {
    if (!ALLOWED_PERMISSIONS.has(permission)) return false;
    if (!requestingOrigin) return true;
    return isAllowedUrl(requestingOrigin);
  });

  targetSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
    const origin = details?.requestingUrl || webContents?.getURL() || '';
    const allowed = ALLOWED_PERMISSIONS.has(permission) && (!origin || isAllowedUrl(origin));
    callback(allowed);
  });
}

function showSourcePicker(parentWindow, sources) {
  return new Promise((resolve) => {
    if (activePickerWindow && !activePickerWindow.isDestroyed()) {
      activePickerWindow.close();
    }

    let settled = false;
    const finish = (selectedId) => {
      if (settled) return;
      settled = true;
      ipcMain.removeListener('screen-picker:select', onSelect);
      ipcMain.removeListener('screen-picker:cancel', onCancel);
      if (activePickerWindow && !activePickerWindow.isDestroyed()) {
        activePickerWindow.close();
      }
      activePickerWindow = null;
      resolve(selectedId ? sources.find((s) => s.id === selectedId) || null : null);
    };

    const onSelect = (_event, id) => finish(id);
    const onCancel = () => finish(null);

    ipcMain.once('screen-picker:select', onSelect);
    ipcMain.once('screen-picker:cancel', onCancel);

    activePickerWindow = new BrowserWindow({
      width: 760,
      height: 540,
      parent: parentWindow || undefined,
      modal: Boolean(parentWindow),
      resizable: true,
      minimizable: false,
      maximizable: false,
      title: 'Choose screen or window to share',
      backgroundColor: '#1e1f22',
      autoHideMenuBar: true,
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        preload: path.join(__dirname, 'picker-preload.js'),
      },
    });

    activePickerWindow.on('closed', () => finish(null));
    activePickerWindow.loadFile(path.join(__dirname, 'picker.html'));

    activePickerWindow.webContents.once('did-finish-load', () => {
      if (!activePickerWindow || activePickerWindow.isDestroyed()) return;
      const payload = sources.map((source) => ({
        id: source.id,
        name: source.name,
        kind: source.id.startsWith('screen:') ? 'screen' : 'window',
        thumbnail: source.thumbnail.toDataURL(),
        appIcon: source.appIcon && !source.appIcon.isEmpty() ? source.appIcon.toDataURL() : null,
      }));
      activePickerWindow.webContents.send('screen-picker:sources', payload);
    });
  });
}

function configureDisplayMedia(targetSession) {
  targetSession.setDisplayMediaRequestHandler(async (_request, callback) => {
    try {
      // On Wayland with WebRTCPipeWireCapturer enabled, getSources() invokes the
      // native xdg-desktop-portal ScreenCast picker and returns the chosen stream.
      const sources = await desktopCapturer.getSources({
        types: ['screen', 'window'],
        thumbnailSize: { width: 400, height: 240 },
        fetchWindowIcons: true,
      });

      if (!sources || sources.length === 0) {
        console.warn('[teams-client] No screen capture sources returned (cancelled or unavailable).');
        callback({});
        return;
      }

      // Single source (normal on Wayland after the system portal dialog): share immediately
      // without showing a redundant second picker.
      if (sources.length === 1) {
        callback({ video: sources[0] });
        return;
      }

      // Multiple sources (e.g. X11 or multi-monitor capture): show our built-in picker.
      const selected = await showSourcePicker(mainWindow, sources);
      if (selected) {
        callback({ video: selected });
      } else {
        callback({});
      }
    } catch (err) {
      console.error('[teams-client] Display media request failed:', err);
      callback({});
    }
  });
}

function buildAppMenu() {
  const template = [
    {
      label: 'Teams',
      submenu: [
        {
          label: 'Personal (teams.live.com)',
          type: 'radio',
          checked: currentMode === 'personal',
          click: () => switchMode('personal'),
        },
        {
          label: 'Work / School (teams.microsoft.com)',
          type: 'radio',
          checked: currentMode === 'work',
          click: () => switchMode('work'),
        },
        { type: 'separator' },
        {
          label: 'Always on top',
          type: 'checkbox',
          checked: alwaysOnTop,
          click: (item) => setAlwaysOnTop(item.checked),
        },
        {
          label: 'Keep screen awake',
          type: 'checkbox',
          checked: keepAwake,
          click: (item) => setKeepAwake(item.checked),
        },
        {
          label: 'Launch at login',
          type: 'checkbox',
          enabled: !IS_SNAP,
          checked: isAutostartEnabled(),
          click: toggleAutostart,
        },
        {
          label: 'Start minimized to tray',
          type: 'checkbox',
          enabled: !IS_SNAP,
          checked: startMinimized,
          click: toggleStartMinimized,
        },
        { type: 'separator' },
        {
          label: 'Zoom In',
          accelerator: 'CmdOrCtrl+=',
          click: () => applyZoom(zoomFactor + ZOOM_STEP),
        },
        {
          label: 'Zoom Out',
          accelerator: 'CmdOrCtrl+-',
          click: () => applyZoom(zoomFactor - ZOOM_STEP),
        },
        {
          label: 'Reset Zoom',
          accelerator: 'CmdOrCtrl+0',
          click: () => applyZoom(1.0),
        },
        { type: 'separator' },
        {
          label: 'Clear Cache & Sign Out...',
          click: clearCacheAndReset,
        },
        { type: 'separator' },
        {
          label: 'Reload',
          accelerator: 'CmdOrCtrl+R',
          click: () => teamsView && !teamsView.webContents.isDestroyed() && teamsView.webContents.reload(),
        },
        {
          label: 'Toggle DevTools',
          accelerator: 'CmdOrCtrl+Shift+I',
          click: () => teamsView && !teamsView.webContents.isDestroyed() && teamsView.webContents.toggleDevTools(),
        },
        { type: 'separator' },
        {
          label: 'Quit',
          accelerator: 'CmdOrCtrl+Q',
          click: () => {
            isQuitting = true;
            app.quit();
          },
        },
      ],
    },
    { role: 'editMenu' },
    { role: 'windowMenu' },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function switchMode(mode) {
  currentMode = mode === 'work' ? 'work' : 'personal';
  saveState();
  sendTitlebarState();
  buildAppMenu();
  updateTrayMenu();
  if (teamsView && !teamsView.webContents.isDestroyed()) {
    teamsView.webContents.loadURL(TEAMS_URLS[currentMode]);
  }
}

function updateTrayMenu() {
  if (!tray) return;
  const menu = Menu.buildFromTemplate([
    {
      label: 'Show Teams',
      click: () => {
        if (mainWindow) {
          mainWindow.show();
          mainWindow.focus();
        }
      },
    },
    {
      label: `Mode: ${currentMode === 'personal' ? 'Personal' : 'Work / School'}`,
      submenu: [
        {
          label: 'Personal (teams.live.com)',
          type: 'radio',
          checked: currentMode === 'personal',
          click: () => switchMode('personal'),
        },
        {
          label: 'Work / School (teams.microsoft.com)',
          type: 'radio',
          checked: currentMode === 'work',
          click: () => switchMode('work'),
        },
      ],
    },
    { type: 'separator' },
    {
      label: 'Always on top',
      type: 'checkbox',
      checked: alwaysOnTop,
      click: (item) => setAlwaysOnTop(item.checked),
    },
    {
      label: 'Keep screen awake',
      type: 'checkbox',
      checked: keepAwake,
      click: (item) => setKeepAwake(item.checked),
    },
    {
      label: 'Launch at login',
      type: 'checkbox',
      enabled: !IS_SNAP,
      checked: isAutostartEnabled(),
      click: toggleAutostart,
    },
    {
      label: 'Start minimized to tray',
      type: 'checkbox',
      enabled: !IS_SNAP,
      checked: startMinimized,
      click: toggleStartMinimized,
    },
    { type: 'separator' },
    {
      label: 'Reload',
      click: () => teamsView && !teamsView.webContents.isDestroyed() && teamsView.webContents.reload(),
    },
    {
      label: 'Clear Cache & Sign Out...',
      click: clearCacheAndReset,
    },
    { type: 'separator' },
    {
      label: 'Quit',
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]);
  tray.setContextMenu(menu);
}

function createTray() {
  try {
    baseTrayIcon = nativeImage.createFromPath(ICON_PATH).resize({ width: 24, height: 24 });
    badgeTrayIcon = buildBadgeIcon(baseTrayIcon);
    tray = new Tray(baseTrayIcon);
    tray.setToolTip('Microsoft Teams');
    tray.on('click', () => {
      if (!mainWindow) return;
      if (mainWindow.isVisible()) {
        mainWindow.hide();
      } else {
        mainWindow.show();
        mainWindow.focus();
      }
    });
    updateTrayMenu();
  } catch (err) {
    console.warn('[teams-client] Tray unavailable:', err.message);
  }
}

function layoutViews() {
  if (!mainWindow || mainWindow.isDestroyed() || !titlebarView || !teamsView) return;
  const bounds = mainWindow.getContentBounds();
  const width = Math.max(0, bounds.width);
  const height = Math.max(0, bounds.height);
  titlebarView.setBounds({ x: 0, y: 0, width, height: TITLEBAR_HEIGHT });
  teamsView.setBounds({
    x: 0,
    y: TITLEBAR_HEIGHT,
    width,
    height: Math.max(0, height - TITLEBAR_HEIGHT),
  });
}

function scheduleLayout() {
  layoutViews();
  setTimeout(layoutViews, 50);
  setTimeout(layoutViews, 150);
}

function clampToWorkArea(state) {
  const workArea = screen.getPrimaryDisplay().workArea;
  const width = Math.min(state.width, workArea.width);
  const height = Math.min(state.height, workArea.height);
  let x = state.x;
  let y = state.y;
  if (typeof x !== 'number' || x < workArea.x || x + width > workArea.x + workArea.width) {
    x = workArea.x + Math.round((workArea.width - width) / 2);
  }
  if (typeof y !== 'number' || y < workArea.y || y + height > workArea.y + workArea.height) {
    y = workArea.y + Math.round((workArea.height - height) / 2);
  }
  return { ...state, width, height, x, y };
}

function createMainWindow() {
  const state = clampToWorkArea(loadState());
  currentMode = state.mode;
  alwaysOnTop = state.alwaysOnTop;
  keepAwake = state.keepAwake;
  startMinimized = state.startMinimized;
  zoomFactor = state.zoomFactor;

  const teamsSession = session.fromPartition('persist:teams');
  configurePermissions(teamsSession);
  configureDisplayMedia(teamsSession);

  const launchMinimized = process.argv.includes('--minimized');

  mainWindow = new BaseWindow({
    width: state.width,
    height: state.height,
    x: state.x,
    y: state.y,
    minWidth: 800,
    minHeight: 600,
    title: 'Microsoft Teams',
    icon: ICON_PATH,
    backgroundColor: '#1f1f1f',
    frame: false,
    show: !launchMinimized,
  });

  if (alwaysOnTop) {
    mainWindow.setAlwaysOnTop(true);
  }
  if (keepAwake) {
    sleepBlockerId = powerSaveBlocker.start('prevent-display-sleep');
  }

  titlebarView = new WebContentsView({
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      preload: path.join(__dirname, 'titlebar-preload.js'),
    },
  });

  teamsView = new WebContentsView({
    webPreferences: {
      partition: 'persist:teams',
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: true,
      backgroundThrottling: false,
    },
  });

  mainWindow.contentView.addChildView(titlebarView);
  mainWindow.contentView.addChildView(teamsView);
  layoutViews();

  titlebarView.webContents.loadFile(path.join(__dirname, 'titlebar.html'));

  const channels = [
    'window:minimize',
    'window:toggle-maximize',
    'window:close',
    'window:toggle-always-on-top',
    'nav:back',
    'nav:forward',
    'nav:reload',
    'nav:open-external',
    'mode:toggle',
  ];
  for (const ch of channels) ipcMain.removeAllListeners(ch);

  ipcMain.on('window:minimize', () => mainWindow && !mainWindow.isDestroyed() && mainWindow.minimize());
  ipcMain.on('window:toggle-maximize', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (mainWindow.isMaximized()) mainWindow.unmaximize();
    else mainWindow.maximize();
  });
  ipcMain.on('window:close', () => mainWindow && !mainWindow.isDestroyed() && mainWindow.close());
  ipcMain.on('window:toggle-always-on-top', () => setAlwaysOnTop(!alwaysOnTop));
  ipcMain.on('nav:back', () => {
    if (teamsView && !teamsView.webContents.isDestroyed() && teamsView.webContents.navigationHistory.canGoBack()) {
      teamsView.webContents.navigationHistory.goBack();
    }
  });
  ipcMain.on('nav:forward', () => {
    if (teamsView && !teamsView.webContents.isDestroyed() && teamsView.webContents.navigationHistory.canGoForward()) {
      teamsView.webContents.navigationHistory.goForward();
    }
  });
  ipcMain.on('nav:reload', () => {
    if (teamsView && !teamsView.webContents.isDestroyed()) {
      teamsView.webContents.reload();
    }
  });
  ipcMain.on('nav:open-external', () => {
    const u = teamsView && !teamsView.webContents.isDestroyed() ? teamsView.webContents.getURL() : '';
    if (u && /^https?:\/\//i.test(u)) shell.openExternal(u).catch(() => {});
  });
  ipcMain.on('mode:toggle', () => switchMode(currentMode === 'work' ? 'personal' : 'work'));

  const sendMaxState = () => {
    if (!mainWindow || mainWindow.isDestroyed() || !titlebarView || titlebarView.webContents.isDestroyed()) return;
    titlebarView.webContents.send('window:maximized', mainWindow.isMaximized());
  };

  mainWindow.on('maximize', () => { scheduleLayout(); sendMaxState(); });
  mainWindow.on('unmaximize', () => { scheduleLayout(); sendMaxState(); });
  mainWindow.on('restore', scheduleLayout);
  mainWindow.on('show', scheduleLayout);
  mainWindow.on('enter-full-screen', scheduleLayout);
  mainWindow.on('leave-full-screen', scheduleLayout);
  mainWindow.on('resize', () => { scheduleLayout(); saveState(); });
  mainWindow.on('resized', () => { scheduleLayout(); saveState(); });
  mainWindow.once('ready-to-show', scheduleLayout);

  titlebarView.webContents.once('did-finish-load', () => {
    scheduleLayout();
    sendMaxState();
    sendTitlebarState();
  });

  teamsView.webContents.on('did-finish-load', () => {
    teamsView.webContents.setZoomFactor(zoomFactor);
    scheduleLayout();
    sendTitlebarState();
  });
  teamsView.webContents.on('did-navigate', sendTitlebarState);
  teamsView.webContents.on('did-navigate-in-page', sendTitlebarState);

  teamsView.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' || (!input.control && !input.meta)) return;
    if (input.key === '=' || input.key === '+') {
      event.preventDefault();
      applyZoom(zoomFactor + ZOOM_STEP);
    } else if (input.key === '-') {
      event.preventDefault();
      applyZoom(zoomFactor - ZOOM_STEP);
    } else if (input.key === '0') {
      event.preventDefault();
      applyZoom(1.0);
    }
  });

  teamsView.webContents.on('page-title-updated', (_event, title) => {
    const clean = title || 'Microsoft Teams';
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.setTitle(clean);
    if (titlebarView && !titlebarView.webContents.isDestroyed()) {
      titlebarView.webContents.send('window:title', clean);
    }
    updateUnreadIndicator(clean);
  });

  if (state.maximized && !launchMinimized) {
    mainWindow.maximize();
  }

  const cleanUA = buildUserAgent(teamsView.webContents.getUserAgent());
  teamsView.webContents.setUserAgent(cleanUA);

  teamsView.webContents.setWindowOpenHandler(({ url }) => {
    if (isAllowedUrl(url)) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 1024,
          height: 720,
          icon: ICON_PATH,
          autoHideMenuBar: true,
          webPreferences: {
            partition: 'persist:teams',
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
            backgroundThrottling: false,
          },
        },
      };
    }
    shell.openExternal(url).catch((err) => {
      console.error('[teams-client] Failed to open external URL:', err.message);
    });
    return { action: 'deny' };
  });

  mainWindow.on('move', saveState);
  mainWindow.on('close', (event) => {
    saveState();
    if (!isQuitting && tray) {
      event.preventDefault();
      mainWindow.hide();
    }
  });

  buildAppMenu();
  createTray();
  teamsView.webContents.loadURL(TEAMS_URLS[currentMode]);
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    app.setAppUserModelId('local.my-teams-client');
    createMainWindow();
  });

  app.on('before-quit', () => {
    isQuitting = true;
    saveState();
    if (sleepBlockerId !== null && powerSaveBlocker.isStarted(sleepBlockerId)) {
      powerSaveBlocker.stop(sleepBlockerId);
    }
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });
}
