"""Сравнение весов штатного K-means. Требуется Node.js в PATH."""
import argparse
import asyncio
import csv
import os
from collections import defaultdict
from math import isfinite
from pathlib import Path
from statistics import mean, pstdev
import json
import subprocess

import geopandas as gpd
from fastapi.responses import JSONResponse
from shapely.geometry import box, mapping

# Run the production endpoint without starting the web server.
from sklearn.metrics import adjusted_rand_score

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--k", type=int, default=10)
args = parser.parse_args()
root = Path(__file__).resolve().parent
os.chdir(root)
from app import barrier_faces

area = box(104.235, 52.265, 104.32, 52.31)
points = gpd.read_parquet('data/здания_центроиды.parquet', columns=['geometry', 'weight_area', 'inhab', 'bld_id'])
points = points.loc[points.geometry.intersects(area)]
coords = [[float(p.x), float(p.y)] for p in points.geometry]
water = gpd.read_file('data/воды.gpkg').to_crs(4326)
water = water.loc[water.geometry.intersects(area.buffer(.003))]
features = [
    dict(type='Feature', geometry=mapping(g), properties={'layer':'water_bodies'})
    for g in water.geometry
]
def split(feats):
    response = asyncio.run(barrier_faces(dict(
        area=mapping(area), barriers={'features': feats}, points=coords, buffer_m=5,
    )))
    if isinstance(response, JSONResponse):
        raise RuntimeError(response.body.decode())
    assert len(response['assign']) == len(coords)
    return response

script = """
const fs = require('fs'), vm = require('vm');
const context = {console:{log(){}}};
vm.createContext(context);
for (const name of ['clustering-data','clustering-kmeans']) {
    vm.runInContext(fs.readFileSync('js/clustering/' + name + '.js','utf8'),context);
}
const d = JSON.parse(fs.readFileSync(0,'utf8'));
(async () => {
    const groups = context.groupPointsByFaces(d.points, {assign:d.assign});
    console.log(JSON.stringify(await context.kMeansWithBarriers(d.points,d.k,groups)));
})();
"""

def positive(value):
    return float(value) if isfinite(value) and value > 0 else 0.0


def run(weights, assignments):
    buildings = [
        dict(idx=i, lng=lng, lat=lat, weight=weight or 1)
        for i, ((lng, lat), weight) in enumerate(zip(coords, weights))
    ]
    completed = subprocess.run(
        ['node', '-e', script], check=True, capture_output=True,
        encoding='utf-8', input=json.dumps(dict(points=buildings, assign=assignments, k=args.k)),
    )
    return json.loads(completed.stdout)


def summarize(mode, labels, assignments, areas, residents):
    districts = defaultdict(list)
    for i, label in enumerate(labels):
        districts[label].append(i)
    rows = []
    for label, indices in sorted(districts.items()):
        faces = {assignments[i] for i in indices}
        if label < 0 or len(faces) != 1:
            raise RuntimeError(f'Некорректный район {label}')
        rows.append((mode, label, faces.pop(), len(indices),
                     sum(areas[i] for i in indices), sum(residents[i] for i in indices)))
    def cv(values):
        return f'{pstdev(values) / mean(values):.1%}' if mean(values) else 'нет данных'
    print(f'{mode}: районов {len(rows)}, разброс площади этажей CV={cv([r[4] for r in rows])}, '
          f'разброс населения CV={cv([r[5] for r in rows])}')
    return rows


if not 1 <= args.k <= len(points):
    parser.error(f'K должно быть от 1 до {len(points)}')
assignments = split(features)['assign']
areas = [positive(value) for value in points.weight_area]
residents = [positive(value) for value in points.inhab]
print(f'Зданий {len(points)}, зон между барьерами {len(set(assignments))}, K={args.k}')
print(f'Резервный вес 1: площадь — {areas.count(0)}, население — {residents.count(0)}')
area_labels = run(areas, assignments)
population_labels = run(residents, assignments)
print(f'Сходство разбиений ARI={adjusted_rand_score(area_labels, population_labels):.4f}')
rows = summarize('area', area_labels, assignments, areas, residents)
rows += summarize('population', population_labels, assignments, areas, residents)
with open('weight_comparison.csv', 'w', newline='', encoding='utf-8-sig') as file:
    writer = csv.writer(file, delimiter=';')
    writer.writerow(['mode', 'district', 'face', 'buildings', 'floor_area_m2', 'population'])
    writer.writerows(rows)
with open('weight_assignments.csv', 'w', newline='', encoding='utf-8-sig') as file:
    writer = csv.writer(file, delimiter=';')
    writer.writerow(['bld_id', 'longitude', 'latitude', 'face', 'area_district', 'population_district'])
    writer.writerows((bid, lng, lat, face, a, p) for bid, (lng, lat), face, a, p in
                     zip(points.bld_id, coords, assignments, area_labels, population_labels))
print('Результаты: weight_comparison.csv, weight_assignments.csv')
