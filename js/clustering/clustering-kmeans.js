// K-means с учётом барьеров: кластеризация отдельно внутри каждой части области
async function kMeansWithBarriers(points, k, groups) {
    const allLabels = new Array(points.length).fill(-1);
    const alloc = allocateClusters(groups, k);
    let offset = 0;
    for (const [face, groupPoints] of groups.entries()) {
        if (!groupPoints.length) continue;
        const nClusters = alloc.get(face) || 1;
        if (nClusters <= 1) {
            for (const p of groupPoints) allLabels[p.idx] = offset;
            offset += 1;
            continue;
        }
        const coords = clusterCoords(groupPoints, reliefOn());
        const weights = groupPoints.map(p => p.weight || 1);
        const labels = kMeansClustering(coords, nClusters, weights);
        for (let i = 0; i < groupPoints.length; i++) allLabels[groupPoints[i].idx] = offset + labels[i];
        offset += nClusters;
    }
    return renumberClusters(allLabels);
}

// Базовый K-means алгоритм
function kMeansClustering(coords, k, weights = null) {
    if (coords.length < k) k = coords.length;
    if (k === 0) return new Array(coords.length).fill(0);

    let centroids = [];
    for (let i = 0; i < k; i++) {
        const s = Math.floor(i * coords.length / k);
        centroids.push(coords[s].slice());
    }

    let labels = new Array(coords.length).fill(0);
    let changed = true;
    let iter = 0;

    while (changed && iter < 100) {
        changed = false;

        // Присваивание точек к ближайшим центроидам
        for (let i = 0; i < coords.length; i++) {
            let best = 0;
            let bestDist = Infinity;
            for (let j = 0; j < centroids.length; j++) {
                let d = 0;
                for (let q = 0; q < coords[i].length; q++) { const t = coords[i][q] - centroids[j][q]; d += t * t; }
                if (d < bestDist) {
                    bestDist = d;
                    best = j;
                }
            }
            if (labels[i] !== best) {
                labels[i] = best;
                changed = true;
            }
        }

        // Пересчет центроидов
        const dim = coords[0].length;
        const newCent = Array(k).fill().map(() => new Array(dim).fill(0));
        const cnt = Array(k).fill(0);
        // центр кластера = центр масс зданий, масса = площадь здания
        for (let i = 0; i < coords.length; i++) {
            const w = weights ? weights[i] : 1;
            for (let q = 0; q < dim; q++) newCent[labels[i]][q] += coords[i][q] * w;
            cnt[labels[i]] += w;
        }
        for (let j = 0; j < k; j++) {
            if (cnt[j] > 0) { for (let q = 0; q < dim; q++) newCent[j][q] /= cnt[j]; }
            else newCent[j] = centroids[j];   // пустой кластер — центр на месте
        }
        centroids = newCent;
        iter++;
    }

    return labels;
}
