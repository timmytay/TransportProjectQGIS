// Показываем отдельный индикатор для каждого запроса слоя.
function layerProgress(key, name) {
    const panel = document.getElementById('layerProgress');
    document.getElementById('job-' + key)?.remove();
    const row = document.createElement('div');
    row.className = 'layer-job';
    row.id = 'job-' + key;
    row.innerHTML = '<strong></strong><progress max="100"></progress><small></small>';
    const [title, bar, label] = row.children;
    title.textContent = name;
    bar.setAttribute('aria-label', name);
    panel.prepend(row);

    function stage(text, percent) {
        label.textContent = text;
        if (percent == null) bar.removeAttribute('value');
        else bar.value = percent;
    }
    function finish(count, error) {
        row.classList.add(error ? 'error' : 'done');
        if (error) bar.remove();
        stage(error || 'Готово · Объектов: ' + count.toLocaleString('ru-RU'), 100);
        setTimeout(() => row.remove(), error ? 6000 : 1600);
    }
    stage('Подготовка на сервере…');
    return { stage, finish, remove: () => row.remove() };
}

// Не блокируем фоновые вкладки в ожидании кадра.
function progressPaint() {
    return new Promise(resolve => {
        const timer = setTimeout(resolve, 80);
        requestAnimationFrame(() => requestAnimationFrame(() => {
            clearTimeout(timer);
            resolve();
        }));
    });
}

async function readLayerResponse(response, job) {
    if (!response.ok) throw new Error('HTTP ' + response.status);
    if (!response.body) return response.json();
    // Поток уже распакован браузером. Content-Length при gzip относится к сжатым данным.
    const encoding = response.headers.get('Content-Encoding');
    const total = encoding && encoding !== 'identity' ? 0 : Number(response.headers.get('Content-Length'));
    const mb = bytes => (bytes / 1048576).toFixed(1).replace('.', ',');
    let bytes = 0, last = -Infinity;
    const stream = response.body.pipeThrough(new TransformStream({
        transform(chunk, controller) {
            bytes += chunk.byteLength;
            const now = performance.now();
            if (now - last >= 80 || bytes === total) {
                last = now;
                if (total > 0 && bytes <= total) {
                    const percent = Math.floor(bytes / total * 100);
                    job.stage(percent + '% · ' + mb(bytes) + ' из ' + mb(total) + ' МиБ', percent);
                } else job.stage('Получено ' + mb(bytes) + ' МиБ');
            }
            controller.enqueue(chunk);
        }
    }));
    const text = await new Response(stream).text();
    job.stage('Разбор GeoJSON · ' + mb(bytes) + ' МиБ');
    await progressPaint();
    return JSON.parse(text);
}
