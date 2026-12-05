<?php
require __DIR__.'/worker-boundary.php';
while (true) {
    workerBoundary();
    // Штатный ограниченный по времени импорт и его журнал остаются в sync.sh.
    passthru('sh bin/sync.sh once', $status);
    sleep(20);
}
