// Copyright (c) 2025-2026 Artem Bobkin.
// SPDX-License-Identifier: MIT

import PortableFoundation

/// The layers of a page's data (`ImmersiveMap.addLayer`), as the page hands
/// them over: a JSON list in the order they draw, each layer an object of
/// the Apple views' `ImmersiveMapLayer` with its styles flattened, colours
/// as `[r, g, b, a]` from 0 to 1:
///
/// `{ "id", "source", "fill", "stroke", "strokeWidth", "lineColor",
/// "lineWidth", "pointColor", "pointRadius", "pointStrokeColor",
/// "pointStrokeWidth", "visible", "minZoom", "maxZoom",
/// "hidesBehindTerrain" }`
///
/// Only `source` is needed, the id is the source's by default, and the rest
/// are the layer's defaults where left out.
package enum PortableLayers {
    /// A document that is not of this shape.
    package struct Invalid: Error, CustomStringConvertible {
        package let description: String
    }

    package static func layers(json data: Data) throws -> [ImmersiveMapLayer] {
        guard case let .array(entries) = try JSONValue(parsing: data) else {
            throw Invalid(description: "The layers are not a JSON list.")
        }
        return try entries.enumerated().map { index, entry in try layer(entry, index: index) }
    }

    private static func layer(_ entry: JSONValue, index: Int) throws -> ImmersiveMapLayer {
        guard case .object = entry else {
            throw Invalid(description: "Layer \(index) is not a JSON object.")
        }
        guard case let .string(source)? = entry["source"] else {
            throw Invalid(description: "Layer \(index) names no source.")
        }
        var id: String?
        if let value = entry["id"], value.isNull == false {
            guard case let .string(text) = value else {
                throw Invalid(description: "Layer \(index)'s id is not text.")
            }
            id = text
        }
        let name = id ?? source
        let defaultPolygon = ImmersiveMapPolygonStyle()
        let defaultPolyline = ImmersiveMapPolylineStyle()
        let defaultPoint = ImmersiveMapPointStyle()
        let polygon = ImmersiveMapPolygonStyle(
            fillColor: try color(entry["fill"], name: name, field: "fill") ?? defaultPolygon.fillColor,
            strokeColor: try color(entry["stroke"], name: name, field: "stroke") ?? defaultPolygon.strokeColor,
            strokeWidthPoints: try number(entry["strokeWidth"], name: name, field: "strokeWidth") ?? defaultPolygon.strokeWidthPoints)
        let polyline = ImmersiveMapPolylineStyle(
            color: try color(entry["lineColor"], name: name, field: "lineColor") ?? defaultPolyline.color,
            widthPoints: try number(entry["lineWidth"], name: name, field: "lineWidth") ?? defaultPolyline.widthPoints)
        let point = ImmersiveMapPointStyle(
            color: try color(entry["pointColor"], name: name, field: "pointColor") ?? defaultPoint.color,
            radiusPoints: try number(entry["pointRadius"], name: name, field: "pointRadius") ?? defaultPoint.radiusPoints,
            strokeColor: try color(entry["pointStrokeColor"], name: name, field: "pointStrokeColor") ?? defaultPoint.strokeColor,
            strokeWidthPoints: try number(entry["pointStrokeWidth"], name: name, field: "pointStrokeWidth") ?? defaultPoint.strokeWidthPoints)
        let minimum = try number(entry["minZoom"], name: name, field: "minZoom").map(Double.init) ?? 0
        let maximum = try number(entry["maxZoom"], name: name, field: "maxZoom").map(Double.init) ?? 30
        guard minimum <= maximum else {
            throw Invalid(description: "Layer \(name)'s minZoom is above its maxZoom.")
        }
        return ImmersiveMapLayer(id: id,
                                 source: source,
                                 polygonStyle: polygon,
                                 polylineStyle: polyline,
                                 pointStyle: point,
                                 isVisible: try flag(entry["visible"], name: name, field: "visible") ?? true,
                                 zoomRange: minimum ... maximum,
                                 hidesBehindTerrain: try flag(entry["hidesBehindTerrain"], name: name,
                                                              field: "hidesBehindTerrain") ?? false)
    }

    private static func color(_ value: JSONValue?, name: String, field: String) throws -> SIMD4<Float>? {
        guard let value, value.isNull == false else { return nil }
        guard case let .array(parts) = value, parts.count == 3 || parts.count == 4 else {
            throw Invalid(description: "Layer \(name)'s \(field) is not [r, g, b] or [r, g, b, a].")
        }
        let numbers = parts.compactMap(\.doubleValue)
        guard numbers.count == parts.count, numbers.allSatisfy({ $0.isFinite }) else {
            throw Invalid(description: "Layer \(name)'s \(field) holds something other than numbers.")
        }
        let clamped = numbers.map { Float(min(max($0, 0), 1)) }
        return SIMD4<Float>(clamped[0], clamped[1], clamped[2], clamped.count == 4 ? clamped[3] : 1)
    }

    private static func number(_ value: JSONValue?, name: String, field: String) throws -> Float? {
        guard let value, value.isNull == false else { return nil }
        guard let number = value.doubleValue, number.isFinite else {
            throw Invalid(description: "Layer \(name)'s \(field) is not a number.")
        }
        return Float(number)
    }

    private static func flag(_ value: JSONValue?, name: String, field: String) throws -> Bool? {
        guard let value, value.isNull == false else { return nil }
        guard let flag = value.boolValue else {
            throw Invalid(description: "Layer \(name)'s \(field) is not true or false.")
        }
        return flag
    }
}
