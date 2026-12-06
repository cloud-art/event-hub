#!/bin/sh
set -eu
# Рабочий каталог - корень тома. До rename админка не видит частичные файлы.
if [ ! -e site ]; then
    mkdir -p .unpacking
    tar -xz -C .unpacking
    test -s .unpacking/index.php
    mkdir -p .unpacking/local/modules/eventhub.content
    mv .unpacking site
fi
test -s site/index.php
