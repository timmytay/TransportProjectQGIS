// Конфигурация слоев
const layers = {
    buildings: { layer: null, data: null, visible: false, url: '/load-buildings-pop', isBarrier: false, name: "Население зданий", color: "#ff6b6b" },
    water: { layer: null, data: null, visible: false, url: '/load-gpx', isBarrier: true, color: "#4fc3f7", name: "Береговые контуры" },
    parks: { layer: null, data: null, visible: false, url: '/load-parks', isBarrier: true, color: "#81c784", name: "Парки" },
    graveyard: { layer: null, data: null, visible: false, url: '/load-graveyard', isBarrier: false, color: "#8d6e63", name: "Кладбища" },
    roads: { layer: null, data: null, visible: false, url: '/load-roads', isBarrier: true, color: "#ff9800", weight: 4, name: "Магистрали" },
    landscape: { layer: null, data: null, visible: false, url: '/load-landscape', isBarrier: false, color: "#488ac7", weight: 2, name: "Ландшафты" },
    agglom: { layer: null, data: null, visible: false, url: '/load-agglom', isBarrier: false, isBoundary: true, color: "#d8cd88", weight: 3, fillOpacity: 0.3, name: "Агломерации" },
    graph: { layer: null, data: null, visible: false, url: '/load-graph', isBarrier: false, color: "#9b59b6", weight: 2, name: "Граф (дороги)" },
    water_bodies: { layer: null, data: null, visible: false, url: '/load-water-bodies', isBarrier: false, color: "#2980b9", weight: 2, name: "Водные объекты" },
    relief: { layer: null, data: null, visible: false, url: '/load-relief', isBarrier: true, color: "#a0522d", weight: 1, fillOpacity: 0.45, name: "Рельеф (крутые склоны)" },
    settlements: { layer: null, data: null, visible: false, url: '/load-settlements', isBarrier: false, color: "#f1c40f", name: "Населенные пункты" },
    buildings_gen: { layer: null, data: null, visible: false, url: '/load-buildings-gen', isBarrier: false, name: "Контуры зданий", color: "#e74c3c", weight: 1 },
    buildings_centroids: { layer: null, data: null, visible: false, url: '/load-buildings-centroids', isBarrier: false, name: "Центроиды зданий", color: "#c0392b" }
};

// ===== КАТЕГОРИИ 2ГИС И ПРИОРИТЕТЫ =====
// 1 — транспорт и спецобъекты, 2 — крупные центры притяжения, 3 — социальные,
// 4 — торговля и услуги, 5 — жильё и фон, 0 — категория не определена
const PRIORITY_COLORS = { 0: '#c8c8c8', 1: '#8e44ad', 2: '#c0392b', 3: '#2471a3', 4: '#e67e22', 5: '#7f8c8d' };
const PRIORITY_NAMES = {
    0: 'Нет данных', 1: 'Транспортные узлы и спецобъекты', 2: 'Крупные центры притяжения',
    3: 'Социальные и общественные объекты', 4: 'Торговля и услуги', 5: 'Жильё и фоновая застройка'
};
window.categoryInfo = {};   // код SQ -> {name, priority, group, rank}

async function loadCategories() {
    try {
        const resp = await fetch('http://127.0.0.1:8000/load-categories');
        const list = await resp.json();
        if (Array.isArray(list)) list.forEach(c => { window.categoryInfo[c.code] = c; });
        console.log(`✅ Категорий с приоритетами: ${Object.keys(window.categoryInfo).length}`);
    } catch (e) {
        console.warn('Справочник категорий не загружен', e);
    }
}

function categoryLabel(code) {
    if (!code) return 'не определена';
    const c = window.categoryInfo[code];
    return c ? `${c.name} (${code})` : code;
}

function centroidPopup(p) {
    const pr = displayPriority(p);
    return `<b>Центроид здания</b><br>
        ${predictionPopup(p) || '<b>Категория:</b> ' + categoryLabel(p.cat) + '<br>'}
        <b>Приоритет:</b> <span style="color:${PRIORITY_COLORS[pr]}">●</span> ${pr || '—'} — ${PRIORITY_NAMES[pr]}<br>
        <b>Организаций 2ГИС:</b> ${p.n_orgs || 0}<br>
        ${p.mix ? '<b>Площадь по категориям:</b> ' + p.mix.split(';').map(kv => { const [c, v] = kv.split(':');
            return `${c === 'NA' ? 'нет данных' : (window.categoryInfo[c]?.name || c)} ${Math.round(+v)} м²`; }).join('; ') + '<br>' : ''}
        <b>Площадь пятна:</b> ${p.area_m2 ?? '—'} м², этажей: ${p.FLOORS ?? '—'}<br>
        <b>Площадь этажей (вес):</b> ${p.weight_area ?? '—'} м²<br>
        <b>Жителей (оценка):</b> ${p.inhab ?? '—'}`;
}
window.loadCategories = loadCategories;
window.PRIORITY_COLORS = PRIORITY_COLORS;
window.PRIORITY_NAMES = PRIORITY_NAMES;

function getLayerStyle(key) {
    const { color = '#ccc', weight = 2, fillOpacity = 0.3 } = layers[key] || {};
    return { color, weight, fillOpacity, fillColor: color, opacity: 0.8 };
}

// Один запрос для карты и расчёта. Выключение слоя не отменяет расчёт.
async function loadLayer(key) {
    const cfg = layers[key];
    if (!cfg) return;
    if (cfg.pending) return cfg.pending;
    if (cfg.data && (!cfg.visible || cfg.layer)) return cfg.data;

    const controller = new AbortController();
    const job = layerProgress(key, cfg.name);
    cfg.controller = controller;
    cfg.pending = (async () => {
        if (!cfg.data) {
            const response = await fetch('http://127.0.0.1:8000' + cfg.url, { signal: controller.signal });
            const data = await readLayerResponse(response, job);
            if (!data.features?.length) throw new Error(data.error || 'Нет данных');
            if (controller.signal.aborted) return;
            if (key === 'buildings_centroids') attachPredictions(data);
            cfg.data = data;
        }
        if (cfg.visible && !cfg.layer) {
            job.stage('Отрисовка на карте…');
            await progressPaint();
            if (controller.signal.aborted) return;
            if (cfg.visible && !cfg.layer) displayLayer(key);
        }
        job.finish(cfg.data.features.length);
        return cfg.data;
    })().catch(error => {
        if (!controller.signal.aborted) {
            job.finish(0, 'Ошибка загрузки · ' + error.message);
            console.error(cfg.name, error);
        }
    }).finally(() => {
        if (controller.signal.aborted) job.remove();
        if (cfg.controller === controller) cfg.pending = cfg.controller = null;
    });
    return cfg.pending;

}

function pointStyle(key, feature) {
    const p = feature.properties || {};
    let radius = 3, fillColor = layers[key].color;
    if (key === 'buildings_centroids') {
        radius = Math.min(6, Math.max(1.5, Math.sqrt(p.weight_area || 0) / 10));
        const priority = displayPriority(p);
        if (priority > 0 && priority < 5) radius = Math.max(radius, 3.5);
        fillColor = PRIORITY_COLORS[priority];
    } else if (key.startsWith('buildings') && p['Насел'] > 0) {
        radius = Math.min(6, Math.max(2, Math.sqrt(p['Насел']) / 4));
    }
    return { radius, fillColor };
}

function layerPoint(key, feature, latlng) {
    const { radius, fillColor } = pointStyle(key, feature);
    return L.circleMarker(latlng, {
        radius, fillColor, color: '#fff', weight: 0.5, fillOpacity: 0.7, opacity: 0.7
    });
}

function layerPopup(key, p) {
    if (key === districtPointsKey) {
        const panel = document.createElement('div');
        panel.style.whiteSpace = 'pre-line';
        panel.textContent = 'Кластер ' + p.cluster_id + '\nНаселение: ' + (p.population ?? 'нет данных');
        return panel;
    }
    if (key === 'buildings_centroids') return centroidPopup(p);
    if (key === 'relief') return '<b>Крутой склон</b><br>уклон ≥ 12° (≈ 21 %)<br>площадь: ' +
        (p.area_ha ?? '—') + ' га<br><i>Барьер: районы не переходят через склон</i>';
    const el = document.createElement('div');
    el.style.whiteSpace = 'pre-line';
    el.textContent = [layers[key].name, ...Object.entries(p)
        .filter(([, v]) => typeof v === 'string' || typeof v === 'number')
        .map(([k, v]) => k + ': ' + v)].join('\n');
    return el;
}

// Координаты храним в пикселях Leaflet на одном масштабе.
// Тайлы используют общий индекс, исходный GeoJSON остаётся доступен расчётам.
const districtPointsKey = 'district_results';
const pointKeys = ['buildings', 'buildings_centroids', districtPointsKey];
const pointIndexes = new WeakMap();
const indexZoom = 13, cellSize = 128;

function pointIndex(key) {
    const data = layers[key].data;
    if (pointIndexes.has(data)) return pointIndexes.get(data);
    const n = data.features.length, bins = new Map();
    const x = new Float64Array(n), y = new Float64Array(n);
    const radii = new Float32Array(n), colors = new Uint32Array(n);
    const centroids = key === 'buildings_centroids';
    const district = key === districtPointsKey;
    data.features.forEach((f, i) => {
        const c = f.geometry?.coordinates;
        if (!c || !Number.isFinite(c[0]) || !Number.isFinite(c[1])) return;
        const pt = map.project([c[1], c[0]], indexZoom);
        x[i] = pt.x;
        y[i] = pt.y;
        radii[i] = district
            ? Math.min(7, Math.max(2.5, Math.sqrt(f.properties.population || 0) / 5))
            : pointStyle(key, f).radius;
        colors[i] = district
            ? (layers[key].paletteIndex.get(f.properties.cluster_id) ?? 0)
            : centroids ? displayPriority(f.properties) : 0;
        const id = Math.floor(pt.y / cellSize) * 65536 + Math.floor(pt.x / cellSize);
        if (!bins.has(id)) bins.set(id, []);
        bins.get(id).push(i);
    });

    function visit(z, left, top, size, callback) {
        const scale = map.getZoomScale(z, indexZoom);
        const unit = scale * cellSize;
        const x0 = Math.floor((left - 8) / unit), x1 = Math.floor((left + size + 8) / unit);
        const y0 = Math.floor((top - 8) / unit), y1 = Math.floor((top + size + 8) / unit);
        function scan(ids) {
            if (!ids) return;
            for (const i of ids) {
                const px = x[i] * scale - left, py = y[i] * scale - top;
                if (px >= -8 && px <= size + 8 && py >= -8 && py <= size + 8)
                    callback(i, px, py, radii[i], colors[i]);
            }
        }
        // На обзорном масштабе выгоднее обходить только занятые ячейки.
        if ((x1 - x0 + 1) * (y1 - y0 + 1) > bins.size) {
            for (const [id, ids] of bins) {
                const row = Math.floor(id / 65536), col = id % 65536;
                if (row >= y0 && row <= y1 && col >= x0 && col <= x1) scan(ids);
            }
        } else {
            for (let row = y0; row <= y1; row++)
                for (let col = x0; col <= x1; col++) scan(bins.get(row * 65536 + col));
        }
    }
    pointIndexes.set(data, visit);
    return visit;
}

function drawDistrictPointTiles(features, colorMap) {
    const palette = ['#95a5a6'];
    const paletteIndex = new Map();
    for (const [id, color] of colorMap) {
        paletteIndex.set(id, palette.length);
        palette.push(color);
    }
    const cfg = { data: { features }, visible: true, palette, paletteIndex };
    layers[districtPointsKey] = cfg;
    cfg.layer = pointTiles(districtPointsKey);
    return cfg.layer.addTo(map);
}

function discardDistrictPointTiles() {
    delete layers[districtPointsKey];
}

function pointTiles(key) {
    const visit = pointIndex(key), sprites = new Map();
    const ratio = Math.min(2, Math.ceil(window.devicePixelRatio || 1));
    const grid = L.gridLayer({
        pane: key === districtPointsKey ? (map.getPane('district-points') ? 'district-points' : 'overlayPane') : 'building-points', zIndex: pointKeys.indexOf(key) + 1,
        noWrap: true, keepBuffer: 1, tileSize: 256, updateWhenZooming: false
    });
    function sprite(radius, priority) {
        const r = Math.round(radius * 4) / 4;
        const id = priority * 100 + r * 4;
        if (sprites.has(id)) return sprites.get(id);
        const icon = document.createElement('canvas');
        icon.width = icon.height = 16 * ratio;
        const ctx = icon.getContext('2d');
        ctx.scale(ratio, ratio);
        ctx.globalAlpha = 0.7;
        ctx.fillStyle = key === 'buildings' ? layers[key].color : PRIORITY_COLORS[priority];
        if (key === districtPointsKey) ctx.fillStyle = layers[key].palette[priority];
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 0.5;
        ctx.beginPath();
        ctx.arc(8, 8, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        sprites.set(id, icon);
        return icon;
    }
    grid.createTile = function(coords) {
        const tile = document.createElement('canvas');
        tile.width = tile.height = 256 * ratio;
        tile.style.pointerEvents = 'none';
        const ctx = tile.getContext('2d');
        visit(coords.z, coords.x * 256, coords.y * 256, 256, (i, x, y, r, color) => {
            ctx.drawImage(sprite(r, color), Math.round((x - 8) * ratio), Math.round((y - 8) * ratio));
        });
        return tile;
    };
    return grid;
}

// Клик обрабатывается один раз для обоих слоёв.
let drawingPointsBlocked = false;
map.on('draw:drawstart draw:editstart draw:deletestart', () => { drawingPointsBlocked = true; });
map.on('draw:drawstop draw:editstop draw:deletestop', () => { drawingPointsBlocked = false; });
map.on('click', e => {
    if (drawingPointsBlocked || e.originalEvent?.municipalityPopup || e.originalEvent?.target?.closest('.leaflet-control, .leaflet-popup')) return;
    const z = map.getZoom(), pt = map.project(e.latlng, z);
    let best = Infinity, hit;
    for (const key of pointKeys) {
        const cfg = layers[key];
        if (!cfg?.visible || !cfg.layer || !map.hasLayer(cfg.layer)) continue;
        pointIndex(key)(z, pt.x, pt.y, 0, (i, dx, dy, r) => {
            const d = dx * dx + dy * dy;
            if (d <= (r + 2) ** 2 && d <= best) {
                best = d;
                hit = { key, feature: cfg.data.features[i] };
            }
        });
    }
    if (hit) L.popup().setLatLng(e.latlng)
        .setContent(layerPopup(hit.key, hit.feature.properties || {})).openOn(map);
});

let highlightedMapPolygon = null;

function toggleMapPolygonHighlight(layer) {
    const type = layer?.feature?.geometry?.type;
    if (drawingPointsBlocked || (type !== 'Polygon' && type !== 'MultiPolygon') || !layer.setStyle) return;
    const previous = highlightedMapPolygon;
    if (previous) {
        previous.layer.setStyle(previous.fill);
        highlightedMapPolygon = null;
        if (previous.layer === layer) return;
    }
    const { color, fillColor, fillOpacity } = layer.options;
    highlightedMapPolygon = { layer, fill: { fillColor, fillOpacity } };
    const base = fillColor || color;
    const darker = /^#[0-9a-f]{6}$/i.test(base)
        ? '#' + base.slice(1).match(/../g).map(channel =>
            Math.round(parseInt(channel, 16) * 0.8).toString(16).padStart(2, '0')).join('')
        : base;
    layer.setStyle({ fillColor: darker, fillOpacity: Math.max(0.52, fillOpacity) });
}

function municipalityPopup(feature) {
    const content = layerPopup('agglom', feature.properties || {});
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn-primary';
    button.textContent = 'Районировать территорию';
    button.addEventListener('click', () => {
        const area = L.GeoJSON.geometryToLayer(feature, { interactive: false,
            color: '#b8452e', weight: 2, fillOpacity: 0.06
        });
        area.municipalitySelection = true;
        const scale = document.getElementById('scaleMode');
        if (scale?.checked) {
            scale.checked = false;
            scale.dispatchEvent(new Event('change'));
        }
        window.zoomRun = null;
        if (typeof stopAreaDrawing === 'function') stopAreaDrawing();
        if (typeof useArea === 'function') {
            useArea(area);
        } else {
            clearClustering();
            drawnItems.clearLayers();
            drawnItems.addLayer(area);
            selectedArea = area;
        }
        const status = document.getElementById('areaStatus');
        if (status) {
            status.textContent = 'Территория выбрана — ' + (feature.properties?.NAME || 'муниципалитет');
            status.className = 'status success';
        }
        map.closePopup();
        map.fitBounds(area.getBounds(), { padding: [12, 12] });
        document.getElementById('performClusteringBtn').click();
    });
    content.append(document.createElement('br'), button);
    return content;
}

function displayLayer(key) {
    const cfg = layers[key];
    if (!cfg?.data || !cfg.visible) return;
    if (pointKeys.includes(key)) {
        cfg.layer ??= pointTiles(key);
        cfg.layer.addTo(map);
        return;
    }
    const buildings = key === 'buildings_gen';
    const bounds = buildings ? map.getBounds().pad(0.15) : null;
    if (cfg.layer) map.removeLayer(cfg.layer);
    cfg.bounds = bounds;
    cfg.zoom = map.getZoom();
    const box = bounds && [bounds.getWest(), bounds.getSouth(), bounds.getEast(), bounds.getNorth()];
    cfg.layer = L.geoJSON(cfg.data, {
        filter: f => !box || (f.geometry && bboxHit(featureBBox(f), box)),
        style: f => ['Point', 'MultiPoint'].includes(f.geometry.type) ? {} : getLayerStyle(key),
        pointToLayer: (f, ll) => layerPoint(key, f, ll)
    });
    // Один обработчик вместо отдельного popup на каждое здание.
    cfg.layer.on('click', e => {
        toggleMapPolygonHighlight(e.layer ?? e.sourceTarget);
        const f = e.layer?.feature || e.sourceTarget?.feature;
        if (!f || drawingPointsBlocked) return;
        const municipal = key === 'agglom' && ['Polygon', 'MultiPolygon'].includes(f.geometry?.type);
        if (municipal && e.originalEvent) e.originalEvent.municipalityPopup = true;
        const content = municipal ? municipalityPopup(f) : layerPopup(key, f.properties || {});
        L.popup().setLatLng(e.latlng).setContent(content).openOn(map);
    });
    cfg.layer.addTo(map);
}

map.on('moveend', () => {
    const cfg = layers.buildings_gen;
    if (cfg.visible && cfg.layer && (cfg.zoom !== map.getZoom() || !cfg.bounds.contains(map.getBounds())))
        displayLayer('buildings_gen');
});

function toggleLayer(key, visible) {
    const cfg = layers[key];
    if (!cfg) return;
    cfg.visible = visible;
    if (!visible) {
        if (cfg.layer) map.removeLayer(cfg.layer);
        if (key === 'buildings_gen') cfg.layer = cfg.bounds = null;
    } else if (cfg.layer) {
        if (!map.hasLayer(cfg.layer)) cfg.layer.addTo(map);
    } else {
        return loadLayer(key);
    }
}

function unloadLayer(key) {
    const cfg = layers[key];
    if (!cfg) return;
    toggleLayer(key, false);
    cfg.controller?.abort();
    cfg.pending = cfg.controller = cfg.layer = cfg.data = null;
    if (key === 'relief') toggleHillshade(false);
}

let shadeRequest, shadeVisible = false;
async function toggleHillshade(visible) {
    shadeVisible = visible;
    if (!visible) {
        if (window.hillshadeLayer) map.removeLayer(window.hillshadeLayer);
        return;
    }
    const base = 'http://127.0.0.1:8000/relief/hillshade.';
    if (!window.hillshadeLayer) {
        shadeRequest ??= fetch(base + 'json').then(r => r.json()).then(meta => {
            if (meta.bounds) window.hillshadeLayer = L.imageOverlay(base + 'png', meta.bounds,
                { opacity: 0.75, interactive: false, zIndex: 250 });
        }).catch(e => console.warn('Отмывка недоступна', e)).finally(() => { shadeRequest = null; });
        await shadeRequest;
    }
    if (shadeVisible && window.hillshadeLayer) window.hillshadeLayer.addTo(map);
}
window.layers = layers;
