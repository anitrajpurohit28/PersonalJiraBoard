# Personal Jira Board on Windows

The Windows desktop app runs the same dashboard, database routes, and Jira connector as macOS. Tasks, subtasks, comments, attachments, Areas, labels/tags, filtering, sorting, reminders, themes, and offline sync use the shared code. Use **Ctrl** instead of **Cmd** for task-tag shortcuts and search. The Windows shell uses Microsoft Edge WebView2 for its window.

## Install a published release

Download the Windows ZIP for your PC from [GitHub Releases](https://github.com/anitrajpurohit28/PersonalJiraBoard/releases), extract the whole folder to a writable location, and open **PersonalTaskBoard.exe**. Node and .NET are bundled; Microsoft Edge WebView2 is required. Setup asks for your email and Jira board URL on a fresh PC, then the app accepts your Jira API token. Use **Update** for future versions.

## Build from source

Use **Windows 10 (22H2) or Windows 11** and install:

- [Node.js](https://nodejs.org/en/download), **Windows x64**, version 22.16 or newer (24 LTS is a suitable choice). Node includes npm. Use x64 Node for the packaged runtime; on a Windows ARM PC, use the x64 Node installer and x64 app through Windows emulation.
- [.NET SDK (8 or later)](https://dotnet.microsoft.com/download), needed to build the desktop launcher.
- [Microsoft Edge WebView2 Evergreen Runtime](https://developer.microsoft.com/en-us/microsoft-edge/webview2/), if it is not already installed.

Windows uses Node SQLite directly, so it does not start the Windows 11-only workerd runtime. Existing Miniflare task databases are reused. The auxiliary `metadata.sqlite` file stays in place. Fresh installations store the cache in `data/<configuration>/native/tasks.sqlite`. Keep all data directories when upgrading. Windows 10 and Windows 11 native execution still need verification on a Windows PC; shared runtime tests on macOS do not substitute for that check.

Copy or clone the **latest source** to a writable folder, for example `C:\Tools\Anit_personal_JiraBoard`. Do not copy the Mac's `node_modules`, `outputs`, `dist`, `.vite`, `.vinext`, or `.wrangler` folders: dependencies and executables must be installed/built on Windows.

Open PowerShell in the project folder:

```powershell
cd C:\Tools\Anit_personal_JiraBoard
node --version
node -p "process.arch"
dotnet --list-sdks
npm.cmd ci
```

The architecture should be `x64`. Using `npm.cmd` works in PowerShell even when its execution policy blocks `npm.ps1`. Reopen the terminal after installing Node or .NET if their commands are not found.

## Configure the Jira account

On first launch, enter your Jira login email and full board URL, then paste your API token in **Connect Jira**. Choose **Remember this token on this device** to save it. The Windows build works from a fresh checkout without either private configuration file.

For a private preconfigured build, use `npm run windows:build -- -UseLocalAccount`. Copy `config/app.example.json` to `config/app.json` and enter your own details:

```json
{
  "email": "your-jira-login@example.com",
  "jiraUrl": "https://your-site.atlassian.net/jira/software/projects/KAN/boards/2"
}
```

Use the full URL of the board you want to fetch. For your existing personal board, keep the current email and URL in this file.

The real token is excluded from Git, so it must be supplied separately on the Windows PC. If `config/credentials.json` does not exist, copy the example:

```powershell
Copy-Item config\credentials.example.json config\credentials.json
notepad config\credentials.json
```

Replace the example value with your Jira API token:

```json
{
  "apiToken": "your-Jira-API-token"
}
```

Keep this file private. No Google login window, Chrome extension, AI token, or open Jira browser tab is needed.

To correct or change the account on a PC, close the app and use `npm run windows:start -- --setup` or pass `--setup` to the portable EXE. First-launch setup and this command save the selected email and board in `%LOCALAPPDATA%\PersonalJiraBoard\account.json`. That file controls the desktop app. The checkout’s `config/app.json` controls browser runs and can seed private builds. If you change accounts, connect with a token for the new account.

## Build and run the desktop app

From the repository root:

```powershell
npm.cmd run windows:build
npm.cmd run windows:start
```

The build creates:

```text
outputs\windows\win-x64\PersonalTaskBoard.exe
```

For subsequent launches, use `npm.cmd run windows:start` or double-click the executable above. The command opens the standard folder for the selected architecture and prints the full executable path. You can create a desktop shortcut to it. `npm.cmd run windows` builds and opens it in one command.

Keep the entire output folder together: the executable, `app/`, `runtime/`, Runtime.json and BuildID.txt. It can be moved outside the repository and includes Node, application dependencies and .NET. The existing `PERSONAL_TASK_BOARD_PROJECT_DIR` developer fallback is supported for older executable-only builds. Normal builds contain example account settings. A private build using `-UseLocalAccount` uses the bundled account only to seed a new installation. API tokens are stored separately from the portable app. Enter/save the API token in the app when first connecting on another PC.

The app starts the dashboard at `http://localhost:3120/` and the Jira helper at `http://127.0.0.1:4327`, without console windows. It checks the configuration and protocol of services already using those ports. Close an older/different board app if a port-conflict message appears. Closing the window stops only the services this launcher started.

Connect while online at least once to populate this PC's cache. Thereafter cached tasks remain editable offline; queued changes sync when Jira reconnects. Keep the app open for scheduled reminders. Notification permission is enabled from Reminders, as on macOS.

For an optional native ARM64 **shell**, with x64 Node still installed for the shared services:

```powershell
npm.cmd run windows:build -- -Runtime win-arm64
npm.cmd run windows:start -- win-arm64
```

## Run in a browser instead

No .NET SDK or WebView2 is needed for browser mode. After installing Node, running `npm.cmd ci`, and setting the two configuration files:

```powershell
npm.cmd run dev
```

Open `http://localhost:3100/`. Leave the terminal open; press Ctrl+C to stop. For production mode, `npm.cmd start` builds and runs the app. `npm.cmd run build` also works in PowerShell or Command Prompt.

The same dashboard features work in browser mode, but browser-reserved shortcuts such as Ctrl+W may be intercepted by the browser. Use the desktop app for those custom tag shortcuts.

## Local file references

Description mixes editable notes, checklists and local links. Click Checklist to insert checkbox items at the cursor. Drop files or folders from File Explorer into Description, or click Add files and choose Files for a multiple-file selection or Folder for a folder. Multiple folders can also be dropped together. Their file paths sync in the Jira description; file contents stay on the PC. Clicking a reference opens the original document. A missing path, including a Mac path on this PC, shows “file is missing on this device.” Previously uploaded Jira files remain accessible below the description. Drag across links to select them, then press Backspace/Delete or use Delete selected. Backspace at the text cursor immediately after a file removes its reference; Delete immediately before it does the same. Ctrl+Z undoes removal; Ctrl+Shift+Z redoes it. Original files are not deleted. Back up original files separately.

## Updating

Use **Update → Download update → Restart & update**. The app downloads the matching package, verifies its checksum, backs up local data, closes and reopens itself. Your Jira settings and offline queue are preserved. See [release publishing and recovery](../UPDATES.md).

To rebuild manually from changed source, quit the app, run `npm.cmd ci`, `npm.cmd run windows:build`, then `npm.cmd run windows:start`. Neither method replaces the separate data folders below.

## Recover from an older runtime cache error

If an older launcher reports that the runtime cache already exists, close Personal Jira Board and open `%LOCALAPPDATA%\PersonalJiraBoard\runtime\apps` in File Explorer. Rename the entry named in the error by adding `-old`, then reopen the executable. The app regenerates the runtime cache and uses the stored Jira account.

After rebuilding with the cache fix, the launcher serializes cache setup and handles incomplete entries automatically.

## Multiple local task databases

The board shows the exact data folder when it finds competing databases. Copy the path from the banner and paste it into File Explorer. Quit the desktop app and any browser-mode server for the same account before backing up the whole folder.

If your work is already synced and you only need the Jira copy, add `-backup` to the affected folder's name. Open the app and use **Jira sync → Sync now** to repopulate the local database. To recover local reminders, private notes or manual order, keep the folder and its SQLite sidecar files together for inspection.

## Data and recovery

Windows stores app data under `%LOCALAPPDATA%\PersonalJiraBoard`. On first start after updating, the app moves the old `PersonalTaskBoard` data and private folders into that location, including data for other saved accounts. It removes the old folder if it is empty. If both locations already contain the same account folder, keep both copies and check `logs\app.log` before choosing which data to use. Quit older desktop and browser instances before starting the updated version.

| Location | Contents |
| --- | --- |
| `%LOCALAPPDATA%\PersonalJiraBoard\data\personal-<configuration-id>\` | Local SQLite database, reminders, tag shortcuts/order and cached tasks |
| `%LOCALAPPDATA%\PersonalJiraBoard\private\personal-<configuration-id>\workspace-v1.json` | Offline Jira snapshot and pending sync queue |
| `%LOCALAPPDATA%\PersonalJiraBoard\private\personal-<configuration-id>\attachments\` | Cached and pending attachment files |
| `%LOCALAPPDATA%\PersonalJiraBoard\private\personal-<configuration-id>\credentials.json` | Token, if saved through Connect Jira |
| `%LOCALAPPDATA%\PersonalJiraBoard\account.json` | Email and Jira board URL retained across app updates |
| `%LOCALAPPDATA%\PersonalJiraBoard\WebView2\` | Desktop browser profile and display preferences |
| `%LOCALAPPDATA%\PersonalJiraBoard\logs\app.log` | Startup and local service diagnostics |

Desktop and browser runs write new diagnostics under `%LOCALAPPDATA%\PersonalJiraBoard\logs`. See the [logging paths](../../README.md#logs). The paths above are outside the repository. `config/credentials.json`, database files, and generated output are already Git-ignored.

Connecting to the same Jira board on Windows retrieves synced tasks, subtasks, descriptions, priorities, workflow, comments, attachments, labels and Area assignments. Reminders, manual ordering, tag shortcuts/order, display preferences, and unsynced Mac edits do not transfer through Jira. Each computer maintains its own offline queue. Sync the Mac first before relying on the Windows copy.

## Verification

The launcher is cross-compiled for Windows during development, and the shared app and keyboard bridge are checked separately. A native Windows/WebView2 execution check is still required on a Windows PC; compiling on macOS does not verify that window, native downloads, or Windows notification delivery.

## Credentials warning while building

If an older build reports `ERR_MODULE_NOT_FOUND` for `config/app.json`, update your checkout to get the first-launch setup fix. With that fix, a missing file is expected on a fresh checkout.

Packaging does not require Jira credentials. For a local build it tries to save a valid configured token in private storage on this PC; a malformed or unwritable credentials file now produces a warning and the build continues. No API token is copied into the portable output. Release builds skip credential loading entirely.

If Jira cannot connect afterwards, make `config/credentials.json` match `config/credentials.example.json` (a JSON object with an `apiToken` string), or enter the token in the app. UTF-8 JSON with a Windows byte-order mark is accepted. Keep credentials out of Git and chat.

## Rebuilding while the app is open

Finish your edits and close Personal Jira Board before running `npm run windows:build`. Windows locks a running `PersonalTaskBoard.exe`, so .NET cannot replace it. The build checks this before compilation and reports the locked output path. If closing the window does not release it, check Task Manager for `PersonalTaskBoard.exe`. The build does not stop running applications automatically. Reopen the app from the complete output folder after the build finishes.

## Running window icon

The launcher embeds the same artwork as macOS as multi-size Windows icon resources. File Explorer uses the light icon, the title bar follows the app theme, and the taskbar shortcut uses the light icon as its default. The launcher registers its taskbar icon explicitly and keeps a copy in `%LOCALAPPDATA%\PersonalJiraBoard\icons` so a pinned shortcut can find it after an update. Quit before rebuilding and relaunch from the complete output folder. If a previous pin still shows a blank or old icon, unpin it and pin the new running app.

To refresh the tracked Windows icon files after changing the artwork on Mac, run `zsh desktop/build-app-icon.sh` and then `python3 desktop/create-windows-icons.py` from the repository root. The generator uses Pillow. Windows builds use the tracked icons directly.

## Jira stays offline after entering a token

Use the Jira account email and site shown in **Connect Jira** to confirm the app is pointing at the intended account. Failed connections keep this dialog open with the returned error; cached tasks remain available. A newly entered token takes priority over an in-flight startup attempt. Without **Remember this token**, it is retained only for reconnects during this session and cleared on disconnect or exit. With **Remember**, it is saved privately after authentication succeeds.

If upgrading from an older build that silently closes the dialog, close the app completely, rebuild the latest source and reopen it. Authentication and project-access errors still require correcting the token, account or permissions; offline task access is not confirmation that Jira authentication succeeded.

The connection indicator follows `/api/jira/session`, not Windows/browser internet-detection hints. An offline browser hint triggers a fresh service check. A task-cache or sync error is displayed separately and does not override a confirmed Jira connection.
