"""Build district polygons from disjoint building Voronoi cells."""
from collections import Counter, defaultdict

import numpy as np
from pyproj import Transformer
from shapely import MultiPoint, box, get_parts, make_valid, points, union_all, voronoi_polygons
from shapely.geometry import mapping, shape
from shapely.ops import transform
from shapely.strtree import STRtree

TO_METRIC = Transformer.from_crs(4326, 32648, always_xy=True)
TO_WGS84 = Transformer.from_crs(32648, 4326, always_xy=True)


def polygonal(geometry):
    if geometry.geom_type in ('Polygon', 'MultiPolygon'):
        return geometry
    return union_all([polygonal(part) for part in getattr(geometry, 'geoms', ())
                      if part.geom_type in ('Polygon', 'MultiPolygon', 'GeometryCollection')])


def district_partition(features, faces):
    by_district = defaultdict(list)
    votes_by_site = defaultdict(Counter)
    for feature in features:
        props = feature['properties']
        district = props.get('cluster_id')
        if district is None or district == 'Шум' or int(district) < 0:
            continue
        district = int(district)
        lon, lat = feature['geometry']['coordinates'][:2]
        by_district[district].append((lon, lat, props.get('Насел') or 0, props.get('face_id')))
        votes_by_site[lon, lat][district] += 1
    if not votes_by_site:
        return {'type': 'FeatureCollection', 'features': [], 'metadata': {'total_clusters': 0}}

    coords = np.array(list(votes_by_site))
    owners = np.array([min(v, key=lambda k: (-v[k], k)) for v in votes_by_site.values()])
    x, y = TO_METRIC.transform(coords[:, 0], coords[:, 1])
    sites = points(x, y)

    # Keep the existing coverage envelope. A small buffer gives sparse groups a footprint.
    footprints = defaultdict(list)
    for district, buildings in by_district.items():
        lon, lat, *_ = zip(*buildings)
        hull = MultiPoint(list(zip(*TO_METRIC.transform(lon, lat)))).convex_hull
        footprints[district].append(hull if hull.area > 0 else hull.buffer(10))
    envelope = union_all([geom for geoms in footprints.values() for geom in geoms])
    frame = box(*envelope.bounds).buffer(10).envelope
    if len(sites) == 1:
        cells = np.array([frame], dtype=object)
    else:
        diagram = get_parts(voronoi_polygons(MultiPoint(sites), extend_to=frame))
        # Each unique site is inside one cell. This also supports Shapely 2.0.
        site_ids, cell_ids = STRtree(diagram).query(sites, predicate='within')
        if len(site_ids) != len(sites) or len(np.unique(site_ids)) != len(sites):
            raise ValueError('Не удалось однозначно привязать ячейки к зданиям.')
        cells = np.empty(len(sites), dtype=object)
        cells[site_ids] = diagram[cell_ids]

    face_geometry = {
        f['properties']['face_id']: polygonal(make_valid(transform(TO_METRIC.transform, shape(f['geometry']))))
        for f in faces
    }
    output = []
    for district, buildings in by_district.items():
        hull = polygonal(make_valid(union_all(cells[owners == district]).intersection(envelope)))
        votes = Counter(face for _, _, _, face in buildings if face in face_geometry)
        face_id = votes.most_common(1)[0][0] if votes else None
        if face_id is not None:
            hull = polygonal(make_valid(hull.intersection(face_geometry[face_id])))
        if hull.is_empty or hull.area <= 0:
            continue
        area_km2 = hull.area / 1e6
        population = sum(b[2] for b in buildings)
        properties = {
            'cluster_id': district, 'point_count': len(buildings), 'total_population': population,
            'area_sqkm': round(area_km2, 8), 'density_per_sqkm': round(population / area_km2, 2),
            'center_lon': sum(b[0] for b in buildings) / len(buildings),
            'center_lat': sum(b[1] for b in buildings) / len(buildings),
        }
        if face_id is not None:
            properties['face_id'] = face_id
        output.append({'type': 'Feature', 'geometry': mapping(transform(TO_WGS84.transform, hull)),
                       'properties': properties})
    return {'type': 'FeatureCollection', 'features': output, 'metadata': {'total_clusters': len(output)}}
