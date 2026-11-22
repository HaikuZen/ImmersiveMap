// Copyright (c) 2025-2026 Artem Bobkin.
// SPDX-License-Identifier: MIT

// The types of ImmersiveMap.mjs, the map for a page.

/** A point on the Earth, in degrees. */
export interface Coordinate {
    latitude: number;
    longitude: number;
}

/** Where the camera is. The bearing and the pitch are in radians. */
export interface CameraPosition extends Coordinate {
    zoom: number;
    bearing: number;
    pitch: number;
}

/** The tile archive's requests so far. */
export interface Downloads {
    /** From the browser's storage or the network. */
    answered: number;
    /** Answered from the browser's storage (the tile cache). */
    cached: number;
    /** `fetch` threw (as it does when the archive's host refuses the page's origin) or an HTTP error came back. */
    failed: number;
    /** The first failure's text, null while there is none. */
    firstFailure: string | null;
    /** The relief's terrain tiles loaded, or answered as missing (a 404). */
    terrain: number;
    /** The relief's terrain tiles that failed to load or decode, tried again later. */
    terrainFailed: number;
}

/** How long one kind of the module's calls held the page's thread, in milliseconds. */
export interface CallTimings {
    calls: number;
    total: number;
    longest: number;
    /** The calls longer than a frame at 60 Hz (16.7 ms). */
    overBudget: number;
}

/**
 * The module's calls: the frames, the requests answered (which run the tasks
 * they wake, the tiles' parsing among them), each without the WebGPU
 * submissions inside them, and the submissions apart.
 */
export interface Timings {
    frames: CallTimings;
    answers: CallTimings;
    /** The handling of the tiles the workers prepared (their materialize). */
    tiles: CallTimings;
    submissions: CallTimings;
}

/** The tile workers and what became of the tiles they prepared. */
export interface TileWorkerCounts {
    workers: number;
    /** Prepared by a worker and drawn. */
    accepted: number;
    /** Prepared but not read or not materialized: parsed on the page's thread after all. */
    refused: number;
    /** Not prepared (a worker failed): parsed on the page's thread after all. */
    failed: number;
}

export interface ImmersiveMapOptions {
    /**
     * The folder Web/map/build.sh writes: the module, the shader bundle and
     * the resources. `build/` beside ImmersiveMap.mjs by default.
     */
    assets?: string | URL;
    /**
     * The PMTiles archive of the tiles, the engine's own when empty. Its host
     * must allow the page's origin (CORS), or serve it from the page's site.
     */
    archive?: string;
    /**
     * Keeps the archives' ranges in the browser's storage (OPFS), so a page
     * loaded again reads them from there. On by default where the browser
     * lets the page write it, at most 256 MB unless `maxBytes` says, the
     * oldest dropped past it. An archive replaced on its host (a new ETag,
     * or a new Last-Modified where the ETag is not exposed) is read anew.
     * False turns it off.
     */
    tileCache?: boolean | { maxBytes?: number };
    /**
     * How many Web Workers parse the tiles off the page's thread, each a copy
     * of the module (about its size in memory). One fewer than the cores, at
     * most four, by default. 0 parses on the page's thread, which stalls it
     * for a hundred milliseconds and more a tile.
     */
    tileWorkers?: number;
    /** MSAA 4x. True by default. */
    multisample?: boolean;
    /** Where the camera starts, looking straight down. */
    camera?: Coordinate & { zoom?: number };
    /**
     * Whether the pointer, the wheel and touch move the camera. True by
     * default. A fast release of a drag lets the globe glide on, by the
     * engine's pan inertia settings.
     */
    interactive?: boolean;
    /** How often a still map runs the module's due work, in milliseconds. 250 by default. */
    idleTickInterval?: number;
    /**
     * The badge crediting the map's data in the bottom trailing corner, as
     * the Apple views show it: the tile source's credit, the engine's, and
     * the biomes' and the terrain's at the zooms they are on screen, a click
     * opening the source's license page. True by default, with
     * OpenStreetMap's credit for the tiles. An object sets the page's own,
     * for an archive of other data. The licenses of the data (ODbL for
     * OpenStreetMap) require visible attribution near the map: false hides
     * the badge, only for a page that credits the data itself.
     */
    attribution?: boolean | AttributionOptions;
    /** A WebGPU error or the device lost. `console.error` by default. */
    onError?: (message: string) => void;
    /** A warning of the WebGPU host. `console.warn` by default. */
    onWarning?: (message: string) => void;
    /** After each failed request of the tile archive. The engine only logs them. */
    onDownloadFailure?: (downloads: Downloads) => void;
    /**
     * Raises the ground on the terrain, Mapterhorn's open terrain (WebP
     * tiles, whose host must allow the page's origin), its heights
     * multiplied by `exaggeration`. It rises from zoom 10 up. Off by default.
     */
    relief?: boolean | { exaggeration?: number };
    /**
     * A tap on a shape of the page's layers, where no pin is: the layer
     * drawn last first, and within a layer its points, then its lines, then
     * its zones. Given, the layers keep their shapes for taps.
     */
    onLayerTap?: (shape: LayerShape, point: { x: number; y: number }) => void;
    /** After a frame drawn with the camera moved: where it is now. */
    onCameraChange?: (camera: CameraPosition) => void;
    /** A tap on a pin, the topmost under the pointer, with the point in points from the canvas's top left corner. */
    onPinTap?: (pin: Pin, point: { x: number; y: number }) => void;
}

/** A page's own attribution, as the Apple views' `attributionOverride`. */
export interface AttributionOptions {
    /**
     * The tile source's credits, in place of OpenStreetMap's, in order. Each
     * shows from `minZoom` up to, not including, `maxZoom`, every zoom when
     * both are left out. The biomes' and the terrain's credits are added at
     * their zooms either way. An empty list leaves the badge empty.
     */
    credits?: { text: string; minZoom?: number; maxZoom?: number }[];
    /** Where a click on the badge leads, the source's license page. */
    link?: string | null;
    /** False leaves out "Powered by ImmersiveMap", a courtesy. True by default. */
    showsEngineCredit?: boolean;
}

export interface MarkerOptions extends Coordinate {
    /**
     * The page's element kept over the point. It inherits
     * `pointer-events: none`, so a drag over it moves the map; set
     * `pointer-events: auto` on it to make it clickable.
     */
    element: HTMLElement;
    /** The point of the element's box put on the coordinate, from 0 to 1 across it. The centre by default. */
    anchor?: [number, number];
}

export interface Marker {
    readonly element: HTMLElement;
    /** Moves the marker to the point. */
    setPosition(coordinate: Coordinate): void;
    /** Takes the marker and its element away. */
    remove(): void;
}

/** A colour, `[r, g, b]` or `[r, g, b, a]` from 0 to 1. */
export type Color = [number, number, number] | [number, number, number, number];

export interface LayerOptions {
    /** The layer's id, unique on the map. The source's name and a count by default. */
    id?: string;
    /** The name of the GeoJSON source it draws (`addGeoJSONSource`). */
    source: string;
    /** The zones' fill. A pale blue by default. */
    fill?: Color;
    /** The zones' outline. Blue by default. */
    stroke?: Color;
    /** The zones' outline width, in points. 2 by default. */
    strokeWidth?: number;
    /** The lines' colour. Blue by default. */
    lineColor?: Color;
    /** The lines' width, in points. 3 by default. */
    lineWidth?: number;
    /** The points' colour. Blue by default. */
    pointColor?: Color;
    /** The points' radius, in points. 4 by default. */
    pointRadius?: number;
    pointStrokeColor?: Color;
    pointStrokeWidth?: number;
    /** False hides the layer. True by default. */
    visible?: boolean;
    /** The zooms it draws at, 0 to 30 by default. */
    minZoom?: number;
    maxZoom?: number;
    /** Hidden where the relief's terrain stands in front of it. */
    hidesBehindTerrain?: boolean;
}

/** A shape of a layer under a point. */
export interface LayerShape {
    /** The layer that draws it, null if it was removed since. */
    layer: Layer | null;
    /** The shape's id in its source: a GeoJSON feature's numeric `id`, or its place in the source. */
    shape: number;
    /** The place on the map under the point. */
    latitude: number;
    longitude: number;
}

export interface Layer {
    readonly id: string;
    /** Changes what was given to `addLayer`. */
    update(changes: Partial<Omit<LayerOptions, 'id'>>): void;
    /** Shows or hides the layer. */
    setVisible(visible: boolean): void;
    /** Takes the layer away. */
    remove(): void;
}

/** A picture of the page's a pin shows. Pins given the same object share one picture. */
export type PinPicture = HTMLImageElement | HTMLCanvasElement | OffscreenCanvas | ImageBitmap | ImageData;

export interface PinOptions extends Coordinate {
    /**
     * A URL to load (the archive's origin rules apply: another origin must
     * allow the page's), or a picture of the page's. An image element must
     * have loaded.
     */
    image: string | URL | PinPicture;
    /** Shown while a URL loads. The map's own placeholder by default. */
    placeholder?: PinPicture | null;
    /** A counter's number on the pin, none when 0. Above 999 it reads "999+". */
    badge?: number;
    /** The outline's colour, `[r, g, b, a]` from 0 to 1. The map's own by default. */
    borderColor?: [number, number, number, number] | null;
    /** Sizes the pin. 1 by default. */
    scale?: number;
    /** Draws the pin over pins of less. 0 by default. */
    priority?: number;
    /** Draws the pin as selected. */
    selected?: boolean;
    /** Anything of the page's, carried on the pin as `data`. */
    data?: unknown;
}

export interface Pin {
    readonly id: number;
    readonly data: unknown;
    /** Moves the pin to the point. */
    setPosition(coordinate: Coordinate): void;
    /** Changes what was given to `addPin`. */
    update(changes: Partial<Omit<PinOptions, 'data'>>): void;
    /** Takes the pin away. */
    remove(): void;
}

export declare class ImmersiveMap {
    /**
     * Makes the map in the element, which it fills: a canvas and a layer of
     * markers over it. Rejects when the browser has no WebGPU or the module
     * does not load.
     */
    static create(container: HTMLElement, options?: ImmersiveMapOptions): Promise<ImmersiveMap>;

    private constructor();

    /** Where the camera is, null once destroyed. */
    readonly camera: CameraPosition | null;
    /** The tile archive's requests so far. */
    readonly downloads: Downloads;
    /** How long the module's calls have held the page's thread, null once destroyed. */
    readonly timings: Timings | null;
    /** The tile workers' counts, null once destroyed. */
    readonly tileWorkers: TileWorkerCounts | null;

    /** Puts the camera over the point at the zoom (the current one if left out), looking straight down. */
    lookAt(position: Coordinate & { zoom?: number }): void;
    /** Moves the map as a drag of the points does, with no glide after. */
    panBy(dx: number, dy: number): void;
    /** Zooms by the levels, positive in. */
    zoomBy(levels: number): void;
    /** Turns the camera about the map's centre and tilts it, in radians. */
    orbitBy(yaw: number, pitch?: number): void;

    /**
     * Keeps the element over the point. It is faded near the globe's horizon
     * and hidden beyond it.
     */
    addMarker(options: MarkerOptions): Marker;

    /**
     * Registers a GeoJSON document (RFC 7946) under the name, an object or
     * its text, for layers to draw. Registering again replaces the data.
     * A feature's simplestyle properties are laid over its layer's style.
     */
    addGeoJSONSource(name: string, data: object | string): void;
    /** Takes the source away. A layer that names it draws nothing. */
    removeSource(name: string): void;
    /** A layer drawing a source, over the layers added before it. */
    addLayer(options: LayerOptions): Layer;
    /**
     * The shape of the page's layers drawn at the point, in points from
     * the canvas's top left corner, on the last frame, or null. The first
     * call starts keeping the layers' shapes, so it finds them from the
     * next frame on.
     */
    layerAt(x: number, y: number): LayerShape | null;

    /**
     * A pin, drawn by the map itself in its own frame, as the Apple views
     * draw theirs: pushed apart from its neighbours, grouped, faded in and
     * out. Its look (size, shape, fill) is the map's.
     */
    addPin(options: PinOptions): Pin;
    /** The pin drawn at the point, in points from the canvas's top left corner, on the last frame, or null. */
    pinAt(x: number, y: number): Pin | null;

    /** Stops drawing, lets go of the input and the GPU device, and takes the canvas and the markers out of the element. */
    destroy(): void;
}
