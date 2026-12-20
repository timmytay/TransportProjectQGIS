// ===== ИСТОЧНИК ЗДАНИЙ ДЛЯ РАЙОНИРОВАНИЯ =====
function getClusteringSourceKey() {
    const sel = document.getElementById('clusteringSource');
    return sel ? sel.value : 'buildings';
}

// Точка здания: для полигона — центроид по площади, для точки — сама точка.
// weight — площадь здания (площадь × этажи), по ней взвешиваются центры районов.
function featureToBuildingPoint(feature, idx) {
    const g = feature.geometry;
    if (!g || !g.coordinates) return null;
    let lng, lat;
    if (g.type === 'Point') {
        [lng, lat] = g.coordinates;
    } else if (g.type === 'Polygon' || g.type === 'MultiPolygon') {
        try {
            [lng, lat] = turf.centroid(feature).geometry.coordinates;
        } catch (e) { return null; }
    } else {
        return null;
    }
    if (lng === undefined || lat === undefined) return null;

    const p = feature.properties || {};
    let weight = p.weight_area;
    if (weight === undefined && (g.type === 'Polygon' || g.type === 'MultiPolygon')) {
        try { weight = turf.area(feature) * Math.max(1, p.FLOORS || 1); } catch (e) { }
    }
    return {
        idx: idx,
        lng: lng,
        lat: lat,
        population: readPopulation(p),
        weight: weight > 0 ? weight : 1,
        hasArea: weight > 0,
        cat: p.cat || null,
        prio: p.prio || 0,
        mix: p.mix || null,
        orgc: p.orgc || null,
        name: p.name || null,
        inpt: p.inpt || null,
        elev: (p.elev ?? null),          // высота над уровнем моря (SRTM), м
        feature: feature
    };
}

function getPointsInArea(sourceLayer) {
    const view = window.zoomRun ? window.zoomRun.bounds : null;   // режим «масштабирование»: видимая часть карты
    if (!sourceLayer || !sourceLayer.data || (!selectedArea && !view)) return [];

    const points = [];
    const bounds = selectedArea ? selectedArea.getBounds() : view;
    const polygon = selectedArea instanceof L.Polygon && !(selectedArea instanceof L.Rectangle)
        ? selectedArea.toGeoJSON(false) : null;

    sourceLayer.data.features.forEach(feature => {
        const g = feature.geometry;
        // быстрый отсев по охвату (точечные слои), чтобы не считать 360 тыс. точек при каждом сдвиге карты
        if (view && g && g.type === 'Point') {
            const [x, y] = g.coordinates;
            if (y < view.getSouth() || y > view.getNorth() || x < view.getWest() || x > view.getEast()) return;
        }
        const bp = featureToBuildingPoint(feature, 0);
        if (!bp) return;

        const point = L.latLng(bp.lat, bp.lng);
        if (view && !view.contains(point)) return;

        let isInside = false;
        if (!selectedArea) {
            isInside = true;
        } else if (selectedArea instanceof L.Rectangle) {
            isInside = bounds.contains(point);
        } else if (selectedArea instanceof L.Circle) {
            const center = selectedArea.getLatLng();
            const distance = map.distance(point, center);
            isInside = distance <= selectedArea.getRadius();
        } else if (polygon) {
            isInside = bounds.contains(point) &&
                turf.booleanPointInPolygon([bp.lng, bp.lat], polygon);
        }

        if (isInside) {
            bp.idx = points.length;
            points.push(bp);
        }
    });

    console.log(`Найдено точек в области: ${points.length}`);
    return points;
}

// Группировка зданий по частям области между барьерами.
// barrier.assign[i] — номер части для i-го здания; без барьеров — одна общая группа.
function groupPointsByFaces(points, barrier) {
    const groups = new Map();
    points.forEach((p, i) => {
        const face = barrier && barrier.assign ? barrier.assign[i] : 0;
        p.face = face;
        if (!groups.has(face)) groups.set(face, []);
        groups.get(face).push(p);
    });
    console.log(`Частей области с зданиями: ${groups.size}`);
    return groups;
}

// Распределение K районов между частями области.
// Каждая непустая часть получает минимум 1 район (район не может пересекать барьер),
// остальные K − m распределяются пропорционально площади этажей частей (метод Д'Ондта):
// очередной район получает часть с наибольшим W_f / (a_f + 1).
function allocateClusters(groups, K) {
    const entries = [...groups.entries()].filter(([, pts]) => pts.length > 0);
    const alloc = new Map(entries.map(([id]) => [id, 1]));
    let rest = K - entries.length;
    const W = new Map(entries.map(([id, pts]) => [id, pts.reduce((s, p) => s + (p.weight || 1), 0)]));
    while (rest > 0) {
        let best = null, bestQ = -1;
        for (const [id, pts] of entries) {
            const a = alloc.get(id);
            if (a >= pts.length) continue;               // районов не больше, чем зданий
            const q = W.get(id) / (a + 1);
            if (q > bestQ) { bestQ = q; best = id; }
        }
        if (best === null) break;
        alloc.set(best, alloc.get(best) + 1);
        rest--;
    }
    return alloc;
}

// ===== РЕЛЬЕФ В РАЙОНИРОВАНИИ =====
// Включён слой «Рельеф (крутые склоны)» →
//   1) склоны вырезаются из области как барьер (сервер, /api/barrier-faces);
//   2) модель притяжения считает «приведённое» расстояние по дорогам L' = L + K_H·|Δh| (правило Нейсмита);
//   3) k-means и DBSCAN работают в 3D: координата z = K_H · высота здания, т.е. перепад 10 м
//      «отдаляет» здания так же, как 80 м по горизонтали — районы не перескакивают с террасы на террасу.
const RELIEF_K_H = 8;
function reliefOn() {
    return typeof activeBarrierKeys === 'function' && activeBarrierKeys().includes('relief');
}
// координаты для k-means / DBSCAN: с рельефом — метры и высота, без рельефа — как раньше (градусы)
function clusterCoords(gp, relief) {
    if (!relief) return gp.map(p => [p.lng, p.lat]);
    const lat0 = gp.reduce((s, p) => s + p.lat, 0) / gp.length;
    const kx = 111320 * Math.cos(lat0 * Math.PI / 180), ky = 110540;
    const zs = gp.map(p => p.elev).filter(z => z !== null && z !== undefined);
    const zMed = zs.length ? zs.sort((a, b) => a - b)[zs.length >> 1] : 0;
    return gp.map(p => [p.lng * kx, p.lat * ky, RELIEF_K_H * ((p.elev ?? zMed) - zMed)]);
}

// Перенумерация кластеров
function renumberClusters(labels, keepNoise = false) {
    const uniqueClusters = [...new Set(labels)];

    if (!keepNoise) {
        const noiseIndex = uniqueClusters.indexOf(-1);
        if (noiseIndex !== -1) uniqueClusters.splice(noiseIndex, 1);
    }

    const mapping = new Map();
    for (let i = 0; i < uniqueClusters.length; i++) {
        mapping.set(uniqueClusters[i], i);
    }

    if (keepNoise) mapping.set(-1, -1);

    return labels.map(label => mapping.get(label) ?? -1);
}
