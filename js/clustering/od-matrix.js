// Сценарная оценка. Расстояния по прямой, включая внутрирайонные поездки.
function estimateOD(zones, rate, scaleKm) {
    if (!(rate > 0 && scaleKm > 0 && Number.isFinite(rate) && Number.isFinite(scaleKm)))
        throw Error('Введите положительные параметры модели');
    const rad = Math.PI / 180;
    return zones.map(a => {
        const weights = zones.map(b => {
            const h = Math.sin((a.lat-b.lat)*rad/2)**2 +
                Math.cos(a.lat*rad)*Math.cos(b.lat*rad)*Math.sin((a.lng-b.lng)*rad/2)**2;
            const km = 12742*Math.asin(Math.sqrt(Math.min(1,h)));
            return (b.profile.nOrgs || 0)*Math.exp(-km/scaleKm);
        });
        const sum = weights.reduce((s,w)=>s+w,0);
        if (!(sum > 0)) throw Error('Недостаточно данных об организациях или слишком мал масштаб расстояния');
        return weights.map(w => a.totalPopulation*rate*w/sum);
    });
}

function updateODPanel(zones, balance) {
    document.getElementById('odPanel')?.remove();
    const summary = document.getElementById('populationSummary');
    const exportButton = document.getElementById('exportPolygonsBtn');
    if (summary) {
        summary.hidden = !zones.length;
        summary.textContent = zones.length
            ? 'Население выборки ' + balance.total + ' · в районах ' + balance.assigned +
              ' · вне районов ' + balance.outside + ' · точек без корректных данных ' + balance.missing
            : '';
    }
    if (!exportButton || !zones.length) return;
    const button = document.createElement('button');
    button.id = 'odPanel';
    button.className = 'btn-primary';
    button.textContent = 'Сценарная матрица поездок (CSV)';
    button.onclick = () => {
        const r = prompt('Поездок на жителя за сутки (сценарий)', '1');
        if (r === null) return;
        const d = prompt('Масштаб затухания по прямой, км. Притяжение пропорционально числу организаций.', '5');
        if (d === null) return;
        try {
            const matrix = estimateOD(zones, Number(r.replace(',','.')), Number(d.replace(',','.')));
            exportODCsv(zones, matrix);
        } catch(e) { alert(e.message); }
    };
    exportButton.before(button);
}
