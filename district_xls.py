"""Export a snapshot of the current zoning result as Excel 97–2003."""
from collections import Counter
from io import BytesIO
from pathlib import Path
import os

from fastapi import APIRouter, HTTPException, Response
from pydantic import BaseModel, Field

router = APIRouter()


class District(BaseModel):
    id: int = Field(ge=0)
    face: int | None = None
    buildings: int = Field(gt=0)
    residents: float = Field(ge=0, allow_inf_nan=False)
    floor_area: float = Field(ge=0, allow_inf_nan=False)


class DistrictReport(BaseModel):
    districts: list[District]


def group_districts(districts):
    face_counts = Counter(d.face for d in districts if d.face is not None)
    groups = []
    bands = [
        ('1', 1, 1), ('2–5', 2, 5), ('6–10', 6, 10),
        ('11–20', 11, 20), ('21–50', 21, 50), ('51–100', 51, 100),
        ('101–250', 101, 250), ('251–500', 251, 500),
        ('501–1000', 501, 1000), ('1001+', 1001, float('inf')),
    ]
    for label, lo, hi in bands:
        items = [d for d in districts if lo <= d.buildings <= hi]
        groups.append((label, len(items), sum(d.buildings for d in items),
                       sum(d.residents for d in items), sum(d.floor_area for d in items),
                       sum(d.face is not None and face_counts[d.face] > 1 for d in items),
                       sum(d.face is not None and face_counts[d.face] == 1 for d in items),
                       sum(d.face is None for d in items)))
    return groups, face_counts


def chart_bitmap(groups):
    from PIL import Image, ImageDraw, ImageFont

    def font(size):
        for candidate in ('DejaVuSans.ttf', Path(os.getenv('WINDIR', 'C:/Windows')) / 'Fonts/arial.ttf'):
            try:
                return ImageFont.truetype(str(candidate), size)
            except OSError:
                continue
        return ImageFont.load_default()

    image = Image.new('RGB', (940, 350), '#f5f8fa')
    draw = ImageDraw.Draw(image)
    draw.text((34, 24), 'Размеры районов', fill='#19374a', font=font(24))
    draw.text((34, 63), 'Группы по количеству зданий в районе', fill='#425969', font=font(15))
    top, bottom = 105, 282
    peak = max(1, *(row[1] for row in groups))
    draw.line((46, bottom, 910, bottom), fill='#b7c8d2', width=1)
    for i, (label, count, *_) in enumerate(groups):
        x = 89 + i * 86
        h = round((bottom - top) * count / peak)
        if h:
            draw.rectangle((x-26, bottom-h, x+26, bottom-1), fill='#277194')
        draw.text((x, bottom-h-6), str(count), anchor='mb', fill='#19374a', font=font(17))
        draw.text((x, bottom+16), label, anchor='mt', fill='#19374a', font=font(13))
    buf = BytesIO()
    image.save(buf, format='BMP')
    return buf.getvalue()


def district_xls(districts):
    import xlwt

    groups, faces = group_districts(districts)
    workbook = xlwt.Workbook()
    workbook.set_colour_RGB(0x21, 29, 60, 78)
    workbook.set_colour_RGB(0x22, 234, 243, 248)
    title = xlwt.easyxf('font: name Arial, bold on, height 280, colour_index 33;')
    heading = xlwt.easyxf('font: name Arial, bold on, colour white; pattern: pattern solid, fore_colour 33; align: wrap on, vert centre;')
    integer = xlwt.easyxf('font: name Arial; pattern: pattern solid, fore_colour 34;', num_format_str='#,##0')
    decimal = xlwt.easyxf('font: name Arial; pattern: pattern solid, fore_colour 34;', num_format_str='#,##0.0')

    def make_sheet(name, caption, note, headers, widths, rows, decimals=()):
        sheet = workbook.add_sheet(name)
        sheet.show_grid = False
        sheet.write_merge(0, 0, 0, len(headers)-1, caption, title)
        sheet.row(0).height = 420
        sheet.write_merge(1, 1, 0, len(headers)-1, note)
        sheet.row(3).height = 630
        for i, (header, width) in enumerate(zip(headers, widths)):
            sheet.col(i).width = width * 256
            sheet.write(3, i, header, heading)
        for i, row in enumerate(rows, 4):
            for j, value in enumerate(row):
                sheet.write(i, j, value, decimal if j in decimals else integer)
        sheet.set_panes_frozen(True)
        sheet.set_horz_split_pos(4)
        return sheet

    make_sheet('Сводка', 'Распределение районов по числу зданий',
               f'Текущий результат · {len(districts)} районов · {sum(d.buildings for d in districts)} зданий',
               ['Зданий на район', 'Районов', 'Зданий всего', 'Жителей, оценка', 'Площадь этажей, м²',
                'С соседом в части', 'Единственных в части', 'Часть неизвестна'],
               [17, 13, 14, 17, 19, 16, 20, 17], groups, (3, 4))
    details = sorted(districts, key=lambda d: (d.buildings, d.id))
    make_sheet('Районы', 'Показатели каждого района',
               'Сосед в части — другой район в той же части между барьерами. Маршрут до него не проверялся.',
               ['ID района', 'ID части', 'Зданий', 'Жителей, оценка', 'Площадь этажей, м²', 'Других районов в части'],
               [14, 14, 14, 18, 19, 23],
               [(d.id, d.face, d.buildings, d.residents, d.floor_area, faces[d.face]-1 if d.face is not None else None)
                for d in details], (3, 4))
    chart = workbook.add_sheet('Диаграмма')
    chart.show_grid = False
    chart.insert_bitmap_data(chart_bitmap(groups), 1, 1)
    buf = BytesIO()
    workbook.save(buf)
    return buf.getvalue()


@router.post('/export-districts-xls')
def export_districts_xls(payload: DistrictReport):
    districts = payload.districts
    if not districts or len(districts) > 65532 or len({d.id for d in districts}) != len(districts):
        raise HTTPException(422, 'Нужен непустой список районов с уникальными ID в пределах формата XLS.')
    try:
        data = district_xls(districts)
    except ModuleNotFoundError as error:
        if error.name != 'xlwt':
            raise
        raise HTTPException(503, 'Установите xlwt в окружении сервера и повторите выгрузку.') from error
    return Response(data, media_type='application/vnd.ms-excel',
                    headers={'Content-Disposition': 'attachment; filename="small_districts.xls"'})
