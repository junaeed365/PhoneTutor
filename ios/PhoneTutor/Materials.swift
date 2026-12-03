import Foundation
import ImageIO
import PhotosUI
import QuickLook
import UniformTypeIdentifiers
import UIKit

private enum MaterialStore {
    static func root() throws -> URL {
        try FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
            .appendingPathComponent("StudyMaterials", isDirectory: true)
    }

    static func file(for uri: String) throws -> URL {
        guard let id = UUID(uuidString: uri) else { throw AppIssue("This resource is unavailable.") }
        let folder = try root().appendingPathComponent(id.uuidString, isDirectory: true)
        guard let file = try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil).first else {
            throw AppIssue("The imported file is no longer on this device.")
        }
        return file
    }

    static func remove(_ uri: String) throws {
        guard let id = UUID(uuidString: uri) else { throw AppIssue("Invalid resource identifier.") }
        let folder = try root().appendingPathComponent(id.uuidString, isDirectory: true)
        if FileManager.default.fileExists(atPath: folder.path) { try FileManager.default.removeItem(at: folder) }
    }

    static func clear() throws {
        let folder = try root()
        if FileManager.default.fileExists(atPath: folder.path) { try FileManager.default.removeItem(at: folder) }
    }

    static func importFile(_ source: URL, name suggestedName: String? = nil, syllabus: Bool) throws -> [String: Any] {
        let fm = FileManager.default
        let scoped = source.startAccessingSecurityScopedResource()
        defer { if scoped { source.stopAccessingSecurityScopedResource() } }
        let meta = try source.resourceValues(forKeys: [.isRegularFileKey, .contentTypeKey, .fileSizeKey])
        guard meta.isRegularFile == true else { throw AppIssue("Choose a file to import.") }
        let id = UUID().uuidString
        let folder = try root().appendingPathComponent(id, isDirectory: true)
        try fm.createDirectory(at: folder, withIntermediateDirectories: true)
        do {
            let type = meta.contentType ?? UTType(filenameExtension: source.pathExtension) ?? .data
            var name = (suggestedName as NSString?)?.lastPathComponent ?? source.lastPathComponent
            if name.isEmpty || name == "." || name == ".." { name = "Study material" }
            let needsConversion = syllabus && type.conforms(to: .image) && ![UTType.png, .jpeg].contains(type)
            var dest: URL
            var mime: String
            if needsConversion {
                name = (name as NSString).deletingPathExtension + ".jpg"
                dest = folder.appendingPathComponent(name)
                mime = "image/jpeg"
                guard let image = CGImageSourceCreateWithURL(source as CFURL, nil),
                      let thumb = CGImageSourceCreateThumbnailAtIndex(image, 0, [
                        kCGImageSourceCreateThumbnailFromImageAlways: true,
                        kCGImageSourceCreateThumbnailWithTransform: true,
                        kCGImageSourceThumbnailMaxPixelSize: 2000
                      ] as CFDictionary),
                      let output = CGImageDestinationCreateWithURL(dest as CFURL, UTType.jpeg.identifier as CFString, 1, nil)
                else { throw AppIssue("Could not read this photo.") }
                CGImageDestinationAddImage(output, thumb, [kCGImageDestinationLossyCompressionQuality: 0.85] as CFDictionary)
                guard CGImageDestinationFinalize(output) else { throw AppIssue("Could not import this photo.") }
            } else {
                if syllabus {
                    guard type == .pdf || type == .png || type == .jpeg || type.conforms(to: .plainText) else {
                        throw AppIssue("Choose a PDF, text file or photo for your syllabus.")
                    }
                    guard (meta.fileSize ?? .max) <= 4 * 1024 * 1024 else { throw AppIssue("Choose a syllabus file of 4 MB or less.") }
                }
                if (name as NSString).pathExtension.isEmpty, let ext = type.preferredFilenameExtension { name += "." + ext }
                dest = folder.appendingPathComponent(name)
                mime = type.preferredMIMEType ?? "application/octet-stream"
                try fm.copyItem(at: source, to: dest)
            }
            var result: [String: Any] = ["name": name, "mime": mime, "uri": id]
            if syllabus {
                let size = try dest.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? .max
                guard size <= 4 * 1024 * 1024 else { throw AppIssue("Choose a syllabus file of 4 MB or less.") }
                result["base64"] = try Data(contentsOf: dest).base64EncodedString()
            }
            return result
        } catch {
            try? fm.removeItem(at: folder)
            throw error
        }
    }
}

@MainActor
final class Materials: NSObject, UIDocumentPickerDelegate, PHPickerViewControllerDelegate, QLPreviewControllerDataSource,
                       UIAdaptivePresentationControllerDelegate {
    weak var presenter: UIViewController?
    private var current: CheckedContinuation<[String: Any], Error>?
    private var syllabus = false
    private var previewFile: URL?

    func pick(syllabus: Bool) async throws -> [String: Any] {
        guard let presenter, presenter.presentedViewController == nil, current == nil else {
            throw AppIssue("Close the current window before selecting another file.")
        }
        self.syllabus = syllabus
        return try await withCheckedThrowingContinuation { reply in
            current = reply
            if syllabus {
                let menu = UIAlertController(title: "Choose a syllabus", message: nil, preferredStyle: .actionSheet)
                menu.addAction(UIAlertAction(title: "Browse Files", style: .default) { [weak self] _ in self?.showDocuments() })
                menu.addAction(UIAlertAction(title: "Choose a photo", style: .default) { [weak self] _ in self?.showPhotos() })
                menu.addAction(UIAlertAction(title: "Cancel", style: .cancel) { [weak self] _ in self?.cancel() })
                menu.popoverPresentationController?.sourceView = presenter.view
                menu.popoverPresentationController?.sourceRect = CGRect(x: presenter.view.bounds.midX, y: presenter.view.bounds.midY, width: 1, height: 1)
                presenter.present(menu, animated: true)
                menu.presentationController?.delegate = self
            } else { showDocuments() }
        }
    }

    private func showDocuments() {
        let allowed: [UTType] = syllabus ? [.pdf, .image, .plainText] : [.data]
        let picker = UIDocumentPickerViewController(forOpeningContentTypes: allowed, asCopy: false)
        picker.delegate = self
        presenter?.present(picker, animated: true)
        picker.presentationController?.delegate = self
    }

    private func showPhotos() {
        var config = PHPickerConfiguration()
        config.filter = .images
        config.selectionLimit = 1
        let picker = PHPickerViewController(configuration: config)
        picker.delegate = self
        presenter?.present(picker, animated: true)
        picker.presentationController?.delegate = self
    }

    private func finish(_ result: Result<[String: Any], Error>) {
        current?.resume(with: result)
        current = nil
    }

    private func cancel() { finish(.failure(AppIssue("File selection was canceled."))) }
    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) { cancel() }
    func presentationControllerDidDismiss(_ presentationController: UIPresentationController) { cancel() }

    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        guard let file = urls.first else { cancel(); return }
        let syllabus = self.syllabus
        Task {
            let result = await Task.detached(priority: .userInitiated) {
                Result { try MaterialStore.importFile(file, syllabus: syllabus) }
            }.value
            finish(result)
        }
    }

    func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
        picker.dismiss(animated: true)
        guard let provider = results.first?.itemProvider,
              let type = provider.registeredTypeIdentifiers.first(where: { UTType($0)?.conforms(to: .image) == true }) else {
            cancel()
            return
        }
        let name = provider.suggestedName
        provider.loadFileRepresentation(forTypeIdentifier: type) { [weak self] url, error in
            let result = Result {
                if let error { throw error }
                guard let url else { throw AppIssue("Could not load this photo.") }
                return try MaterialStore.importFile(url, name: name, syllabus: true)
            }
            Task { @MainActor in self?.finish(result) }
        }
    }

    func open(_ uri: String) throws {
        guard let presenter, presenter.presentedViewController == nil else { throw AppIssue("Close the current preview first.") }
        let file = try MaterialStore.file(for: uri)
        guard QLPreviewController.canPreview(file as NSURL) else { throw AppIssue("iOS cannot preview this file type.") }
        let viewer = QLPreviewController()
        previewFile = file
        viewer.dataSource = self
        presenter.present(viewer, animated: true)
    }

    func numberOfPreviewItems(in controller: QLPreviewController) -> Int { previewFile == nil ? 0 : 1 }
    func previewController(_ controller: QLPreviewController, previewItemAt index: Int) -> QLPreviewItem {
        previewFile! as NSURL
    }
    func remove(_ uri: String) throws { try MaterialStore.remove(uri) }
    func clear() throws { try MaterialStore.clear() }
}
