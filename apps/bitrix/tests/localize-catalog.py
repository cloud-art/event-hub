"""Подготовка карточек через админку уже запущенного изолированного Битрикса."""
import argparse
import json
import re
import subprocess
from pathlib import Path

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("phase", choices=["initial", "translate"])
parser.add_argument("--project", required=True)
parser.add_argument("--env-file")
parser.add_argument("--compose-file", action="append", metavar="ФАЙЛ",
                    help="Файл Compose; повторяйте в порядке наложения.")
args = parser.parse_args()
compose = ["docker", "compose", "-p", args.project]
if args.project == "eh-l10n-0312-k":
    if not args.compose_file:
        parser.error("Для eh-l10n-0312-k укажите --compose-file.")
elif re.fullmatch(r"eventhub-localize(?:-[a-z0-9-]+)?", args.project):
    args.env_file = args.env_file or "apps/bitrix/.local/settings.env"
else:
    parser.error("Нужен изолированный проект eh-l10n-0312-k или eventhub-localize[-*]")
if args.env_file:
    compose += ["--env-file", args.env_file]
for path in args.compose_file or ["apps/bitrix/compose.yaml"]:
    compose += ["-f", path]


def run(*cmd):
    return subprocess.check_output(compose + list(cmd), text=True, timeout=100)


records = {
    "print-workshop": {"NAME_EN": "Riverside Print Workshop"},
    "anna-belova": {"NAME_EN": "Anna Belova"},
    "print-studio": {"TITLE_EN": "Print Studio Workshop", "DESCRIPTION_EN": "From sketch to first print.",
                     "CITY_EN": "Novosibirsk", "THEME_EN": "Printmaking",
                     "PROGRAM": ["Workshop introduction", "Printing techniques"]},
    "reading-room": {"NAME_EN": "Reading Room"},
    "oleg-lapin": {"NAME_EN": "Oleg Lapin"},
    "city-archive": {"TITLE_EN": "City Archive Live", "DESCRIPTION_EN": "Street history through maps and photos.",
                     "CITY_EN": "Yekaterinburg", "THEME_EN": "History",
                     "PROGRAM": ["Archive maps", "Discussing discoveries"], "EVENT_FORMAT": "онлайн"},
}
if args.phase == "initial":
    originals = {event["id"]: event for event in json.loads(
        (Path(__file__).resolve().parents[3] / "infra/source/events.json").read_text())}
    for key in ["print-workshop", "anna-belova", "print-studio"]:
        records[key] = {code: ["", ""] if code == "PROGRAM" else "" for code in records[key]}
    records["print-studio"].update(NAME=originals["print-studio"]["title"], CITY="Новосибирск", STARTS_AT="2027-03-20T14:00:00+07:00",
                                   TIMEZONE="Asia/Novosibirsk", EVENT_FORMAT="очный")
    archive = originals["city-archive"]
    records["city-archive"].update(NAME=archive["title"], CITY=archive["city"],
                                   STARTS_AT=archive["startsAt"], TIMEZONE=archive["timezone"])
else:
    records = {key: records[key] for key in ["print-workshop", "anna-belova", "print-studio"]}

lookup = """
$_SERVER['DOCUMENT_ROOT'] = '/www';
require '/www/bitrix/modules/main/include/prolog_before.php';
if (!\\Bitrix\\Main\\Loader::includeModule('iblock')) throw new RuntimeException('Нет iblock');
$forms = [];
foreach (json_decode($argv[1], true, flags: JSON_THROW_ON_ERROR) as $xml => $fields) {
    $rows = CIBlockElement::GetList([], ['IBLOCK_TYPE'=>'eventhub', '=XML_ID'=>$xml,
        'CHECK_PERMISSIONS'=>'N'], false, false, ['ID','IBLOCK_ID']);
    $row = $rows->Fetch();
    if (!$row || $rows->Fetch()) throw new RuntimeException("Неоднозначный или отсутствующий ID: $xml");
    $props = ['NAME'=>'NAME'];
    $list = CIBlockProperty::GetList([], ['IBLOCK_ID'=>$row['IBLOCK_ID']]);
    while ($prop = $list->Fetch()) $props[$prop['CODE']] = $prop['ID'];
    $mapped = [];
    foreach ($fields as $code => $value) {
        if (!isset($props[$code])) throw new RuntimeException("Нет поля $xml: $code");
        $mapped[$props[$code]] = $value;
    }
    $forms[] = ['block'=>$row['IBLOCK_ID'], 'id'=>$row['ID'], 'fields'=>$mapped];
}
echo json_encode($forms, JSON_THROW_ON_ERROR);
"""
forms = json.loads(run("exec", "-T", "cms", "php83", "-d", "short_open_tag=1", "-r", lookup, json.dumps(records)))

js = Path(__file__).with_name("localize-catalog.cjs").read_text()
run("run", "--rm", "-T", "--no-deps", "--entrypoint", "node", "wizard", "-e", js,
    json.dumps(forms, ensure_ascii=False))
print(f"{args.phase}: формы сохранены и прочитаны повторно ({args.project})")
