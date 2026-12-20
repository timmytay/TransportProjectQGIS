"""После check_coefficients.py обновляет только справочник прогнозов карты."""
import csv,json,re
from pathlib import Path
root=Path(__file__).resolve().parent
result={}
with (root/'data/rubriki/prioritety_kategorij.csv').open(encoding='utf-8-sig') as f:
    priorities={r['Ключ']:int(r['Приоритет']) for r in csv.DictReader(f)}
with (root/'coefficients/buildings.csv').open(encoding='utf-8-sig',newline='') as f:
    for row in csv.DictReader(f,delimiter=';'):
        if row['Статус']!='кандидат': continue
        key=int(row['bld_id'])
        code=row['Код гипотезы']
        n=int(row['Известных'])
        share=float(row['Доля лидера %'])
        if key in result or not re.fullmatch('SQ[0-9]+',code) or n<20 or not 90<=share<=100:
            raise ValueError(key)
        result[key]=[round(float(row['lon']),6),round(float(row['lat']),6),code,row['Категория'],n,share,priorities[code]]
(root/'js/predictions.js').write_text('window.buildingPredictions = '+json.dumps(result,ensure_ascii=False,separators=(',',':'),allow_nan=False)+';\n',encoding='utf8')
print(len(result))
