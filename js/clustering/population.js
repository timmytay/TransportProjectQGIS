function readPopulation(p) {
    const raw = p.Насел ?? p.population ?? p.inhab;
    if (!['number','string'].includes(typeof raw) || String(raw).trim() === '') return null;
    const n = Number(raw);
    return Number.isFinite(n) && n >= 0 ? Math.round(n) : null;
}

function populationBalance(points, labels, zones, features) {
    if (points.length !== labels.length) throw Error('Количество меток не совпадает с количеством точек');
    let total = 0, outside = 0, missing = 0;
    const sums = new Map();
    points.forEach((p,i) => {
        if (p.population == null) missing++;
        const n = p.population ?? 0;
        total += n;
        const id = labels[i];
        if (id === -1) outside += n;
        else sums.set(id, (sums.get(id) ?? 0) + n);
    });
    const polygons = new Map();
    for (const {properties:p} of features)
        polygons.set(p.cluster_id, (polygons.get(p.cluster_id) ?? 0) + p.Насел);
    if (zones.length !== sums.size || polygons.size !== sums.size ||
        zones.some(z => sums.get(z.clusterId) !== z.totalPopulation ||
            polygons.get(z.clusterId) !== z.totalPopulation))
        throw Error('Расхождение населения районов и точек полигонов');
    return {total, assigned:total-outside, outside, missing};
}
