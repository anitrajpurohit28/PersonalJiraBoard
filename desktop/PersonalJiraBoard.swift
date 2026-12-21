import AppKit
import Foundation
import UniformTypeIdentifiers
import WebKit

// The distributable app contains both the web application and a portable Node
// runtime under Contents/Resources, so the .app can be moved to /Applications.
private let resourcesDirectory = Bundle.main.resourceURL!
private struct RuntimeSettings: Decodable {
    let desktopPort: Int
    let helperHost: String
    let helperPort: Int
    let configurationId: String
    let storageNamespace: String
    let appProtocolVersion: Int
    let helperProtocolVersion: Int
}
private let bundledProjectDirectory = resourcesDirectory.appendingPathComponent("app", isDirectory: true)
private let nodeExecutable = resourcesDirectory.appendingPathComponent("runtime/node")
private let applicationSupportDirectory = FileManager.default.homeDirectoryForCurrentUser
    .appendingPathComponent("Library/Application Support/PersonalJiraBoard", isDirectory: true)
private let accountURL = applicationSupportDirectory.appendingPathComponent("account.json")
// Local builds use the checkout while its tracked logs folder is available.
private let desktopLog: (directory: URL, handle: FileHandle?) = {
    let manager = FileManager.default
    let fallback = applicationSupportDirectory.appendingPathComponent("logs", isDirectory: true)
    let manifest = resourcesDirectory.appendingPathComponent("Runtime.json")
    var candidates = [fallback]
    if let data = try? Data(contentsOf: manifest),
       let runtime = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
       let directory = runtime["logsDirectory"] as? String, directory.hasPrefix("/") {
        let candidate = URL(fileURLWithPath: directory, isDirectory: true)
        if manager.fileExists(atPath: candidate.appendingPathComponent(".gitignore").path) {
            candidates.insert(candidate, at: 0)
        }
    }
    for directory in candidates {
        try? manager.createDirectory(at: directory, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        let file = directory.appendingPathComponent("app.log")
        let descriptor = open(file.path, O_WRONLY | O_APPEND | O_CREAT | O_NOFOLLOW, 0o600)
        if descriptor >= 0 {
            return (directory, FileHandle(fileDescriptor: descriptor, closeOnDealloc: true))
        }
    }
    return (fallback, nil)
}()

private func logDesktop(_ message: String) {
    let line = "\(ISO8601DateFormatter().string(from: Date())) [desktop] \(message)\n"
    try? desktopLog.handle?.write(contentsOf: Data(line.utf8))
}

// Account settings are outside the signed application, so a generic release cannot replace them.
private func loadRuntimeSettings() -> RuntimeSettings {
    do {
        try FileManager.default.createDirectory(at: applicationSupportDirectory, withIntermediateDirectories: true)
        let buildURL = bundledProjectDirectory.appendingPathComponent("config/build-info.json")
        let build = (try? JSONSerialization.jsonObject(with: Data(contentsOf: buildURL))) as? [String: Any]
        let bundledAccountURL = bundledProjectDirectory.appendingPathComponent("config/app.json")
        if !FileManager.default.fileExists(atPath: accountURL.path) || build?["development"] as? Bool == true {
            let bundledData = try Data(contentsOf: bundledAccountURL)
            let account = (try? JSONSerialization.jsonObject(with: bundledData)) as? [String: String]
            if account?["email"] != "user@example.com" { try bundledData.write(to: accountURL, options: .atomic) }
        }
        if !FileManager.default.fileExists(atPath: accountURL.path) {
            NSApp.setActivationPolicy(.regular)
            let alert = NSAlert(); alert.messageText = "Connect your Jira board"
            alert.informativeText = "In Jira, open the board in your project. Copy the full URL from your browser’s address bar. You’ll enter your API token in the app."
            let width: CGFloat = 500
            let view = NSView(frame: NSRect(x: 0, y: 0, width: width, height: 125))
            let email = NSTextField(frame: NSRect(x: 0, y: 88, width: width, height: 26))
            email.placeholderString = "Jira login email"
            let url = NSTextField(frame: NSRect(x: 0, y: 49, width: width, height: 26))
            url.placeholderString = "Paste the full Jira board URL"
            let example = NSTextField(labelWithString: "https://<user-name>.atlassian.net/jira/software/projects/KAN/boards/2")
            example.frame = NSRect(x: 0, y: 25, width: width, height: 19)
            let hint = NSTextField(labelWithString: "Example format. Replace <user-name> with your Atlassian site name.")
            hint.frame = NSRect(x: 0, y: 5, width: width, height: 19)
            hint.textColor = .secondaryLabelColor
            for field in [email, url, example, hint] { view.addSubview(field) }
            alert.accessoryView = view
            alert.addButton(withTitle: "Continue"); alert.addButton(withTitle: "Quit")
            guard alert.runModal() == .alertFirstButtonReturn else { exit(0) }
            let data = try JSONSerialization.data(withJSONObject: ["email": email.stringValue, "jiraUrl": url.stringValue])
            try data.write(to: accountURL, options: .atomic)
        }
        try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: accountURL.path)
        let process = Process(); let output = Pipe()
        process.executableURL = nodeExecutable
        process.arguments = [bundledProjectDirectory.appendingPathComponent("scripts/runtime-info.mjs").path, accountURL.path, resourcesDirectory.appendingPathComponent("Runtime.json").path]
        process.standardOutput = output
        try process.run(); let data = output.fileHandleForReading.readDataToEndOfFile(); process.waitUntilExit()
        guard process.terminationStatus == 0 else { throw NSError(domain: "Jira account", code: 1, userInfo: [NSLocalizedDescriptionKey: "Check your email and Jira URL in \(accountURL.path)"]) }
        return try JSONDecoder().decode(RuntimeSettings.self, from: data)
    } catch {
        logDesktop("Cannot load Jira settings: \(error.localizedDescription)")
        let alert = NSAlert(); alert.messageText = "Cannot load Jira settings"; alert.informativeText = error.localizedDescription; alert.runModal(); exit(1)
    }
}
private let runtimeSettings = loadRuntimeSettings()

private let taskDataDirectory = FileManager.default.homeDirectoryForCurrentUser
    .appendingPathComponent("Library/Application Support/PersonalTaskBoard/data", isDirectory: true)
    .appendingPathComponent(runtimeSettings.storageNamespace, isDirectory: true)
private let runtimeStateDirectory = applicationSupportDirectory
    .appendingPathComponent("runtime", isDirectory: true)
private let buildIdentifier: String = {
    let buildIDURL = resourcesDirectory.appendingPathComponent("BuildID.txt")
    let rawValue = (try? String(contentsOf: buildIDURL, encoding: .utf8))?
        .trimmingCharacters(in: .whitespacesAndNewlines) ?? "unknown"
    return rawValue.replacingOccurrences(
        of: "[^A-Za-z0-9._-]",
        with: "-",
        options: .regularExpression
    )
}()
private let installedProjectsDirectory = runtimeStateDirectory
    .appendingPathComponent("apps", isDirectory: true)
private let projectDirectory = installedProjectsDirectory
    .appendingPathComponent(buildIdentifier, isDirectory: true)
// Browser (`npm run dev`) uses 3100. Desktop keeps a separate listener so the
// two workflows never start or share each other's board process.
private let desktopBoardPort = runtimeSettings.desktopPort
private let jiraHelperPort = runtimeSettings.helperPort
private let jiraHelperHost = runtimeSettings.helperHost
private let boardURL = URL(string: "http://localhost:\(desktopBoardPort)/")!
private let boardHealthURL = URL(string: "http://localhost:\(desktopBoardPort)/api/app-status")!
private let jiraHelperHealthURL = URL(string: "http://\(jiraHelperHost):\(jiraHelperPort)/api/jira/status")!

private let expectedBoardProtocolVersion = runtimeSettings.appProtocolVersion
private let expectedJiraHelperProtocolVersion = runtimeSettings.helperProtocolVersion

// Native key equivalents run before WebKit or window commands. Only the
// advertised tag shortcuts are intercepted, including Cmd-W.
private final class TagShortcutWebView: WKWebView {
    var tagShortcutKeys = Set<String>()

    override func performKeyEquivalent(with event: NSEvent) -> Bool {
        let modifiers = event.modifierFlags.intersection([.command, .control, .option, .shift])
        if event.type == .keyDown, modifiers == .command || modifiers == .control,
           let key = event.charactersIgnoringModifiers?.lowercased(), tagShortcutKeys.contains(key) {
            if !event.isARepeat,
               let encoded = try? JSONSerialization.data(withJSONObject: key, options: [.fragmentsAllowed]),
               let json = String(data: encoded, encoding: .utf8) {
                let script = modifiers == .control
                    ? "window.dispatchEvent(new KeyboardEvent('keydown', {key: \(json), ctrlKey: true, bubbles: true, cancelable: true}))"
                    : "window.dispatchEvent(new CustomEvent('task-board-tag-shortcut', {detail: \(json)}))"
                evaluateJavaScript(script, completionHandler: nil)
            }
            return true
        }
        return super.performKeyEquivalent(with: event)
    }
}

final class AppDelegate: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
    // The WebKit view is the app's visible, browser-free board window.
    private var window: NSWindow!
    private var webView: TagShortcutWebView!

    // Only processes started by this app are stopped when the window closes.
    // Desktop never reuses or launches the browser `npm run dev` workflow.
    private var boardProcess: Process?
    private var jiraHelperProcess: Process?
    private var boardStarted = false
    private var jiraHelperStarted = false
    // Service health checks run every few seconds, but should never reload the
    // native board. Reloading creates a new React session and makes its initial
    // Jira sync appear as a disruptive screen refresh.
    private var boardLoadedInNativeWindow = false

    // Startup is asynchronous because the local board can take a few seconds
    // to prepare its D1 database. Limiting retries prevents an endless blank
    // window if Node, npm, or another local service has a real problem.
    private var startupAttempts = 0
    private var taskSounds: [String: NSSound] = [:]
    private var serviceMonitorTimer: Timer?

    func applicationDidFinishLaunching(_ notification: Notification) {
        // Use a normal macOS application policy so the icon appears in the Dock
        // and the app can be found through Spotlight like any other app.
        NSApp.setActivationPolicy(.regular)
        configureApplicationIcon()
        configureMenu()
        logDesktop("Starting Personal Jira Board.")
        configureWindow()
        showStartingPage()
        ensureLocalServices()
        NSApp.activate(ignoringOtherApps: true)
    }

    private var iconTheme: String?
    private var themeIcons: [String: NSImage] = [:]

    private func configureApplicationIcon(theme: String? = nil) {
        let theme = theme ?? UserDefaults.standard.string(forKey: "appIconTheme") ?? "light"
        guard ["light", "dark"].contains(theme), iconTheme != theme else { return }
        // Finder normally reads AppIcon.icns from Info.plist. Assigning the
        // bundled high-resolution PNG as well makes the running Dock icon
        // update immediately, even if macOS cached an older local build.
        if themeIcons[theme] == nil,
           let url = Bundle.main.url(forResource: theme == "dark" ? "AppIconDark" : "AppIcon", withExtension: "png") {
            themeIcons[theme] = NSImage(contentsOf: url)
        }
        guard let icon = themeIcons[theme] else { return }
        NSApp.applicationIconImage = icon
        iconTheme = theme
        UserDefaults.standard.set(theme, forKey: "appIconTheme")
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        true
    }

    func applicationWillTerminate(_ notification: Notification) {
        // Leave separately started developer servers untouched, but clean up
        // the local processes owned by this app to avoid background servers.
        stopOwnedProcess(boardProcess)
        stopOwnedProcess(jiraHelperProcess)
        serviceMonitorTimer?.invalidate()
        logDesktop("Closing Personal Jira Board.")
    }

    private func configureMenu() {
        // The native menu keeps the familiar Cmd-Q behaviour and provides an
        // explicit way to reopen the loopback board after the first launch.
        // Edit must include the standard cut/copy/paste selectors — without
        // them, WKWebView never receives Cmd-C / Cmd-V from the responder chain.
        let mainMenu = NSMenu()
        let appMenuItem = NSMenuItem()
        let appMenu = NSMenu()
        appMenu.addItem(
            withTitle: "Quit Personal Jira Board",
            action: #selector(NSApplication.terminate(_:)),
            keyEquivalent: "q"
        )
        appMenuItem.submenu = appMenu
        mainMenu.addItem(appMenuItem)

        let editMenuItem = NSMenuItem()
        let editMenu = NSMenu(title: "Edit")
        editMenu.addItem(
            withTitle: "Undo",
            action: #selector(UndoManager.undo),
            keyEquivalent: "z"
        )
        editMenu.addItem(
            withTitle: "Redo",
            action: #selector(UndoManager.redo),
            keyEquivalent: "Z"
        )
        editMenu.addItem(NSMenuItem.separator())
        editMenu.addItem(
            withTitle: "Cut",
            action: #selector(NSText.cut(_:)),
            keyEquivalent: "x"
        )
        editMenu.addItem(
            withTitle: "Copy",
            action: #selector(NSText.copy(_:)),
            keyEquivalent: "c"
        )
        editMenu.addItem(
            withTitle: "Paste",
            action: #selector(NSText.paste(_:)),
            keyEquivalent: "v"
        )
        editMenu.addItem(
            withTitle: "Select All",
            action: #selector(NSText.selectAll(_:)),
            keyEquivalent: "a"
        )
        editMenuItem.submenu = editMenu
        mainMenu.addItem(editMenuItem)

        let boardMenuItem = NSMenuItem()
        let boardMenu = NSMenu(title: "Board")
        boardMenu.addItem(
            withTitle: "Open in Browser",
            action: #selector(openBoardInBrowser(_:)),
            keyEquivalent: "b"
        )
        boardMenuItem.submenu = boardMenu
        mainMenu.addItem(boardMenuItem)
        NSApp.mainMenu = mainMenu
    }

    @objc private func openBoardInBrowser(_ sender: Any?) {
        // `localhost` never leaves this Mac. Opening it in the default browser
        // gives users a full browser view while the native window remains open.
        NSWorkspace.shared.open(boardURL)
    }

    private func configureWindow() {
        // JavaScript is needed for the React board. New external windows are
        // handled below so Jira links open in the user's normal browser.
        let configuration = WKWebViewConfiguration()
        configuration.preferences.javaScriptCanOpenWindowsAutomatically = true
        configuration.userContentController.add(self, name: "taskTagShortcuts")
        configuration.userContentController.add(self, name: "taskSounds")
        configuration.userContentController.add(self, name: "taskTheme")
        configuration.userContentController.add(self, name: "taskUpdates")
        configuration.userContentController.add(self, name: "taskFiles")
        webView = TagShortcutWebView(frame: .zero, configuration: configuration)
        webView.navigationDelegate = self
        webView.uiDelegate = self

        window = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 1500, height: 920),
            styleMask: [.titled, .closable, .miniaturizable, .resizable],
            backing: .buffered,
            defer: false
        )
        window.title = "Personal Jira Board"
        window.titlebarAppearsTransparent = false
        window.contentView = webView
        window.center()
        window.setFrameAutosaveName("PersonalJiraBoardWindow")
        window.makeKeyAndOrderFront(nil)
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame,
              let origin = message.webView?.url, origin.scheme == "http",
              origin.host == "localhost", origin.port == desktopBoardPort else { return }
        if message.name == "taskTheme", let theme = message.body as? String {
            configureApplicationIcon(theme: theme); return
        }
        if message.name == "taskFiles", let body = message.body as? [String: Any] {
            handleLocalFiles(body); return
        }
        if message.name == "taskUpdates", let id = message.body as? String {
            guard UUID(uuidString: id) != nil, id == id.lowercased() else { return }
            let directory = applicationSupportDirectory.appendingPathComponent("updates/jobs/\(id)")
            do {
                let agent = Process(); agent.executableURL = directory.appendingPathComponent("node")
                agent.arguments = [directory.appendingPathComponent("update-agent.mjs").path, directory.appendingPathComponent("job.json").path]
                var environment = ProcessInfo.processInfo.environment
                environment["PJB_LOG_DIR"] = desktopLog.directory.path
                agent.environment = environment
                agent.standardOutput = FileHandle.nullDevice; agent.standardError = FileHandle.nullDevice
                try agent.run(); NSApp.terminate(nil)
            } catch {
                webView.evaluateJavaScript("window.dispatchEvent(new CustomEvent('personal-jira-update-error', {detail:'The installer could not start. Try again.'}))", completionHandler: nil)
            }
            return
        }
        if message.name == "taskSounds", let name = message.body as? String, ["complete", "reminder"].contains(name) {
            if taskSounds[name] == nil {
                taskSounds[name] = NSSound(contentsOf: projectDirectory.appendingPathComponent("public/sounds/\(name).wav"), byReference: false)
            }
            taskSounds[name]?.stop()
            taskSounds[name]?.play()
            return
        }
        guard message.name == "taskTagShortcuts", let keys = message.body as? [String] else { return }
        let reserved: Set<String> = ["a", "c", "q", "v", "x", "z"]
        webView.tagShortcutKeys = Set(keys.filter {
            $0.range(of: "^[a-z0-9=-]$", options: .regularExpression) != nil && !reserved.contains($0)
        })
    }

    private func fileReply(_ id: String, _ values: [String: Any]) {
        var body = values; body["requestId"] = id
        guard let data = try? JSONSerialization.data(withJSONObject: body), let json = String(data: data, encoding: .utf8) else { return }
        webView.evaluateJavaScript("window.dispatchEvent(new CustomEvent('task-board-files-response',{detail:\(json)}))", completionHandler: nil)
    }
    private func localFileURL(_ value: String) -> URL? {
        guard value.count <= 16000, let url = URL(string: value), url.isFileURL,
              (url.host == nil || url.host == "" || url.host == "localhost"), url.query == nil, url.fragment == nil,
              !url.path.contains("\0"), url.path.hasPrefix("/"), !url.path.hasPrefix("//") else { return nil }
        return url.standardizedFileURL
    }
    private func referencePaths(_ urls: [URL]) -> [String] {
        return urls.compactMap { ($0 as NSURL).filePathURL?.standardizedFileURL }.filter(existingItem).map { url in
            var directory: ObjCBool = false
            FileManager.default.fileExists(atPath: url.path, isDirectory: &directory)
            return URL(fileURLWithPath: url.path, isDirectory: directory.boolValue).absoluteString
        }
    }
    private func existingItem(_ url: URL) -> Bool {
        return FileManager.default.fileExists(atPath: url.path)
    }
    private func handleLocalFiles(_ body: [String: Any]) {
        guard let id = body["requestId"] as? String, UUID(uuidString: id) != nil, let action = body["action"] as? String else { return }
        if action == "choose" {
            let panel = NSOpenPanel(); panel.canChooseDirectories = true; panel.canChooseFiles = true; panel.treatsFilePackagesAsDirectories = false; panel.allowsMultipleSelection = true
            panel.prompt = "Link items"; panel.message = "Link files, folders or apps; their contents stay on this computer."
            panel.beginSheetModal(for: window) { [weak self] response in
                guard let self else { return }
                let files = response == .OK ? self.referencePaths(panel.urls) : []
                if response == .OK && files.count != panel.urls.count { self.fileReply(id, ["error": "A selected item is no longer available. Please choose it again."]); return }
                self.fileReply(id, ["files": files])
            }
        } else if action == "save-report" {
            guard let text = body["text"] as? String, let name = body["name"] as? String,
                  name.range(of: #"\A(?:monthly-completions|completed-tasks-[0-9]{4}-[0-9]{2}-[0-9]{2}-to-[0-9]{4}-[0-9]{2}-[0-9]{2})\.csv\z"#,
                             options: .regularExpression) != nil else {
                fileReply(id, ["error": "The report could not be exported."]); return
            }
            let panel = NSSavePanel()
            panel.allowedContentTypes = [.commaSeparatedText]
            panel.nameFieldStringValue = name
            panel.beginSheetModal(for: window) { [weak self] response in
                guard let self else { return }
                guard response == .OK, let destination = panel.url else {
                    self.fileReply(id, ["saved": false]); return
                }
                do {
                    try text.write(to: destination, atomically: true, encoding: .utf8)
                    self.fileReply(id, ["saved": true])
                } catch {
                    self.fileReply(id, ["error": "The CSV could not be saved. Try a different location."])
                }
            }
        } else if action == "resolve-drop" {
            let expected = body["names"] as? [String] ?? []
            let urls = (NSPasteboard(name: .drag).readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL] ?? []).filter { $0.isFileURL && existingItem($0) }
            let normalize: (String) -> String = { $0.precomposedStringWithCanonicalMapping }
            guard !urls.isEmpty, urls.count <= 100, expected.isEmpty || expected.map(normalize).sorted() == urls.map({ normalize($0.lastPathComponent) }).sorted() else {
                fileReply(id, ["error": "Drop files or folders from Finder, or use Add files."]); return
            }
            fileReply(id, ["files": referencePaths(urls)])
        } else if action == "status" {
            let urls = Array((body["urls"] as? [String] ?? []).prefix(100))
            fileReply(id, ["exists": Dictionary(urls.map { value in (value, localFileURL(value).map(existingItem) ?? false) }, uniquingKeysWith: { a, _ in a })])
        } else if action == "open", let value = body["url"] as? String {
            guard let url = localFileURL(value), existingItem(url) else { fileReply(id, ["opened": false]); return }
            if NSWorkspace.shared.open(url) { fileReply(id, ["opened": true]) }
            else { fileReply(id, ["error": "No application could open this file."]) }
        }
    }

    private func showStartingPage(message: String = "Starting Personal Jira Board…") {
        // Show a useful native-looking placeholder while the local services
        // start instead of presenting an empty WebKit view.
        let html = """
        <!doctype html><html><head><meta name="color-scheme" content="light dark">
        <style>
          body { margin:0; min-height:100vh; display:grid; place-items:center;
                 font:600 16px -apple-system, BlinkMacSystemFont, sans-serif;
                 color:#456067; background:#f3f6f5; }
          main { text-align:center; padding:40px; }
          .mark { width:44px; height:44px; margin:0 auto 18px; border-radius:13px;
                  display:grid; place-items:center; color:white; background:#087b75;
                  font-weight:800; letter-spacing:.04em; }
          p { margin:7px 0; color:#748187; font-size:13px; font-weight:500; }
          @media (prefers-color-scheme: dark) {
            body { color:#d9e5e8; background:#10212a; } p { color:#91a3aa; }
          }
        </style></head><body><main><div class="mark">PT</div>
        <div>\(message)</div><p>The board and Jira connection are being prepared locally.</p>
        </main></body></html>
        """
        webView.loadHTMLString(html, baseURL: nil)
    }

    private func ensureLocalServices() {
        guard
            FileManager.default.isExecutableFile(atPath: nodeExecutable.path),
            FileManager.default.fileExists(
                atPath: bundledProjectDirectory.appendingPathComponent("vite.config.ts").path
            )
        else {
            showStartingPage(message: "This application bundle is incomplete. Rebuild and reinstall Personal Jira Board.")
            return
        }
        guard prepareWritableProject() else {
            showStartingPage(
                message: "The bundled board could not be prepared. Quit other Personal Jira Board copies and reopen the app."
            )
            return
        }

        // Reuse only compatible local services. An older app can leave its
        // board or Jira helper listening after an upgrade; checking a protocol
        // value prevents this app from silently loading that stale code.
        serviceHealthCheck(
            boardHealthURL,
            protocolKey: "appProtocolVersion",
            expectedVersion: expectedBoardProtocolVersion
        ) { [weak self] boardReady in
            guard let self else { return }
            guard let boardReady else { self.showPortConflict(desktopBoardPort); return }
            self.serviceHealthCheck(
                jiraHelperHealthURL,
                protocolKey: "protocolVersion",
                expectedVersion: expectedJiraHelperProtocolVersion
            ) { [weak self] jiraHelperReady in
                guard let self else { return }
                guard let jiraHelperReady else { self.showPortConflict(jiraHelperPort); return }
                DispatchQueue.main.async {
                    // A child can exit after a successful startup (for example
                    // after a local port conflict is resolved). Restart only
                    // the missing service rather than leaving the UI with a
                    // permanent "helper is not running" banner.
                    if !boardReady && (!self.boardStarted || self.boardProcess?.isRunning != true) {
                        self.boardStarted = true
                        self.boardProcess = self.startNodeProcess(arguments: [
                            "node_modules/vinext/dist/cli.js", "dev",
                            "--port", String(desktopBoardPort)
                        ])
                    }
                    if !jiraHelperReady && (!self.jiraHelperStarted || self.jiraHelperProcess?.isRunning != true) {
                        self.jiraHelperStarted = true
                        self.jiraHelperProcess = self.startNodeProcess(
                            arguments: ["local/jira-server.mjs"]
                        )
                    }

                    if boardReady && jiraHelperReady {
                        // Stay in the native window only. Opening the system
                        // browser is opt-in via Board → Open in Browser.
                        if !self.boardLoadedInNativeWindow {
                            self.boardLoadedInNativeWindow = true
                            self.webView.load(URLRequest(url: boardURL))
                        }
                        self.startServiceMonitor()
                        return
                    }

                    self.startupAttempts += 1
                    if self.startupAttempts >= 90 {
                        self.showStartingPage(
                            message: "The local board could not start. See \(desktopLog.directory.appendingPathComponent("app.log").path)."
                        )
                        return
                    }
                    DispatchQueue.main.asyncAfter(deadline: .now() + 1) {
                        self.ensureLocalServices()
                    }
                }
            }
        }
    }

    private func startServiceMonitor() {
        // The native window relies on two local processes on desktop-only
        // ports. Check them periodically after startup so an unexpected helper
        // exit repairs itself without requiring the user to quit and relaunch.
        guard serviceMonitorTimer == nil else { return }
        serviceMonitorTimer = Timer.scheduledTimer(
            withTimeInterval: 5,
            repeats: true
        ) { [weak self] _ in
            self?.ensureLocalServices()
        }
    }

    private func projectLooksComplete(at directory: URL) -> Bool {
        // Verify the files needed by the local personal board are present.
        let required = ["vite.config.ts", "lib", "config/app.json", "app", "local/jira-api.mjs"]
        return required.allSatisfy { name in
            FileManager.default.fileExists(atPath: directory.appendingPathComponent(name).path)
        }
    }

    private func prepareWritableProject() -> Bool {
        // Vite and Miniflare generate caches while they run. A notarized bundle
        // is immutable, so install the bundled web payload into a versioned,
        // per-user runtime directory on first launch. The database remains in
        // the separate data/ directory and is never replaced during upgrades.
        if projectLooksComplete(at: projectDirectory) {
            do {
                let account = try Data(contentsOf: accountURL)
                let target = projectDirectory.appendingPathComponent("config/app.json")
                if (try? Data(contentsOf: target)) != account {
                    try account.write(to: target, options: .atomic)
                }
                return true
            } catch { return false }
        }

        // Include the process ID so two app copies opened during an upgrade do
        // not write into the same staging directory.
        let stagingDirectory = installedProjectsDirectory.appendingPathComponent(
            ".installing-\(buildIdentifier)-\(ProcessInfo.processInfo.processIdentifier)",
            isDirectory: true
        )
        do {
            try FileManager.default.createDirectory(
                at: installedProjectsDirectory,
                withIntermediateDirectories: true
            )
            if FileManager.default.fileExists(atPath: stagingDirectory.path) {
                try FileManager.default.removeItem(at: stagingDirectory)
            }
            try FileManager.default.copyItem(at: bundledProjectDirectory, to: stagingDirectory)
            try Data(contentsOf: accountURL).write(to: stagingDirectory.appendingPathComponent("config/app.json"), options: .atomic)

            // Another process may have completed the same installation while
            // this copy was in progress. Prefer its complete result; otherwise
            // replace an incomplete cache from an older bundle.
            if projectLooksComplete(at: projectDirectory) {
                try FileManager.default.removeItem(at: stagingDirectory)
                return true
            }
            if FileManager.default.fileExists(atPath: projectDirectory.path) {
                try FileManager.default.removeItem(at: projectDirectory)
            }
            try FileManager.default.moveItem(at: stagingDirectory, to: projectDirectory)

            // Do not delete older runtime copies here. A user may briefly have
            // the previous app open while launching an update; deleting its
            // source tree causes both versions to fail. Old copies are harmless
            // caches and contain no task/comment data.
            return true
        } catch {
            let line = "\n[desktop] Could not install bundled board: \(error)\n"
            if let data = line.data(using: .utf8) {
                try? desktopLog.handle?.write(contentsOf: data)
            }
            return false
        }
    }

    private func serviceHealthCheck(
        _ url: URL,
        protocolKey: String,
        expectedVersion: Int,
        completion: @escaping (Bool?) -> Void
    ) {
        // A status code alone is insufficient: an older app may still answer
        // on the same port. Confirm its protocol before considering it ready.
        var request = URLRequest(url: url)
        request.timeoutInterval = 1.5
        URLSession.shared.dataTask(with: request) { data, response, _ in
            let status = (response as? HTTPURLResponse)?.statusCode ?? 0
            var actualVersion = 0
            var actualConfiguration = ""
            if
                let data,
                let object = try? JSONSerialization.jsonObject(with: data),
                let payload = object as? [String: Any]
            {
                actualVersion = (payload[protocolKey] as? NSNumber)?.intValue ?? 0
                actualConfiguration = payload["configId"] as? String ?? ""
            }

            if (200...299).contains(status), actualVersion == expectedVersion,
               actualConfiguration == runtimeSettings.configurationId {
                completion(true)
                return
            }

            if status != 0 {
                completion(nil)
                return
            }
            completion(false)
        }.resume()
    }

    private func showPortConflict(_ port: Int) {
        DispatchQueue.main.async {
            self.boardLoadedInNativeWindow = false
            self.showStartingPage(message: "Another app is using local port \(port). Close that app, then reopen Personal Jira Board.")
        }
    }

    private func startNodeProcess(arguments: [String]) -> Process? {
        // Use the Node executable shipped in this application. End users do
        // not need Homebrew, Node, npm, or a copy of this Git repository.
        let process = Process()
        process.executableURL = nodeExecutable
        process.arguments = arguments
        process.currentDirectoryURL = projectDirectory

        try? FileManager.default.createDirectory(
            at: runtimeStateDirectory,
            withIntermediateDirectories: true
        )
        var environment = ProcessInfo.processInfo.environment
        environment["PATH"] = [
            nodeExecutable.deletingLastPathComponent().path,
            "/usr/bin",
            "/bin",
            environment["PATH"] ?? ""
        ].joined(separator: ":")
        environment["PERSONAL_TASK_BOARD_DATA_DIR"] = taskDataDirectory.path
        environment["PJB_NODE_DATABASE"] = "1"
        environment["PORT"] = String(desktopBoardPort)
        environment["PJB_UPDATE_TARGET"] = Bundle.main.bundleURL.path
        environment["PJB_NATIVE_PID"] = String(ProcessInfo.processInfo.processIdentifier)
        #if arch(arm64)
        environment["PJB_UPDATE_PLATFORM"] = "darwin-arm64"
        #else
        environment["PJB_UPDATE_PLATFORM"] = "darwin-x64"
        #endif
        environment["WRANGLER_WRITE_LOGS"] = "false"
        environment["WRANGLER_LOG_PATH"] = desktopLog.directory.appendingPathComponent("wrangler.log").path
        environment["MINIFLARE_REGISTRY_PATH"] = runtimeStateDirectory
            .appendingPathComponent("registry").path
        environment["XDG_CACHE_HOME"] = runtimeStateDirectory
            .appendingPathComponent("cache", isDirectory: true).path
        process.environment = environment

        // Merge standard output and errors into one log. The app never exposes
        // Jira cookies, tokens, or passwords in this log; the helper keeps its
        // session values in memory only.
        let pipe = Pipe()
        process.standardOutput = pipe
        process.standardError = pipe
        pipe.fileHandleForReading.readabilityHandler = { handle in
            let data = handle.availableData
            guard !data.isEmpty else { handle.readabilityHandler = nil; return }
            try? desktopLog.handle?.write(contentsOf: data)
        }
        process.terminationHandler = { process in
            logDesktop("Local process exited with status \(process.terminationStatus).")
        }

        do {
            try process.run()
            return process
        } catch {
            logDesktop("Could not start \(arguments.joined(separator: " ")): \(error.localizedDescription)")
            return nil
        }
    }

    private func stopOwnedProcess(_ process: Process?) {
        guard let process, process.isRunning else { return }
        process.terminate()
    }

    private func isLocalBoardURL(_ url: URL) -> Bool {
        // Only the local board is rendered in-app. Jira and other external
        // links deliberately use the system browser where corporate SSO works.
        guard let host = url.host?.lowercased() else { return false }
        return host == "localhost" || host == "127.0.0.1"
    }

    func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationAction: WKNavigationAction,
        decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
        guard let url = navigationAction.request.url else {
            decisionHandler(.cancel)
            return
        }
        if isLocalBoardURL(url) || url.scheme == "about" {
            decisionHandler(.allow)
        } else {
            NSWorkspace.shared.open(url)
            decisionHandler(.cancel)
        }
    }

    func webView(
        _ webView: WKWebView,
        createWebViewWith configuration: WKWebViewConfiguration,
        for navigationAction: WKNavigationAction,
        windowFeatures: WKWindowFeatures
    ) -> WKWebView? {
        // Target="_blank" Jira links arrive here. Hand them to macOS rather
        // than silently dropping them because this app has no browser tabs.
        if let url = navigationAction.request.url {
            NSWorkspace.shared.open(url)
        }
        return nil
    }

    func webView(
        _ webView: WKWebView,
        runOpenPanelWith parameters: WKOpenPanelParameters,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping ([URL]?) -> Void
    ) {
        let panel = NSOpenPanel()
        panel.title = "Attach files"
        panel.prompt = "Attach"
        panel.canChooseFiles = true
        panel.canChooseDirectories = false
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        if let window = webView.window {
            panel.beginSheetModal(for: window) { response in
                completionHandler(response == .OK ? panel.urls : nil)
            }
        } else {
            completionHandler(panel.runModal() == .OK ? panel.urls : nil)
        }
    }

    // Without these UIDelegate hooks, window.confirm / alert resolve as
    // cancelled (false) and History Delete / Delete this Jira appear broken.
    func webView(
        _ webView: WKWebView,
        runJavaScriptAlertPanelWithMessage message: String,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping () -> Void
    ) {
        let alert = NSAlert()
        alert.messageText = "Personal Jira Board"
        alert.informativeText = message
        alert.alertStyle = .informational
        alert.addButton(withTitle: "OK")
        presentJavaScriptAlert(alert) { _ in
            completionHandler()
        }
    }

    func webView(
        _ webView: WKWebView,
        runJavaScriptConfirmPanelWithMessage message: String,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping (Bool) -> Void
    ) {
        let alert = NSAlert()
        alert.messageText = "Personal Jira Board"
        alert.informativeText = message
        alert.alertStyle = .warning
        alert.addButton(withTitle: "OK")
        alert.addButton(withTitle: "Cancel")
        presentJavaScriptAlert(alert) { response in
            completionHandler(response == .alertFirstButtonReturn)
        }
    }

    private func presentJavaScriptAlert(
        _ alert: NSAlert,
        completion: @escaping (NSApplication.ModalResponse) -> Void
    ) {
        if let window, window.isVisible {
            alert.beginSheetModal(for: window, completionHandler: completion)
        } else {
            completion(alert.runModal())
        }
    }
}

let application = NSApplication.shared
let delegate = AppDelegate()
application.delegate = delegate
application.run()
