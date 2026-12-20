function attachPredictions(data) {
    let count = 0;
    const predictions = window.buildingPredictions || {};
    for (const f of data.features) {
        const p = f.properties;
        if (!p || p.cat) continue;
        const row = predictions[p.bld_id];
        if (!row) continue;
        const [lon,lat] = f.geometry.coordinates;
        if (!(Math.abs(row[0]-lon)<0.0000011 && Math.abs(row[1]-lat)<0.0000011)) continue;
        p.predicted_category = row[2];
        p.predicted_priority = row[6];
        count++;
    }
    return count;
}

function displayPriority(p) {
    return p.cat ? (p.prio || 0) : (p.predicted_priority || 0);
}

function predictionPopup(p) {
    if (p.cat || !p.predicted_category) return '';
    const [, , code, title, n, share] = window.buildingPredictions[p.bld_id];
    const label = document.createElement('span');
    label.textContent = title;
    return '<b>Категория:</b> ' + label.innerHTML + ' (' + code + ')<br>' +
        '<b>Источник:</b> прогноз по генерации поездок<br>' +
        'Среди ' + n + ' зданий с таким коэффициентом и известной категорией доля этой категории составляет ' +
        share.toLocaleString('ru-RU') + '%<br>';
}
