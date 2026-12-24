import { app, BrowserWindow, ipcMain, Menu, shell } from "electron";
import { execFile } from "child_process";
import * as path from "path";
import { BUILD_HASH, BUILD_TIME } from "./build-info";
import { checkForUpdates, scheduleUpdateChecks, updateMenuLabel } from "./updater";

const APP_URL = "https://sweptmind.com";
const APP_ORIGIN = new URL(APP_URL).origin;

/**
 * Pages the main window may pass through besides the app, because the app sends the user
 * there and they come back by a redirect: sign-in (Google, Facebook), Google Calendar
 * consent and Stripe checkout / customer portal. They get no permissions and no IPC.
 * Everything else opens in the system browser.
 */
const FLOW_HOSTS: RegExp[] = [
  /^accounts\.google\.[a-z.]+$/,
  /^accounts\.youtube\.com$/, // Google sets its cookies through it while signing in
  /^([a-z0-9-]+\.)?facebook\.com$/,
  /^(checkout|billing)\.stripe\.com$/,
];

let mainWindow: BrowserWindow | null = null;
let isQuitting = false;

function originOf(url: string): string | null {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

const isAppUrl = (url: string): boolean => originOf(url) === APP_ORIGIN;

function isFlowUrl(url: string): boolean {
  try {
    const { protocol, hostname } = new URL(url);
    return protocol === "https:" && FLOW_HOSTS.some((host) => host.test(hostname));
  } catch {
    return false;
  }
}

/** Hands a link to the system — web pages and e-mail only, never file: or custom schemes. */
function openExternally(url: string): void {
  let protocol: string;
  try {
    protocol = new URL(url).protocol;
  } catch {
    return;
  }
  if (protocol === "https:" || protocol === "mailto:") void shell.openExternal(url);
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 400,
    minHeight: 600,
    titleBarStyle: "hiddenInset",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // Electron's defaults, spelled out so that nobody turns them off by accident
      webSecurity: true,
      allowRunningInsecureContent: false,
      webviewTag: false,
    },
  });

  mainWindow.loadURL(APP_URL);

  // The window shows the app and the flows it redirects through (FLOW_HOSTS); any other
  // page — a link in a note, a compromised redirect — opens in the browser instead
  const keepInApp = (event: Electron.Event, url: string) => {
    if (isAppUrl(url) || isFlowUrl(url)) return;
    event.preventDefault();
    openExternally(url);
  };
  mainWindow.webContents.on("will-navigate", keepInApp);
  mainWindow.webContents.on("will-redirect", keepInApp);

  // Inject titlebar offset for hidden traffic lights + drag region
  mainWindow.webContents.on("did-finish-load", () => {
    if (!isAppUrl(mainWindow?.webContents.getURL() ?? "")) return;
    mainWindow?.webContents.executeJavaScript(`
      (function() {
        const INSET = 38;
        // Offset the main layout so it doesn't sit behind the traffic lights
        const wrapper = document.querySelector('.h-dvh');
        if (wrapper) {
          wrapper.style.height = 'calc(100dvh - ' + INSET + 'px)';
          wrapper.style.marginTop = INSET + 'px';
        }
        // Add a fixed drag region at the top for window dragging
        const drag = document.createElement('div');
        drag.style.cssText =
          'position:fixed;top:0;left:0;right:0;height:' + INSET +
          'px;-webkit-app-region:drag;z-index:9999;';
        document.body.prepend(drag);
      })();
    `);
  });

  // Geolocation + notifications for nearby detection & push — for the app's own pages only.
  // Other pages the window passes through (FLOW_HOSTS) are granted nothing.
  const session = mainWindow.webContents.session;
  session.setPermissionRequestHandler(
    (webContents, permission, callback, details) => {
      callback(
        (permission === "geolocation" || permission === "notifications") &&
          isAppUrl(details.requestingUrl) &&
          isAppUrl(webContents.getURL()),
      );
    },
  );
  // Checks (as opposed to requests) stay as permissive as Electron's default for the app
  session.setPermissionCheckHandler((_webContents, _permission, requestingOrigin) =>
    isAppUrl(requestingOrigin),
  );
  // The app uses no USB, HID, serial or Bluetooth devices
  session.setDevicePermissionHandler(() => false);

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    openExternally(url);
    return { action: "deny" };
  });

  mainWindow.on("close", (event) => {
    if (!isQuitting) {
      event.preventDefault();
      mainWindow?.hide();
    }
  });
}

app.on("activate", () => {
  if (mainWindow) {
    mainWindow.show();
  } else {
    createWindow();
  }
});

// Whatever web contents appear besides the main window (there should be none) can't embed
// a <webview> or open windows of their own
app.on("web-contents-created", (_event, contents) => {
  contents.on("will-attach-webview", (event) => event.preventDefault());
  if (contents !== mainWindow?.webContents) {
    contents.setWindowOpenHandler(({ url }) => {
      openExternally(url);
      return { action: "deny" };
    });
  }
});

app.on("before-quit", () => {
  isQuitting = true;
});

app.whenReady().then(() => {
  app.setName("SweptMind");
  const buildDate = new Date(BUILD_TIME).toLocaleString();
  app.setAboutPanelOptions({
    applicationName: "SweptMind",
    applicationVersion: `Build ${BUILD_HASH}`,
    version: buildDate,
    copyright: "© 2026 Martin Zadražil. All rights reserved.",
    website: "https://sweptmind.com",
  });

  // IPC: open macOS System Settings panes
  ipcMain.handle("open-notification-settings", (event) => {
    if (!isAppUrl(event.senderFrame?.url ?? "")) return;
    execFile("open", ["x-apple.systempreferences:com.apple.preference.notifications"]);
  });
  ipcMain.handle("open-location-settings", (event) => {
    if (!isAppUrl(event.senderFrame?.url ?? "")) return;
    execFile("open", [
      "x-apple.systempreferences:com.apple.preference.security?Privacy_LocationServices",
    ]);
  });

  createWindow();

  const template: Electron.MenuItemConstructorOptions[] = [
    {
      label: app.name,
      submenu: [
        { role: "about" },
        {
          label: updateMenuLabel(),
          click: () => void checkForUpdates(() => mainWindow, { manual: true }),
        },
        { type: "separator" },
        {
          label: "Settings…",
          accelerator: "CmdOrCtrl+,",
          click: () => {
            mainWindow?.show();
            void mainWindow?.loadURL(new URL("/settings", APP_URL).href);
          },
        },
        { type: "separator" },
        { role: "hide" },
        { role: "hideOthers" },
        { role: "unhide" },
        { type: "separator" },
        { role: "quit" },
      ],
    },
    {
      label: "Edit",
      submenu: [
        { role: "undo" },
        { role: "redo" },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "selectAll" },
      ],
    },
    {
      label: "View",
      submenu: [
        { role: "reload" },
        { role: "forceReload" },
        // Developer tools only when run from source (yarn dev), not in the released app
        ...(app.isPackaged ? [] : [{ role: "toggleDevTools" } as const]),
        { type: "separator" },
        { role: "resetZoom" },
        { role: "zoomIn" },
        { role: "zoomOut" },
        { type: "separator" },
        { role: "togglefullscreen" },
      ],
    },
    {
      label: "Window",
      submenu: [{ role: "minimize" }, { role: "zoom" }, { role: "close" }],
    },
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));

  scheduleUpdateChecks(() => mainWindow);
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});
