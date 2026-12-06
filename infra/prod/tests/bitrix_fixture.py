"""HTTP-двойник полного экспорта только для одноразовых стендов с nginx."""
import hashlib
import json
from pathlib import Path


def write_export(path, cards):
    rows = []
    for card in cards:
        content = {"organizerId": None, **card} if card["published"] else {
            "organizerId": None, "id": card["id"], "published": False, "publicationOnly": True,
        }
        encoded = json.dumps(content, separators=(",", ":")).replace("/", r"\/").encode()
        rows.append({**content, "contentRevision": hashlib.sha256(encoded).hexdigest(),
                     "assignmentVersion": "__fixture_generation__"})
    # nginx подставляет одно целое поколение на весь ответ. Цикл sync читает его раз в 20 секунд.
    body = json.dumps(rows, ensure_ascii=False).replace("<", r"\u003c").replace(
        '"assignmentVersion": "__fixture_generation__"', '"assignmentVersion": <!--# echo var="generation" -->')
    path.write_text('<!--# config timefmt="%s" --><!--# set var="generation" value="$date_gmt" -->' + body)


if __name__ == "__main__":
    import sys
    source = Path(__file__).resolve().parents[2] / "source/events.json"
    write_export(Path(sys.argv[1]), json.loads(source.read_text()))
