from pathlib import Path
from urllib.request import Request, urlopen
from zipfile import ZipFile
from io import BytesIO

BASE = Path(__file__).resolve().parent
DEST = BASE / 'data' / 'рельеф' / 'srtm'
DEST.mkdir(parents=True, exist_ok=True)
SOURCE = 'https://step.esa.int/auxdata/dem/SRTMGL1/'
EXPECTED = 3601 * 3601 * 2

for lat in (51, 52):
    for lon in range(102, 106):
        tile = f'N{lat:02d}E{lon:03d}'
        target = DEST / f'{tile}.hgt'
        if target.exists() and target.stat().st_size == EXPECTED:
            print(f'{tile}: уже скачан')
            continue
        url = f'{SOURCE}{tile}.SRTMGL1.hgt.zip'
        print(f'{tile}: скачивание {url}', flush=True)
        try:
            with urlopen(Request(url, headers={'User-Agent':'Mozilla/5.0'}), timeout=90) as response:
                blob = response.read()
            with ZipFile(BytesIO(blob)) as archive:
                members = [n for n in archive.namelist() if n.lower().endswith('.hgt')]
                if len(members) != 1:
                    raise ValueError(f'Ожидался один HGT, найдено: {members}')
                raw = archive.read(members[0])
            if len(raw) != EXPECTED:
                raise ValueError(f'Некорректный размер HGT: {len(raw)} вместо {EXPECTED}')
            target.write_bytes(raw)
            print(f'{tile}: OK ({len(raw):,} байт)', flush=True)
        except Exception as exc:
            print(f'{tile}: ОШИБКА: {exc}', flush=True)
            raise SystemExit(1)
print('\nВсе 8 тайлов готовы. Запусти: C:\\Python314\\python.exe relief.py')
