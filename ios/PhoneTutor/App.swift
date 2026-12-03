import UIKit
import UniformTypeIdentifiers
import UserNotifications
import WebKit

@main
final class AppDelegate: UIResponder, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        UNUserNotificationCenter.current().delegate = self
        return true
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        completionHandler([.banner, .sound])
    }
}

final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?
    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let scene = scene as? UIWindowScene else { return }
        let window = UIWindow(windowScene: scene)
        window.rootViewController = PlannerView()
        self.window = window
        window.makeKeyAndVisible()
    }
}

// A stable app origin keeps WebKit storage attached to the planner across App Store updates.
// Only bundled static files are addressed by this handler.
private final class BundledApp: NSObject, WKURLSchemeHandler {
    static let entry = URL(string: "phonetutor://app/index.html")!
    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url, url.host == "app", let path = Bundle.main.resourceURL else {
            task.didFailWithError(URLError(.badURL)); return
        }
        let root = path.appendingPathComponent("web", isDirectory: true).standardizedFileURL
        let file = root.appendingPathComponent(url.path).standardizedFileURL
        guard file.path.hasPrefix(root.path + "/"), let data = try? Data(contentsOf: file, options: .mappedIfSafe) else {
            task.didFailWithError(URLError(.fileDoesNotExist)); return
        }
        let mime: String?
        switch file.pathExtension {
        case "js", "mjs": mime = "text/javascript"
        case "css": mime = "text/css"
        case "html": mime = "text/html"
        default: mime = UTType(filenameExtension: file.pathExtension)?.preferredMIMEType
        }
        task.didReceive(URLResponse(url: url, mimeType: mime, expectedContentLength: data.count, textEncodingName: nil))
        task.didReceive(data)
        task.didFinish()
    }
    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}
}

private final class Relay: NSObject, WKScriptMessageHandler {
    weak var owner: PlannerView?
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame,
              let url = message.frameInfo.request.url, url.scheme == "phonetutor", url.host == "app", url.path == "/index.html",
              let body = message.body as? [String: Any] else { return }
        owner?.receive(body)
    }
}

@MainActor
final class PlannerView: UIViewController, WKNavigationDelegate, WKUIDelegate {
    private var web: WKWebView!
    private let classroom = Classroom()
    private let materials = Materials()
    private let reminders = StudyReminders()

    override func viewDidLoad() {
        super.viewDidLoad()
        let config = WKWebViewConfiguration()
        config.setURLSchemeHandler(BundledApp(), forURLScheme: "phonetutor")
        let relay = Relay()
        relay.owner = self
        config.userContentController.add(relay, name: "phoneTutor")
        web = WKWebView(frame: .zero, configuration: config)
        web.navigationDelegate = self
        web.uiDelegate = self
        let paper = UIColor(red: 0.97, green: 0.97, blue: 0.94, alpha: 1)
        web.isOpaque = false
        web.backgroundColor = paper
        view.backgroundColor = paper
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(web)
        let safe = view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([web.topAnchor.constraint(equalTo: safe.topAnchor),
                                     web.leadingAnchor.constraint(equalTo: safe.leadingAnchor),
                                     web.trailingAnchor.constraint(equalTo: safe.trailingAnchor),
                                     web.bottomAnchor.constraint(equalTo: safe.bottomAnchor)])
        materials.presenter = self
        web.load(URLRequest(url: BundledApp.entry))
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        classroom.window = view.window
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let url = navigationAction.request.url
        if navigationAction.targetFrame?.isMainFrame == true, url?.scheme == "phonetutor",
           url?.host == "app", url?.path == "/index.html" {
            decisionHandler(.allow)
        } else {
            decisionHandler(.cancel)
            if navigationAction.navigationType == .linkActivated, let url,
               ["https", "http"].contains(url.scheme?.lowercased() ?? ""), url.host != nil {
                UIApplication.shared.open(url)
            }
        }
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { webView.load(URLRequest(url: BundledApp.entry)) }

    func receive(_ message: [String: Any]) {
        guard let id = message["id"], id is String || id is NSNumber,
              let action = message["action"] as? String else { return }
        let payload = message["payload"] as? [String: Any] ?? [:]
        Task {
            var reply: [String: Any] = ["id": id]
            do {
                reply["value"] = try await run(action, payload)
                reply["ok"] = true
            } catch {
                reply["error"] = error.localizedDescription
                reply["ok"] = false
            }
            web.callAsyncJavaScript("if (typeof window.PhoneTutorReceive === 'function') window.PhoneTutorReceive(reply)",
                                    arguments: ["reply": reply], in: nil, in: .page, completionHandler: nil)
        }
    }

    private func run(_ action: String, _ payload: [String: Any]) async throws -> Any {
        switch action {
        case "getSecret":
            switch payload["key"] as? String {
            case "aiKey": return try Vault.read("aiKey")?.isEmpty == false
            case "classroomToken": return try classroom.connected()
            default: throw AppIssue("Unknown credential.")
            }
        case "setSecret":
            guard payload["key"] as? String == "aiKey", let value = payload["value"] as? String,
                  value.count <= 4096, value.rangeOfCharacter(from: .newlines) == nil else { throw AppIssue("Invalid API key.") }
            try Vault.save(value.trimmingCharacters(in: .whitespaces), for: "aiKey")
            return true
        case "request":
            switch payload["service"] as? String {
            case "ai": return try await Services.askAI(payload)
            case "classroom": return try await classroom.courses(payload)
            default: throw AppIssue("Unknown service.")
            }
        case "reportContent": return try await Services.report(payload)
        case "classroomStatus": return try classroom.connected()
        case "classroomConnect": return try await classroom.connect()
        case "classroomDisconnect": return try await classroom.disconnect()
        case "pickFile": return try await materials.pick(syllabus: payload["kind"] as? String == "syllabus")
        case "openFile":
            guard let uri = payload["uri"] as? String else { throw AppIssue("Missing file.") }
            try materials.open(uri); return true
        case "deleteFile":
            guard let uri = payload["uri"] as? String else { throw AppIssue("Missing file.") }
            try materials.remove(uri); return true
        case "openLink":
            guard let link = payload["url"] as? String, let url = URL(string: link),
                  ["http", "https"].contains(url.scheme?.lowercased() ?? ""), url.host != nil else { throw AppIssue("Enter a valid web link.") }
            guard await UIApplication.shared.open(url) else { throw AppIssue("The link could not be opened.") }
            return true
        case "reminders":
            guard let items = payload["items"] as? [[String: Any]] else { throw AppIssue("Invalid reminder list.") }
            return try await reminders.replace(with: items, prompt: payload["requestPermission"] as? Bool ?? false)
        case "clearData":
            try Vault.save(nil, for: "aiKey")
            _ = try await classroom.disconnect()
            try materials.clear()
            let snapshot = try stateFile()
            if FileManager.default.fileExists(atPath: snapshot.path) { try FileManager.default.removeItem(at: snapshot) }
            _ = try await reminders.replace(with: [])
            UNUserNotificationCenter.current().removeAllDeliveredNotifications()
            return true
        default: throw AppIssue("Unknown device action.")
        }
    }

    private func stateFile() throws -> URL {
        let directory = try FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask,
                                                    appropriateFor: nil, create: true)
        return directory.appendingPathComponent("planner-state.json")
    }

    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (String?) -> Void) {
        guard frame.isMainFrame, frame.request.url == BundledApp.entry else { completionHandler(nil); return }
        do {
            let file = try stateFile()
            if prompt == "__phonetutor_read_state__" {
                completionHandler(FileManager.default.fileExists(atPath: file.path) ? try String(contentsOf: file, encoding: .utf8) : nil)
            } else if prompt == "__phonetutor_write_state__", let text = defaultText {
                try Data(text.utf8).write(to: file, options: [.atomic, .completeFileProtection])
                completionHandler("ok")
            } else { completionHandler(nil) }
        } catch { completionHandler(prompt == "__phonetutor_read_state__" ? "#unreadable" : nil) }
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo,
                 completionHandler: @escaping () -> Void) {
        guard presentedViewController == nil else { completionHandler(); return }
        let sheet = UIAlertController(title: "PhoneTutor", message: message, preferredStyle: .alert)
        sheet.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler() })
        present(sheet, animated: true)
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo,
                 completionHandler: @escaping (Bool) -> Void) {
        guard presentedViewController == nil else { completionHandler(false); return }
        let sheet = UIAlertController(title: "PhoneTutor", message: message, preferredStyle: .alert)
        sheet.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completionHandler(false) })
        sheet.addAction(UIAlertAction(title: "Continue", style: .default) { _ in completionHandler(true) })
        present(sheet, animated: true)
    }
}
