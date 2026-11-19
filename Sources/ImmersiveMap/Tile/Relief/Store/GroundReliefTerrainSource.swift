// Copyright (c) 2025-2026 Artem Bobkin.
// SPDX-License-Identifier: MIT

import PortableFoundation
// Outside Apple's platforms `URLSession` and its errors are in Foundation's
// networking module, apart from FoundationEssentials.
#if canImport(FoundationNetworking)
import Foundation
import FoundationNetworking
#endif
import os

/// Where the terrain tiles' heights come from (`GroundReliefStore`): a
/// tile's heights in metres, or word that the source has no such tile.
/// The store knows nothing of URLs, image formats or encodings: a source
/// of another kind (a PMTiles archive, heights already decoded) is a new
/// conformance, and the store does not change.
///
/// A throw is a load that failed and is tried again after a pause that
/// grows with each failure. A tile the source has but cannot be read is
/// no failure of the moment: the source answers `.missing` for it, and
/// the store asks for its ancestor in its place.
protocol GroundReliefTerrainSource: Sendable {
    func heights(of tile: Tile) async throws -> GroundReliefTerrainResponse
}

/// What a terrain source answered for a tile.
enum GroundReliefTerrainResponse: Sendable {
    case heights(GroundReliefHeights)
    /// The source has no terrain tile there.
    case missing
}

/// Terrain tiles as images at a URL template
/// (`ImmersiveMapTerrainSource.tileURLTemplate`), decoded by their encoding
/// (`ImmersiveMapTerrainSource.encoding`, `GroundReliefDecoder`). An HTTP 404,
/// or a file that is not there for a terrain directory on disk, is a tile
/// the source does not have.
package struct GroundReliefURLTerrainSource: GroundReliefTerrainSource {
    /// What a terrain URL answered.
    package enum Fetched: Sendable {
        case image(Data)
        /// The image already decoded by the host, RGBA, red first, rows
        /// from the north edge (a browser's `createImageBitmap`, which
        /// reads WebP where the engine decodes only PNG).
        case pixels(width: Int, height: Int, rgba: [UInt8])
        /// The source has no terrain tile there.
        case missing
    }

    private static let logger = Logger(subsystem: "ImmersiveMap", category: "GroundRelief")

    let tileURLTemplate: String
    let encoding: ImmersiveMapSettings.TileSettings.GroundReliefEncoding
    /// The test seam: the bytes at a URL.
    private let fetch: @Sendable (URL) async throws -> Fetched

    init(tileURLTemplate: String,
         encoding: ImmersiveMapSettings.TileSettings.GroundReliefEncoding,
         fetch: @escaping @Sendable (URL) async throws -> Fetched = GroundReliefURLTerrainSource.fetchOverHTTP) {
        self.tileURLTemplate = tileURLTemplate
        self.encoding = encoding
        self.fetch = fetch
    }

    init(settings: ImmersiveMapSettings.TileSettings.GroundReliefSettings,
         fetch: @escaping @Sendable (URL) async throws -> Fetched = GroundReliefURLTerrainSource.fetchOverHTTP) {
        self.init(tileURLTemplate: settings.source.tileURLTemplate, encoding: settings.source.encoding, fetch: fetch)
    }

    func heights(of tile: Tile) async throws -> GroundReliefTerrainResponse {
        guard let url = url(for: tile) else {
            return .missing
        }
        do {
            switch try await fetch(url) {
            case .image(let data):
                return .heights(try GroundReliefDecoder.decode(data, encoding: encoding))
            case .pixels(let width, let height, let rgba):
                return .heights(try GroundReliefDecoder.decode(width: width, height: height, rgba: rgba, encoding: encoding))
            case .missing:
                return .missing
            }
        } catch let error as GroundReliefDecoder.Failure {
            Self.logger.warning("ImmersiveMap: terrain tile \(tile.z, privacy: .public)/\(tile.x, privacy: .public)/\(tile.y, privacy: .public) cannot be decoded (\(String(describing: error), privacy: .public)). Check that the terrain(_:) source serves images in its encoding.")
            return .missing
        }
    }

    /// The URL of a terrain tile.
    func url(for tile: Tile) -> URL? {
        URL(string: tileURLTemplate
            .replacing("{z}", with: String(tile.z))
            .replacing("{x}", with: String(tile.x))
            .replacing("{y}", with: String(tile.y)))
    }

    #if canImport(Darwin) || canImport(FoundationNetworking)
    /// The terrain at a URL: an HTTP 404, or a file that is not there for a
    /// terrain directory on disk, is a tile the source does not have.
    static func fetchOverHTTP(_ url: URL) async throws -> Fetched {
        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await URLSession.shared.data(from: url)
        } catch let error as URLError where error.code == .fileDoesNotExist {
            return .missing
        } catch let error as NSError where error.domain == NSCocoaErrorDomain && error.code == NSFileReadNoSuchFileError {
            return .missing
        }
        let status = (response as? HTTPURLResponse)?.statusCode ?? 200
        switch status {
        case 200 ..< 300:
            return .image(data)
        case 404:
            return .missing
        default:
            throw URLError(.badServerResponse)
        }
    }
    #else
    /// Where there is no `URLSession` (WebAssembly) the host fetches the
    /// terrain (`hostFetch`, set before the map is made: a page's `fetch`
    /// and `createImageBitmap`). Without one there is nothing to fetch with.
    struct NoNetwork: Error {}

    static func fetchOverHTTP(_ url: URL) async throws -> Fetched {
        guard let hostFetch else { throw NoNetwork() }
        return try await hostFetch(url)
    }
    #endif

    /// The host's fetch of a terrain tile, where there is no `URLSession`.
    /// Unused on platforms that have one.
    nonisolated(unsafe) package static var hostFetch: (@Sendable (URL) async throws -> Fetched)?
}
