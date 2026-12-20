// DBSCAN кластеризация (как в QGIS)
function dbscanClustering(coords, epsilon, minSamples, scale = 111000) {
    const n = coords.length;
    const labels = new Array(n).fill(-1);
    let clusterId = 0;

    for (let i = 0; i < n; i++) {
        if (labels[i] !== -1) continue;

        // Находим соседей
        const neighbors = [];
        for (let j = 0; j < n; j++) {
            let d2 = 0;
            for (let q = 0; q < coords[i].length; q++) { const t = coords[i][q] - coords[j][q]; d2 += t * t; }
            const distMeters = Math.sqrt(d2) * scale;   // scale = 1, если координаты уже в метрах (рельеф)
            if (distMeters <= epsilon) {
                neighbors.push(j);
            }
        }

        if (neighbors.length < minSamples) {
            labels[i] = -1;
            continue;
        }

        // Начинаем новый кластер
        labels[i] = clusterId;
        const queue = [...neighbors];

        while (queue.length > 0) {
            const current = queue.shift();

            if (labels[current] === -1) {
                labels[current] = clusterId;
            }

            if (labels[current] !== undefined && labels[current] !== clusterId) {
                continue;
            }

            labels[current] = clusterId;

            // Находим соседей текущей точки
            const currentNeighbors = [];
            for (let j = 0; j < n; j++) {
                const dist = Math.hypot(coords[current][0] - coords[j][0], coords[current][1] - coords[j][1]);
                const distMeters = dist * 111000;
                if (distMeters <= epsilon) {
                    currentNeighbors.push(j);
                }
            }

            if (currentNeighbors.length >= minSamples) {
                for (const nb of currentNeighbors) {
                    if (labels[nb] !== clusterId && labels[nb] !== -2) {
                        if (!queue.includes(nb)) {
                            queue.push(nb);
                        }
                    }
                }
            }
        }

        clusterId++;
    }

    return labels;
}

// DBSCAN с учётом барьеров: отдельно внутри каждой части области
async function dbscanWithBarriers(points, epsilon, minSamples, groups) {
    const allLabels = new Array(points.length).fill(-1);
    let offset = 0;
    for (const [, groupPoints] of groups.entries()) {
        if (groupPoints.length < minSamples) continue;     // слишком мало точек — шум
        const rel = reliefOn();
        const labels = dbscanClustering(clusterCoords(groupPoints, rel), epsilon, minSamples, rel ? 1 : 111000);
        let maxL = -1;
        for (let i = 0; i < groupPoints.length; i++) {
            if (labels[i] >= 0) { allLabels[groupPoints[i].idx] = offset + labels[i]; if (labels[i] > maxL) maxL = labels[i]; }
        }
        offset += maxL + 1;
    }
    return renumberClusters(allLabels, true);
}
