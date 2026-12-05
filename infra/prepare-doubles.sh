#!/bin/sh
set -eu

conflict() {
    echo "Конфликт в product-test: проверьте источник, версию и локальные изменения. Файлы оставлены на месте." >&2
    exit 1
}

pin=$(git rev-parse :product-test)
url=$(git config -f .gitmodules --get submodule.product-test.url)
if [ -L product-test ]; then
    conflict
elif [ -d product-test/.git ] || [ -f product-test/.git ]; then
    head=$(git -C product-test rev-parse HEAD)
    origin=$(git -C product-test config --get remote.origin.url) || conflict
    changes=$(git -C product-test status --porcelain --untracked-files=all)
    [ "$head" = "$pin" ] && [ "$origin" = "$url" ] && [ -z "$changes" ] || conflict
else
    if [ -e product-test ]; then
        [ -d product-test ] || conflict
        contents=$(find product-test -mindepth 1 -maxdepth 1 -print -quit)
        [ -z "$contents" ] || conflict
    fi
    # Новые исходники читает пользователь node в контейнере.
    (umask 022 && GIT_TERMINAL_PROMPT=0 git submodule update --init --checkout -- product-test) || {
        echo "Не удалось получить закреплённую версию двойников product-test." >&2
        exit 1
    }
fi
