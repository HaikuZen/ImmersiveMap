// Copyright (c) 2025-2026 Artem Bobkin.
// SPDX-License-Identifier: MIT

// The relief's terrain tiles through the page: fetched with its `fetch` and
// decoded with `createImageBitmap`, with no colour conversion, as the
// samples are heights and not colours. The page reads WebP, the default
// source's format, where the engine decodes PNG alone. One import asks, two
// exports answer, as for the archives' ranges (BrowserFetch.swift).

#if arch(wasm32)
import ImmersiveMap
import PortableFoundation

/// Starts loading the terrain tile at the URL. The page answers with
/// `immersivemap_terrain_buffer` and `immersivemap_terrain_finish`, never
/// within this call.
@_extern(wasm, module: "immersivemap_terrain", name: "fetch")
private func hostTerrainFetch(_ id: UInt32, _ url: UnsafePointer<UInt8>?, _ urlLength: Int32)

/// One thread: plain state.
enum BrowserTerrain {
    /// What the page answered for a request.
    enum Answer: Int32 {
        /// The fetch or the decode failed: tried again later.
        case failed = 0
        /// The pixels are in the buffer.
        case pixels = 1
        /// The source has no tile there (an HTTP 404).
        case missing = 2
    }

    struct Failed: Error, CustomStringConvertible {
        let url: String
        var description: String { "The page could not load the terrain tile at \(url)." }
    }

    private struct Pending {
        let url: String
        let continuation: CheckedContinuation<GroundReliefURLTerrainSource.Fetched, any Error>
        var width = 0
        var height = 0
        var pixels: UnsafeMutableRawBufferPointer?
    }

    nonisolated(unsafe) private static var pending: [UInt32: Pending] = [:]
    nonisolated(unsafe) private static var nextID: UInt32 = 1

    /// Sets the terrain's fetch, where the page loads terrain.
    static func start(loads: Bool) {
        if loads {
            let fetch: @Sendable (URL) async throws -> GroundReliefURLTerrainSource.Fetched = { url in
                try await BrowserTerrain.fetch(url)
            }
            GroundReliefURLTerrainSource.hostFetch = fetch
        } else {
            GroundReliefURLTerrainSource.hostFetch = nil
        }
    }

    static func fetch(_ url: URL) async throws -> GroundReliefURLTerrainSource.Fetched {
        let text = url.absoluteString
        return try await withCheckedThrowingContinuation { continuation in
            let id = nextID
            nextID &+= 1
            pending[id] = Pending(url: text, continuation: continuation)
            var text = text
            text.withUTF8 { url in hostTerrainFetch(id, url.baseAddress, Int32(url.count)) }
        }
    }

    /// Room for a decoded tile of the size, RGBA, nil for a request that is
    /// not pending or a size of no pixels.
    static func buffer(id: UInt32, width: Int, height: Int) -> UnsafeMutableRawPointer? {
        guard var request = pending[id], width > 0, height > 0 else { return nil }
        request.pixels?.deallocate()
        let buffer = UnsafeMutableRawBufferPointer.allocate(byteCount: width * height * 4, alignment: 4)
        request.pixels = buffer
        request.width = width
        request.height = height
        pending[id] = request
        return buffer.baseAddress
    }

    static func finish(id: UInt32, answer: Int32) {
        guard let request = pending.removeValue(forKey: id) else { return }
        defer { request.pixels?.deallocate() }
        switch Answer(rawValue: answer) {
        case .pixels:
            guard let pixels = request.pixels else {
                request.continuation.resume(throwing: Failed(url: request.url))
                return
            }
            request.continuation.resume(returning: .pixels(width: request.width, height: request.height,
                                                           rgba: Array(pixels)))
        case .missing:
            request.continuation.resume(returning: .missing)
        case .failed, nil:
            request.continuation.resume(throwing: Failed(url: request.url))
        }
    }
}
#endif
