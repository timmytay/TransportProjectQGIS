(() => {
    const history = [];
    let lastInput = null;
    const record = (event, details = {}, warning = false) => {
        const run = window.clusterRunId ?? null;
        const entry = { ...details, event, run, atMs: Math.round(performance.now()) };
        history.push(entry);
        if (history.length > 200) history.shift();
        console[warning ? 'warn' : 'info']('[Районирование #' + (run ?? '—') + '] ' + event, entry);
    };

    window.zoningDiagnostics = {
        record,
        dump: () => history.map(entry => ({ ...entry })),
        clear: () => { history.length = 0; }
    };

    document.addEventListener('click', event => {
        const button = event.target.closest?.('button[id]');
        const onMap = event.target.closest?.('#map');
        if (!button && !onMap) return;
        const target = button?.id || 'Карта';
        const started = performance.now();
        const delay = Math.round(started - event.timeStamp);
        lastInput = target;
        record('Клик', { target, queuedMs: delay >= 0 && delay < 3600000 ? delay : null });
        requestAnimationFrame(() => {
            const elapsed = Math.round(performance.now() - started);
            if (elapsed >= 100) record('Задержка кадра после клика', { target, ms: elapsed }, true);
        });
    }, true);

    if (typeof PerformanceObserver !== 'undefined' &&
        PerformanceObserver.supportedEntryTypes?.includes('longtask')) {
        const observer = new PerformanceObserver(list => {
            for (const task of list.getEntries()) {
                if (task.duration >= 100) {
                    record('Главный поток занят', {
                        ms: Math.round(task.duration), startedAtMs: Math.round(task.startTime), lastInput
                    }, true);
                }
            }
        });
        observer.observe({ type: 'longtask', buffered: false });
    }
    record('Диагностика включена');
})();
