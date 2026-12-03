import AuthenticationServices
import CryptoKit
import Foundation
import Security
import UIKit

@MainActor
final class Classroom: NSObject, ASWebAuthenticationPresentationContextProviding {
    weak var window: UIWindow?
    private var session: ASWebAuthenticationSession?
    private var refresh: Task<String, Error>?
    private var generation = 0
    private let tokenEndpoint = URL(string: "https://oauth2.googleapis.com/token")!
    private let scopes = ["classroom.courses.readonly", "classroom.coursework.me.readonly", "classroom.announcements.readonly"]
    private var clientID: String {
        Bundle.main.object(forInfoDictionaryKey: "GIDClientID") as? String ?? ""
    }

    private struct Account: Codable {
        var access: String
        var refresh: String
        var expiry: Date
    }

    private func account() throws -> Account? {
        guard let value = try Vault.read("classroom") else { return nil }
        return try JSONDecoder().decode(Account.self, from: Data(value.utf8))
    }

    func connected() throws -> Bool { try account() != nil }

    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        window ?? ASPresentationAnchor()
    }

    private func randomString() throws -> String {
        var buffer = [UInt8](repeating: 0, count: 32)
        guard SecRandomCopyBytes(kSecRandomDefault, buffer.count, &buffer) == errSecSuccess else {
            throw AppIssue("Could not start a secure sign-in. Try again.")
        }
        return Data(buffer).webBase64
    }

    func connect() async throws -> Bool {
        if try connected() { _ = try await accessToken(force: false); return true }
        guard session == nil else { throw AppIssue("Classroom sign-in is already open.") }
        guard clientID.hasSuffix(".apps.googleusercontent.com") else {
            throw AppIssue("Classroom sign-in needs the iOS Google client ID configured for this build.")
        }
        let scheme = clientID.split(separator: ".").reversed().joined(separator: ".")
        let registrations = Bundle.main.object(forInfoDictionaryKey: "CFBundleURLTypes") as? [[String: Any]]
        guard registrations?.contains(where: { ($0["CFBundleURLSchemes"] as? [String])?.contains(scheme) == true }) == true else {
            throw AppIssue("The Classroom callback scheme must match the Google client ID for this build.")
        }
        let redirect = scheme + ":/oauth2redirect"
        let state = try randomString()
        let verifier = try randomString()
        let challenge = Data(SHA256.hash(data: Data(verifier.utf8))).webBase64
        var url = URLComponents(string: "https://accounts.google.com/o/oauth2/v2/auth")!
        let fields = ["client_id": clientID, "redirect_uri": redirect, "response_type": "code",
                      "scope": scopes.map { "https://www.googleapis.com/auth/" + $0 }.joined(separator: " "),
                      "state": state, "code_challenge": challenge, "code_challenge_method": "S256",
                      "access_type": "offline", "prompt": "consent"]
        url.queryItems = fields.map { URLQueryItem(name: $0.key, value: $0.value) }
        let revision = generation
        let callback: URL = try await withCheckedThrowingContinuation { continuation in
            let auth = ASWebAuthenticationSession(url: url.url!, callbackURLScheme: scheme) { [weak self] url, _ in
                DispatchQueue.main.async {
                    self?.session = nil
                    if let url { continuation.resume(returning: url) }
                    else { continuation.resume(throwing: AppIssue("Classroom sign-in was closed.")) }
                }
            }
            auth.presentationContextProvider = self
            session = auth
            if !auth.start() {
                session = nil
                continuation.resume(throwing: AppIssue("Could not open Classroom sign-in."))
            }
        }
        let values = URLComponents(url: callback, resolvingAgainstBaseURL: false)?.queryItems ?? []
        func parameter(_ key: String) -> String? { values.first { $0.name == key }?.value }
        guard callback.scheme == scheme, callback.host == nil, callback.path == "/oauth2redirect",
              parameter("state") == state, let code = parameter("code") else {
            throw AppIssue("Google did not authorize this connection.")
        }
        _ = try await exchange(["client_id": clientID, "redirect_uri": redirect, "code": code,
                                "code_verifier": verifier, "grant_type": "authorization_code"],
                               previousRefresh: nil, revision: revision)
        return true
    }

    private func exchange(_ values: [String: String], previousRefresh: String?, revision: Int) async throws -> String {
        let reply = try await Services.fetch(Services.formRequest(tokenEndpoint, values))
        guard revision == generation else { throw AppIssue("Classroom was disconnected.") }
        guard let access = reply["access_token"] as? String,
              let token = reply["refresh_token"] as? String ?? previousRefresh else {
            throw AppIssue("Google did not issue a lasting connection. Reconnect Classroom.")
        }
        let expiry = Date().addingTimeInterval((reply["expires_in"] as? NSNumber)?.doubleValue ?? 3600)
        let grant = Account(access: access, refresh: token, expiry: expiry)
        try Vault.save(String(decoding: JSONEncoder().encode(grant), as: UTF8.self), for: "classroom")
        return access
    }

    private func accessToken(force: Bool) async throws -> String {
        guard let current = try account() else { throw AppIssue("Connect Google Classroom first.") }
        if !force && current.expiry.timeIntervalSinceNow > 60 { return current.access }
        if let refresh { return try await refresh.value }
        let revision = generation
        let job = Task { try await exchange(["client_id": clientID, "refresh_token": current.refresh,
                                             "grant_type": "refresh_token"], previousRefresh: current.refresh, revision: revision) }
        refresh = job
        defer { if revision == generation { refresh = nil } }
        return try await job.value
    }

    func courses(_ payload: [String: Any]) async throws -> [String: Any] {
        guard (payload["method"] as? String ?? "GET") == "GET",
              let path = payload["path"] as? String,
              let parts = URLComponents(string: path), parts.scheme == nil, parts.host == nil, parts.fragment == nil,
              parts.percentEncodedPath.range(of: #"^/v1/courses(/[A-Za-z0-9_-]+/(courseWork|announcements))?$"#,
                                             options: .regularExpression) != nil else {
            throw AppIssue("Unsupported Classroom request.")
        }
        var url = URLComponents(string: "https://classroom.googleapis.com")!
        url.path = parts.path
        url.queryItems = parts.queryItems
        var request = URLRequest(url: url.url!)
        request.setValue("Bearer " + (try await accessToken(force: false)), forHTTPHeaderField: "Authorization")
        do {
            return try await Services.fetch(request)
        } catch let error as ProviderIssue where error.status == 401 {
            request.setValue("Bearer " + (try await accessToken(force: true)), forHTTPHeaderField: "Authorization")
            return try await Services.fetch(request)
        }
    }

    func disconnect() async throws -> Bool {
        generation += 1
        session?.cancel()
        refresh?.cancel()
        refresh = nil
        let previous = try account()
        try Vault.save(nil, for: "classroom")
        if let previous {
            let revoke = Services.formRequest(URL(string: "https://oauth2.googleapis.com/revoke")!, ["token": previous.refresh])
            // The local disconnect works offline. Google also offers account-level revocation.
            Task { _ = try? await Services.fetch(revoke) }
        }
        return true
    }
}

private extension Data {
    var webBase64: String {
        base64EncodedString().replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }
}
