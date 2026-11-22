// Copyright (c) 2025-2026 Artem Bobkin.
// SPDX-License-Identifier: MIT

// Runs the map page's module headless: ImmersiveMapWebMap, as
// Web/map/build.sh builds it, loaded as the page loads it (Web/map/map.mjs)
// and drawing frames on Dawn into an offscreen canvas. No network: the tile
// archive is the overview archive the engine ships, its ranges answered
// from the file, so the tiles travel the whole path from `fetch` to the
// GPU. `node map.mjs [module.wasm]` here, after `npm ci`. Fails on any
// WebGPU validation error, a trap in the module, no request reaching the
// archive, a camera not read back where it was put, a first frame not
// drawn, a marker at the camera's centre not placed at the canvas's
// centre, the tile cache (in memory here) not answering a second load or
// keeping ranges of an archive replaced, a POI icon of the engine's with
// no path in poiIcons.mjs (or one there the engine has not), no
// OpenStreetMap credit in the attribution, a page's own attribution not
// in its place, or tile workers (worker_threads here, as Web Workers on a
// page) that prepared no tile, or a tile of theirs refused or failed. It
// then draws the same frames with no workers, and prints how long the
// page's thread was held with them and without. Looks at no pixel: the page is judged in a
// browser.

import { create, globals } from 'webgpu';
import { Worker } from 'node:worker_threads';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { repositoryRoot } from './wgsl.mjs';
import { shaderBundle } from './reflect.mjs';

Object.assign(globalThis, globals);
const { chooseFeatures } = await import(join(repositoryRoot, 'Web', 'ImmersiveMapWebGPU.js'));
const { startMap } = await import(join(repositoryRoot, 'Web', 'map', 'map.mjs'));
const { ArchiveRangeCache, MemoryStore } = await import(join(repositoryRoot, 'Web', 'map', 'rangeCache.mjs'));
const { poiIconPaths } = await import(join(repositoryRoot, 'Web', 'map', 'poiIcons.mjs'));

const engine = join(repositoryRoot, 'Sources', 'ImmersiveMap');
const path = process.argv[2] ?? join(repositoryRoot, 'Web', 'map', 'build', 'ImmersiveMapWebMap.wasm');
const archivePath = join(engine, 'Tile', 'Overview', 'Resources', 'overview.pmtiles');
const archiveURL = 'https://archive.invalid/overview.pmtiles';

// The resources build.sh copies, read where they are.
const resources = new Map();
for (const name of readdirSync(join(engine, 'Text', 'Resources'))) {
    resources.set(name, readFileSync(join(engine, 'Text', 'Resources', name)));
}
resources.set('overview.pmtiles', readFileSync(archivePath));
resources.set('tree_broadleaf.immtree', readFileSync(join(engine, 'Tile', 'Trees', 'Resources', 'tree_broadleaf.immtree')));
for (const name of ['pin_sdf.png', 'pin_sdf.json']) {
    resources.set(name, readFileSync(join(engine, 'Pins', 'Resources', name)));
}

// The archive's ranges from the file. Any other URL has no network.
const archive = readFileSync(archivePath);
const requests = { archive: 0, other: 0 };
// The archive's version on its host, changed to replace it.
let archiveETag = '"overview"';
async function localFetch(url, { headers }) {
    if (url !== archiveURL) {
        requests.other += 1;
        throw new Error(`no network in the headless run: ${url}`);
    }
    requests.archive += 1;
    const [, start, end] = /bytes=(\d+)-(\d+)/.exec(headers.get('Range'));
    const body = archive.subarray(Number(start), Math.min(Number(end) + 1, archive.length));
    return new Response(body, {
        status: 206,
        headers: { 'Content-Range': `bytes ${start}-${Number(start) + body.length - 1}/${archive.length}`, ETag: archiveETag },
    });
}

const gpu = create([]);
const adapter = await gpu.requestAdapter();
if (!adapter) {
    console.error('No WebGPU adapter: install a Vulkan driver, or lavapipe for a software one.');
    process.exit(2);
}
const device = await adapter.requestDevice({ requiredFeatures: chooseFeatures(adapter) });
const errors = [];
device.addEventListener('uncapturederror', (event) => errors.push(event.error.message));

const size = [160, 120];
const canvas = device.createTexture({ size, format: 'bgra8unorm', usage: GPUTextureUsage.RENDER_ATTACHMENT, label: 'canvas' });
const notes = [];
const output = [];
let map = null;
const frames = { drawn: 0 };
const cache = new ArchiveRangeCache(new MemoryStore(), { warn: (message) => notes.push(message) });
const loads = [];
// Two tile workers, tileWorker.mjs behind the adapter startMap takes.
const tileWorkers = Array.from({ length: 2 }, () => {
    const worker = new Worker(join(repositoryRoot, 'Web', 'map', 'tileWorker.mjs'));
    return {
        send: (message, transfer) => worker.postMessage(message, transfer),
        listen: (handler) => worker.on('message', handler),
    };
});
/// The camera's moves of a 90 frame run, the same with workers and without.
const move = (map, frame) => {
    if (frame === 30) {
        // A fast release: the globe glides on through the next frames.
        map.pan(40, 10);
        map.endPan(1500, 300);
    }
    if (frame === 50) map.zoom(1);
    if (frame === 60) map.orbit(0.3, 0.4);
};
let withoutWorkers = null;
const terrainRequests = [];
try {
    const options = {
        device,
        module: await WebAssembly.compile(readFileSync(path)),
        shaders: shaderBundle(),
        resources,
        canvasTexture: () => canvas,
        archiveURL,
        fetch: localFetch,
        warn: (message) => notes.push(message),
        reportError: (message) => errors.push(`map: ${message}`),
        print: (stream, line) => output.push(`${stream === 2 ? 'stderr' : 'stdout'}: ${line}`),
        rangeCache: cache,
        tileWorkers,
        // The relief on, its terrain the run's own: Node decodes no image,
        // so every tile is 256 pixels a side at 500 metres (Terrarium:
        // 129 * 256 + 244 - 32768), counted.
        relief: { exaggeration: 1 },
        loadTerrain: async (url) => {
            terrainRequests.push(url);
            const rgba = new Uint8Array(256 * 256 * 4);
            for (let index = 0; index < rgba.length; index += 4) {
                rgba[index] = 129;
                rgba[index + 1] = 244;
                rgba[index + 3] = 255;
            }
            return { width: 256, height: 256, rgba };
        },
        // Node has no 2D canvas to draw Maki's paths with: the atlas is
        // each icon's square filled, in the layout the module gives, so the
        // upload runs on Dawn. The layout is held to the paths.
        drawPoiIcons: (layout) => {
            const names = layout.icons.map(({ name }) => name).filter((name) => name !== 'marker');
            for (const name of names) {
                if (!poiIconPaths[name]) errors.push(`map: the POI icon ${name} has no path in poiIcons.mjs`);
            }
            for (const name of Object.keys(poiIconPaths)) {
                if (!names.includes(name)) errors.push(`map: poiIcons.mjs draws ${name}, which the engine has no cell for`);
            }
            const pixels = new Uint8Array(layout.side * layout.side * 4);
            const square = layout.cellSize - layout.padding * 2;
            for (const { x, y } of layout.icons) {
                for (let row = y + layout.padding; row < y + layout.padding + square; row += 1) {
                    pixels.fill(255, (row * layout.side + x + layout.padding) * 4, (row * layout.side + x + layout.padding + square) * 4);
                }
            }
            return pixels;
        },
    };
    map = await startMap(options);
    map.look(45.46, 9.19, 5);
    const camera = map.camera();
    if (!camera || Math.abs(camera.latitude - 45.46) > 1e-6 || Math.abs(camera.longitude - 9.19) > 1e-6 || Math.abs(camera.zoom - 5) > 1e-6) {
        errors.push(`map: the camera reads back as ${JSON.stringify(camera)}, not where it was put`);
    }
    // The badge's credits where the camera looks: the engine's first, the
    // tiles' (OpenStreetMap, as no override is set) among them.
    const { credits, link } = map.attribution();
    if (credits[0] !== 'Powered by ImmersiveMap' || !credits.includes('© OpenStreetMap') || !link) {
        errors.push(`map: the attribution reads ${JSON.stringify({ credits, link })}`);
    }
    // A marker where the camera looks, and one on the far side of the globe.
    map.setMarker(1, 45.46, 9.19);
    map.setMarker(2, -45.46, -170.81);
    // A pin where the camera looks, drawn by the engine: Node has no 2D
    // canvas, so it is the bubble with a picture of the run's own pixels,
    // with no counter. Its body stands above its point, the bubble's tail
    // on it.
    const picture = map.addPicture({ width: 64, height: 64, rgba: new Uint8Array(64 * 64 * 4).fill(200) });
    map.setPin(7, { latitude: 45.46, longitude: 9.19, picture, badge: 3 });
    let pinChecked = false;
    // A layer of the run's own data where the camera looks: a zone, a line
    // and a point, drawn by the engine's layers.
    map.registerGeoJSON('area', JSON.stringify({
        type: 'FeatureCollection',
        features: [
            { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [[[8.9, 45.3], [9.5, 45.3], [9.5, 45.6], [8.9, 45.6], [8.9, 45.3]]] } },
            { type: 'Feature', properties: { stroke: '#ff0000' }, geometry: { type: 'LineString', coordinates: [[8.8, 45.2], [9.6, 45.7]] } },
            { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [9.19, 45.46] } },
        ],
    }), 'run-1');
    map.setLayers([{ id: 'area', source: 'area', fill: [0.9, 0.3, 0.2, 0.4], lineWidth: 4 }]);
    map.setLayerTaps(true);
    let layerChecked = false;
    // Frames with the event loop turning between them, so the requests'
    // answers and the GPU's completions arrive as on a page. Every one is
    // offered, as a page that keeps asking would: a frame not needed draws
    // nothing.
    for (let frame = 0; frame < 90; frame += 1) {
        const { drew } = map.frame(size[0], size[1], 1);
        if (drew) frames.drawn += 1;
        if (frame === 0) {
            if (!drew) errors.push('map: the first frame was not drawn');
            const places = map.markers();
            const centre = places.find((place) => place.id === 1);
            if (!centre || Math.abs(centre.x - size[0] / 2) > 1 || Math.abs(centre.y - size[1] / 2) > 1) {
                errors.push(`map: the marker at the camera's centre is at ${JSON.stringify(centre)}, not the canvas's centre`);
            }
            if (places.some((place) => place.id === 2)) errors.push('map: a marker beyond the horizon was placed');
        }
        if (frame === 2) {
            const hit = map.pinAt(size[0] / 2, size[1] / 2 - 12, 1);
            if (hit !== 7) errors.push(`map: a tap on the pin above the canvas's centre found ${hit}, not pin 7`);
            if (map.pinAt(4, 4, 1) !== null) errors.push('map: a tap in the corner found a pin');
            pinChecked = true;
        }
        if (frame === 3) {
            // Below the canvas's centre, inside the zone and clear of the
            // pin's body, which stands above its point.
            const hit = map.layerAt(size[0] / 2 + 3, size[1] / 2 + 4, 1);
            if (hit?.layer !== 'area') errors.push(`map: a tap on the layer found ${JSON.stringify(hit)}`);
            if (map.layerAt(4, 4, 1) !== null) errors.push('map: a tap in the corner found a layer\'s shape');
            layerChecked = true;
        }
        move(map, frame);
        if (frame === 70) map.removeMarker(1);
        if (frame === 70) map.removePin(7);
        // Past the relief's appear zoom (10), so the terrain is asked for.
        if (frame === 72) map.look(45.46, 9.19, 12);
        await device.queue.onSubmittedWorkDone();
        await new Promise((resolve) => setTimeout(resolve, 5));
    }
    if (map.markers().some((place) => place.id === 1)) errors.push('map: a removed marker is still placed');
    if (!pinChecked) errors.push('map: the pin was not checked');
    if (!layerChecked) errors.push('map: the layer was not checked');
    const layerPipelines = [...map.host.objects.values()]
        .filter((object) => object.kind === 'variant' && /layer/i.test(object.gpu.label ?? ''));
    if (layerPipelines.length === 0) errors.push('map: the page\'s layer drew with no pipeline of the layers');
    if (terrainRequests.length === 0 || map.downloads.terrain === 0) {
        errors.push(`map: no terrain tile reached the relief (${terrainRequests.length} asked, ${map.downloads.terrain} answered)`);
    }
    if (map.downloads.terrainFailed > 0) errors.push(`map: ${map.downloads.terrainFailed} terrain tiles failed`);
    for (let x = 0; x < size[0]; x += 8) {
        for (let y = 0; y < size[1]; y += 8) {
            if (map.pinAt(x, y, 1) !== null) {
                errors.push('map: a removed pin is still hit');
                x = size[0];
                break;
            }
        }
    }
    // The workers did the parsing: a tile they prepared and the map refused
    // or never got would have been parsed on the page's thread, silently.
    const workerCounts = map.tileWorkers();
    if (workerCounts.accepted === 0 || workerCounts.refused > 0 || workerCounts.failed > 0) {
        errors.push(`map: the tile workers' tiles were ${JSON.stringify(workerCounts)}`);
    }

    // A page loaded again: another map over the same cache, looking where
    // the first one started, its requests counted.
    const load = async (extra = {}) => {
        const before = { network: requests.archive, hits: cache.counts.hits };
        const again = await startMap({ ...options, tileWorkers: [], ...extra });
        again.look(45.46, 9.19, 5);
        for (let frame = 0; frame < 20; frame += 1) {
            again.frame(size[0], size[1], 1);
            await device.queue.onSubmittedWorkDone();
            await new Promise((resolve) => setTimeout(resolve, 5));
        }
        const counts = { network: requests.archive - before.network, cached: cache.counts.hits - before.hits };
        loads.push(counts);
        return { ...counts, map: again };
    };
    if (cache.counts.stored === 0) errors.push('map: the tile cache kept no range');
    const second = await load();
    if (second.cached === 0) errors.push('map: a second load read no range from the tile cache');
    // The header always goes to the network.
    if (second.network === 0) errors.push('map: a second load read the archive\'s header from the tile cache');
    // The archive replaced on its host: what the cache holds is dropped.
    archiveETag = '"overview-replaced"';
    // Another archive's data, credited by the page itself, with no engine
    // credit: the page's credit takes OpenStreetMap's place.
    const replaced = await load({ attribution: { credits: [{ text: '© Test data' }], link: 'https://example.invalid/license', showsEngineCredit: false } });
    const own = replaced.map.attribution();
    if (own.credits[0] !== '© Test data' || own.credits.includes('© OpenStreetMap')
        || own.credits.includes('Powered by ImmersiveMap') || own.link !== 'https://example.invalid/license') {
        errors.push(`map: the page's own attribution reads ${JSON.stringify(own)}`);
    }
    if (cache.counts.dropped !== 1) errors.push(`map: a replaced archive dropped ${cache.counts.dropped} times from the tile cache, not once`);

    // The same frames with no workers, every tile parsed on the page's
    // thread, for the timings beside the first map's.
    withoutWorkers = await startMap({ ...options, tileWorkers: [], rangeCache: null });
    withoutWorkers.look(45.46, 9.19, 5);
    for (let frame = 0; frame < 90; frame += 1) {
        withoutWorkers.frame(size[0], size[1], 1);
        move(withoutWorkers, frame);
        await device.queue.onSubmittedWorkDone();
        await new Promise((resolve) => setTimeout(resolve, 5));
    }
} catch (error) {
    errors.push(`map: ${error.stack ?? error.message}`);
}
if (map && requests.archive === 0) errors.push('map: no request reached the tile archive');

for (const line of output.slice(-20)) console.log(line);
for (const note of notes) console.log(`note: ${note}`);
for (const error of errors.slice(0, 20)) console.error(error);
if (errors.length > 20) console.error(`… and ${errors.length - 20} more errors`);
if (map) {
    console.log(Object.entries(map.host.counts).map(([key, value]) => `${value} ${key}`).join(', '));
    console.log(`${requests.archive} archive requests, ${requests.other} refused, ${frames.drawn} of 90 frames drawn`);
    // The page's thread held by the module: how much the tiles' parsing
    // and the frames cost it, to judge a worker pool by. Overview tiles
    // only, lighter than a city's at high zoom.
    const describe = (name, { calls, total, longest, overBudget }) =>
        `${name} ${calls} calls, longest ${longest.toFixed(1)} ms, total ${total.toFixed(0)} ms, ${overBudget} over 16.7 ms`;
    const thread = (timings) => `${describe('frames', timings.frames)}; ${describe('answers', timings.answers)}; `
        + `${describe('worker tiles', timings.tiles)}; ${describe('WebGPU submissions', timings.submissions)}`;
    console.log(`tile workers: ${JSON.stringify(map.tileWorkers())}`);
    console.log(`layer pipelines: ${[...map.host.objects.values()].filter((object) => object.kind === 'variant' && /layer/i.test(object.gpu.label ?? '')).map((object) => object.gpu.label).join(', ')}`);
    console.log(`terrain: ${terrainRequests.length} asked, ${map.downloads.terrain} answered, ${map.downloads.terrainFailed} failed`);
    console.log(`page thread with ${map.tileWorkers().workers} workers: ${thread(map.timings)}`);
    if (withoutWorkers) console.log(`page thread without workers: ${thread(withoutWorkers.timings)}`);
    console.log(`tile cache: ${cache.counts.stored} stored, ${cache.counts.hits} answered, ${cache.counts.dropped} dropped; `
        + `loads again: ${loads.map(({ network, cached }) => `${network} from the network and ${cached} from the cache`).join(', then ')}`);
}
canvas.destroy();
device.destroy();
process.exit(errors.length > 0 ? 1 : 0);
