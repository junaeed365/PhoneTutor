import Foundation
import Security
import UserNotifications

struct AppIssue: LocalizedError {
    let message: String
    init(_ message: String) { self.message = message }
    var errorDescription: String? { message }
}

enum Vault {
    private static func query(_ key: String) -> [String: Any] {
        [kSecClass as String: kSecClassGenericPassword,
         kSecAttrService as String: (Bundle.main.bundleIdentifier ?? "PhoneTutor") + ".vault",
         kSecAttrAccount as String: key]
    }

    static func read(_ key: String) throws -> String? {
        var request = query(key)
        request[kSecReturnData as String] = true
        request[kSecMatchLimit as String] = kSecMatchLimitOne
        var value: CFTypeRef?
        let status = SecItemCopyMatching(request as CFDictionary, &value)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess, let data = value as? Data else {
            throw AppIssue("Unlock your device to read saved credentials.")
        }
        return String(data: data, encoding: .utf8)
    }

    static func save(_ value: String?, for key: String) throws {
        let request = query(key)
        guard let value, !value.isEmpty else {
            let status = SecItemDelete(request as CFDictionary)
            guard [errSecSuccess, errSecItemNotFound].contains(status) else {
                throw AppIssue("Could not remove the saved credential.")
            }
            return
        }
        let fields: [String: Any] = [kSecValueData as String: Data(value.utf8),
                                     kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlockedThisDeviceOnly]
        var status = SecItemUpdate(request as CFDictionary, fields as CFDictionary)
        if status == errSecItemNotFound {
            status = SecItemAdd(request.merging(fields) { _, new in new } as CFDictionary, nil)
        }
        guard status == errSecSuccess else { throw AppIssue("Could not save this credential.") }
    }
}

// Provider keys may only be sent to the initial, allowlisted HTTPS endpoint.
private final class NoRedirects: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
                    completionHandler: @escaping (URLRequest?) -> Void) { completionHandler(nil) }
}

struct ProviderIssue: LocalizedError {
    let status: Int
    let message: String
    var errorDescription: String? { message }
}

enum Services {
    private static let session: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.urlCache = nil
        config.httpCookieStorage = nil
        config.urlCredentialStorage = nil
        config.timeoutIntervalForRequest = 75
        config.timeoutIntervalForResource = 120
        return URLSession(configuration: config, delegate: NoRedirects(), delegateQueue: nil)
    }()

    static func fetch(_ request: URLRequest) async throws -> [String: Any] {
        let (data, response) = try await session.data(for: request)
        guard let http = response as? HTTPURLResponse else { throw AppIssue("No response from the service.") }
        let json = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
        guard (200...299).contains(http.statusCode) else {
            let info = (json?["error"] as? [String: Any])?["message"] as? String
            let oauthInfo = json?["error_description"] as? String
            throw ProviderIssue(status: http.statusCode,
                                message: String((info ?? oauthInfo ?? "The service returned HTTP \(http.statusCode).").prefix(450)))
        }
        if data.isEmpty { return [:] }
        guard let json else { throw AppIssue("The service sent an unreadable response.") }
        return json
    }

    static func askAI(_ payload: [String: Any]) async throws -> [String: Any] {
        guard payload["method"] as? String == "POST", payload["path"] as? String == "/v1/messages",
              let body = payload["body"] as? [String: Any] else { throw AppIssue("Unsupported AI request.") }
        guard let key = try Vault.read("aiKey"), !key.isEmpty else { throw AppIssue("Save an Anthropic API key first.") }
        var request = URLRequest(url: URL(string: "https://api.anthropic.com/v1/messages")!)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("2023-06-01", forHTTPHeaderField: "anthropic-version")
        request.setValue(key, forHTTPHeaderField: "x-api-key")
        request.httpBody = try JSONSerialization.data(withJSONObject: body)
        return try await fetch(request)
    }

    static func report(_ payload: [String: Any]) async throws -> Bool {
        guard let raw = Bundle.main.object(forInfoDictionaryKey: "ReportEndpoint") as? String,
              let url = URL(string: raw), url.scheme == "https", url.host != nil, url.user == nil, url.password == nil else {
            throw AppIssue("Reporting requires a publisher endpoint configured for this build.")
        }
        guard let kind = payload["kind"] as? String, (1...80).contains(kind.count),
              let text = payload["text"] as? String, (1...16000).contains(text.count),
              let reason = payload["reason"] as? String, (1...1200).contains(reason.count) else { throw AppIssue("Include a reason for this report.") }
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONSerialization.data(withJSONObject: ["kind":kind,"text":text,"reason":reason])
        let (_, response) = try await session.data(for: request)
        guard let http = response as? HTTPURLResponse, (200...299).contains(http.statusCode) else {
            throw AppIssue("The report could not be submitted. Please try again.")
        }
        return true
    }

    static func formRequest(_ endpoint: URL, _ fields: [String: String]) -> URLRequest {
        let allowed = CharacterSet(charactersIn: "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-._~")
        func encode(_ input: String) -> String { input.addingPercentEncoding(withAllowedCharacters: allowed) ?? "" }
        var request = URLRequest(url: endpoint)
        request.httpMethod = "POST"
        request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        request.httpBody = Data(fields.map { encode($0.key) + "=" + encode($0.value) }.joined(separator: "&").utf8)
        return request
    }
}

// Calls are serialized in arrival order. A rapid edit after enabling alerts must win.
@MainActor
final class StudyReminders {
    private var tail: Task<Bool, Error>?
    private let center = UNUserNotificationCenter.current()

    func replace(with items: [[String: Any]], prompt: Bool = false) async throws -> Bool {
        let previous = tail
        let task = Task { () throws -> Bool in
            _ = await previous?.result
            return try await schedule(items, prompt: prompt)
        }
        tail = task
        return try await task.value
    }

    private func schedule(_ items: [[String: Any]], prompt: Bool) async throws -> Bool {
        let now = Date()
        var planned: [(String, String, Date)] = []
        var ids = Set<String>()
        for item in items {
            guard let id = item["id"] as? String, let title = item["title"] as? String,
                  let at = item["at"] as? NSNumber else { continue }
            let date = Date(timeIntervalSince1970: at.doubleValue / 1000)
            guard !id.isEmpty, !title.isEmpty, date > now, ids.insert(id).inserted else { continue }
            planned.append(("study." + id, title, date))
        }
        let next = planned.sorted { $0.2 < $1.2 }.prefix(60)
        if prompt || !next.isEmpty, !(try await center.requestAuthorization(options: [.alert, .sound])) {
            throw AppIssue("Allow PhoneTutor notifications in iOS Settings to receive reminders.")
        }
        let old = await center.pendingNotificationRequests().map(\.identifier).filter { $0.hasPrefix("study.") }
        let retained = Set(next.map { $0.0 })
        center.removePendingNotificationRequests(withIdentifiers: old.filter { !retained.contains($0) })
        for (id, title, date) in next {
            let content = UNMutableNotificationContent()
            content.title = "Time to study"
            content.body = title
            content.sound = .default
            let trigger = UNTimeIntervalNotificationTrigger(timeInterval: max(1, date.timeIntervalSinceNow), repeats: false)
            try await center.add(UNNotificationRequest(identifier: id, content: content, trigger: trigger))
        }
        return true
    }
}
