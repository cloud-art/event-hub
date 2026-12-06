"""Приёмка на одноразовой БД. Требуются локальные образы FPM, двух production Next, gateway и Chromium."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import secrets
import shutil
import signal
import socket
import subprocess as sp
import tempfile
import threading
import time
import urllib.request
from bitrix_fixture import write_export

here = Path(__file__).resolve().parent
root = here.parents[2]
spec = importlib.util.spec_from_file_location("probes", here/"release-acceptance-probes.py")
probes = importlib.util.module_from_spec(spec)
spec.loader.exec_module(probes)


def main(args):
    runid = secrets.token_hex(6)
    project = "eventhub-prod-accept-"+runid
    out = root/"artifacts"/("release-acceptance-"+runid)
    out.mkdir(mode=0o700)
    print("Свидетельства:", out, flush=True)
    env = {k:os.environ[k] for k in ("PATH","HOME","DOCKER_CONFIG") if k in os.environ}
    env.update(EVENTHUB_ENV="prod", EVENTHUB_PROD_PROJECT=project, COMPOSE_PARALLEL_LIMIT="1",
               BITRIX_EXPORT_URL="http://upstream/events.json",UNLEASH_FEATURES_URL="http://upstream/features.json",
               ACCOUNT_WEB_ORIGIN="https://web.eventhub.test",ACCOUNT_API_ORIGIN="https://api.eventhub.test",
               GATEWAY_PUBLIC_ORIGIN="https://pay.eventhub.test",GATEWAY_URL="http://gateway:8080",
               GATEWAY_SHOP_ID="eventhub-shop",SMTP_URL="smtp://relay:1025",MAIL_FROM="test@example.invalid",
               REGISTRATION_EMPLOYEE_DOMAINS="staff.invalid")
    for k in ("POSTGRES_PASSWORD","EVENTHUB_DB_PASSWORD","GATEWAY_SECRET","BITRIX_STATUS_TOKEN","UNLEASH_CLIENT_TOKEN"):
        env[k]=secrets.token_hex(20)
    with socket.socket() as a,socket.socket() as b:
        for sock,k in ((a,"PROD_WEB_PORT"),(b,"PROD_API_PORT")):
            sock.bind(("127.0.0.1",0)); env[k]=str(sock.getsockname()[1])
    web,api = ["http://127.0.0.1:"+env["PROD_"+s+"_PORT"] for s in ("WEB","API")]
    cwd=root
    def run(*cmd,timeout=60,**kw):
        return sp.run(cmd,cwd=cwd,env=env,check=True,text=True,capture_output=True,timeout=timeout,**kw).stdout.strip()
    def image(ref):
        return run("docker","image","inspect","-f","{{.Id}}",ref)
    def save(name,data):
        (out/name).write_text(json.dumps(data,ensure_ascii=False,indent=2)+"\n")
    def mark(name):
        print(time.strftime("%H:%M:%S"),name,flush=True)
    owner="label=com.docker.compose.project="+project
    def leftovers():
        return [run("docker", *cmd, "--filter",owner) for cmd in (("ps","-aq"),("network","ls","-q"),("volume","ls","-q"))]
    assert not any(leftovers())
    base=image(args.api)
    oldweb,newweb=image(args.old_web),image(args.new_web)
    assert oldweb!=newweb
    report={"project":project,"base":base,"outcomes":[],"passed":False,"git":run("git","rev-parse","HEAD"),
            "browserImage":image(args.browser),"gatewayImage":image(args.gateway)}
    windows=[]
    with tempfile.TemporaryDirectory(prefix=project+"-") as tmp, ExitStack() as clean:
        work=Path(tmp)
        cwd=work/"checkout"; cwd.mkdir()
        for f in ("Makefile","compose.prod.yaml"):
            shutil.copy(root/f,cwd/f)
        for d in ("infra/prod","infra/nginx"):
            shutil.copytree(root/d,cwd/d,ignore=shutil.ignore_patterns("__pycache__"))
        shutil.copy(root/"infra/start.sh",cwd/"infra/start.sh")
        report["releaseFiles"]={str(f.relative_to(cwd)):hashlib.sha256(f.read_bytes()).hexdigest()
            for f in cwd.rglob("*") if f.is_file() and "tests" not in f.parts}
        observation=work/"observations"; observation.mkdir()
        tls=work/"tls"; tls.mkdir()
        run("openssl","req","-x509","-newkey","rsa:2048","-nodes","-days","1","-subj","/CN=web.eventhub.test",
            "-addext","subjectAltName=DNS:web.eventhub.test,DNS:api.eventhub.test,DNS:pay.eventhub.test",
            "-keyout",str(tls/"key"),"-out",str(tls/"ca.crt"))
        start = ["docker","compose","--env-file","/dev/null","-p",project]
        prod=[*start,"-f","compose.prod.yaml","--profile","candidate"]
        def finish():
            try: run(*prod,"down","-v","--remove-orphans","--timeout","3",timeout=120)
            finally:
                report["leftovers"]=leftovers()
                save("result.json",report)
            assert not any(report["leftovers"])
        # Удаляем только созданный этим запуском каталог резервных копий.
        backups=Path("/var/tmp")/("release-"+project)
        assert not backups.exists()
        clean.callback(lambda: shutil.rmtree(backups) if backups.exists() else None)
        env["TEST_STATE"]=tmp
        cards=json.loads((root/"infra/source/events.json").read_text())
        cards[0].update(price="2.50",format="onsite",hallCapacity=2,startsAt="2100-01-01T12:00:00+03:00",
                        registrationOpensAt="2000-01-01T12:00:00+03:00")
        write_export(work/"events.json", cards)
        (work/"events.json").chmod(0o644)
        # Собираем оба FPM из тех же зависимостей, но с актуальными циклами передачи из 2.2.
        context=work/"input"; context.mkdir()
        for directory in ("src","config","bin","public","migrations"):
            shutil.copytree(root/"apps/api"/directory,context/directory)
        boundary=context/"bin/worker-boundary.php"
        report["workerBoundarySha256"]=hashlib.sha256(boundary.read_bytes()).hexdigest()
        shutil.copy(here/"release-acceptance-marker.php",context/"marker.php")
        (context/"marker.ini").write_text("auto_prepend_file=/opt/marker.php\n")
        tags=[]
        def remove_tags():
            for tag in reversed(tags): run("docker","image","rm",tag)
        clean.callback(remove_tags)
        ids={}
        for n in ("one","two","third"):
            tag=project+":"+n
            text=f"FROM {args.api}\nWORKDIR /app\n"+''.join(f"COPY {d} {d}\n" for d in ("src","bin","config","public","migrations"))
            text+="COPY marker.php /opt/marker.php\nCOPY marker.ini /usr/local/etc/php/conf.d/acceptance.ini\n"
            text+=f"RUN echo {n} >/opt/acceptance-version\n"
            if n!="one": text+="RUN echo 'ALTER TABLE accounts ADD COLUMN acceptance_note text;' >/app/migrations/999_release_acceptance.sql\n"
            if n=="third": text+="RUN touch /opt/acceptance-empty\n"
            (context/"Dockerfile").write_text(text)
            run("docker","build","--pull=false","--network","none","-q","-t",tag,str(context),timeout=180)
            tags.append(tag); ids[n]=image(tag)
        assert image(args.api)==base
        report["pairs"]=[[ids["one"],oldweb],[ids["two"],newweb]]
        save("result.json",report)
        mark("Два комплекта и отдельный неготовый кандидат подготовлены.")
        resources={"services":{
            "upstream":{"image":"nginx:alpine","volumes":[f"{work}/events.json:/usr/share/nginx/html/events.json:ro",
                f"{here}/fixture-http.conf:/etc/nginx/conf.d/default.conf:ro",
                f"{root}/apps/api/tests/fixtures/staff-flags.json:/usr/share/nginx/html/features.json:ro"]},
            "relay":{"image":"axllent/mailpit:v1.32.0"},
            "tls":{"image":"nginx:alpine","volumes":[f"{root}/infra/nginx/access.conf:/etc/nginx/conf.d/00-access.conf:ro",
                f"{here}/tls.conf:/etc/nginx/conf.d/default.conf:ro",f"{tls}:/run/tls:ro"],
                "networks":{"default":{"aliases":["web.eventhub.test","api.eventhub.test"]}}},
            "pay-page":{"image":"nginx:alpine","volumes":[f"{here}/payment-page.conf:/etc/nginx/conf.d/default.conf:ro",
                f"{tls}/key:/run/tls/key:ro",f"{tls}/ca.crt:/run/tls/cert:ro"],"networks":{"default":{"aliases":["pay.eventhub.test"]}}},
            "gateway":{"image":report["gatewayImage"],"command":["node","src/gateway.js"],"environment":{
                "GATEWAY_SECRET":env["GATEWAY_SECRET"],"GATEWAY_PUBLIC_URL":env["GATEWAY_PUBLIC_ORIGIN"],
                "GATEWAY_WEBHOOK_URL":"http://entry:8080/webhooks/gateway","GATEWAY_TIMEOUT_RATE":"0","GATEWAY_ERROR_RATE":"0",
                "GATEWAY_WEBHOOK_DELAY_MAX_SECONDS":"2","GATEWAY_WEBHOOK_LATE_RATE":"0","GATEWAY_WEBHOOK_DUPLICATE_RATE":"1",
                "GATEWAY_WEBHOOK_LATE_MAX_SECONDS":"5"}},
            "actor":{"image":ids["one"],"entrypoint":["sleep","1800"],"environment":{"RELEASE_ACCEPTANCE":"isolated",
                "DB_DSN":"pgsql:host=db;dbname=eventhub","DB_USER":"eventhub","DB_PASSWORD":env["EVENTHUB_DB_PASSWORD"]},
                "volumes":[f"{tls}/ca.crt:/run/local-ca.crt:ro",f"{here}/release-acceptance-money.php:/opt/test.php:ro"]},
            "browser":{"image":report["browserImage"],"command":["check"],"user":f"{os.getuid()}:{os.getgid()}",
                "environment":{"NODE_EXTRA_CA_CERTS":"/run/local-ca.crt"},
                "volumes":[f"{tls}/ca.crt:/run/local-ca.crt:ro",f"{observation}:/run/observations",
                           f"{here}/release-acceptance-browser.cjs:/opt/check.cjs:ro"]}}}
        cfg=work/"fixture.json"; cfg.write_text(json.dumps(resources)); cfg.chmod(0o600)
        fx=[*start,"-f",str(cfg)]
        clean.callback(finish)
        run(*fx,"up","--no-build","--pull","never","-d","upstream","relay","gateway","actor",timeout=90)
        run(*fx,"exec","-T","actor","timeout","15","sh","-ec",
            "until php -r 'exit(@file_get_contents(\"http://gateway:8080/_admin/state\")===false?1:0);'; do sleep 1; done")
        def select(n,webimage):
            env.update(EVENTHUB_RELEASE_API_IMAGE=ids[n],EVENTHUB_RELEASE_WEB_IMAGE=webimage)
        select("one",oldweb)
        run("make",timeout=360)
        mark("Штатный начальный вход поднят.")
        run(*fx,"up","--no-build","--pull","never","-d","tls","pay-page","browser",timeout=90)
        def barrier(name):
            end=time.monotonic()+70
            while time.monotonic()<end:
                if (observation/name).exists(): return (observation/name).read_text()
                if not run(*fx,"ps","--status","running","-q","browser"):
                    raise RuntimeError(run(*fx,"logs","--tail","10","browser"))
                time.sleep(.5)
            raise RuntimeError("Нет сигнала браузера: "+name)
        oldbuild=barrier("browser-ready")
        def money(phase):
            try:
                raw=run(*fx,"exec","-T","actor","php","-d","zend.assertions=1","-d","assert.exception=1","/opt/test.php",phase,timeout=160)
            except sp.CalledProcessError as e:
                # Не выводим аргументы вызовов PHP: там могут находиться сессионные данные.
                print("Финансовая стадия:",phase,(e.stderr or e.stdout).splitlines()[:1],flush=True)
                raise
            save("money-"+phase+".json",json.loads(raw)); mark("Финансовая сверка: "+phase)
        money("before")
        stream=clean.enter_context((out/"probes.jsonl").open("x"))
        slow=clean.enter_context((out/"inflight.jsonl").open("x"))
        reader=probes.Probes(web,api,stream)
        inflight=threading.Thread(target=reader.inflight,args=(slow,))
        reader.thread.start(); inflight.start()
        def stop():
            reader.stop.set(); reader.thread.join(); inflight.join()
        clean.callback(stop)
        def command(name,goal,success,while_serving=None):
            t=time.time()
            # Профиль выбирается так же, как при первом make; действие читается штатным start.py.
            invocation=["make",f"EVENTHUB_RELEASE_ACTION={'rollback' if goal=='rollback' else 'update'}"]
            def invoke():
                result=sp.run(invocation,env=env,cwd=cwd,text=True,capture_output=True,timeout=480)
                return result,time.time()
            with ThreadPoolExecutor(max_workers=1) as pool:
                running=pool.submit(invoke)
                if while_serving:
                    while not running.done():
                        with reader.lock:
                            seen=any(r["start"]>=t and r["route"]=="api" and r["version"]=="two" and r["bodyOK"]
                                     for r in reversed(reader.rows))
                        if seen:
                            while_serving()
                            while_serving=None
                            break
                        time.sleep(.1)
                p,end=running.result()
            report["outcomes"].append({"stage":name,"command":invocation,"start":t,"end":end,"exit":p.returncode})
            save("result.json",report)
            rows=[]
            for line in p.stdout.splitlines():
                if line.startswith("{"):
                    try: rows.append(json.loads(line))
                    except ValueError: pass
            save("command-"+name+".json",rows)
            if p.returncode: print("Сообщение штатной команды:",p.stderr[-900:],flush=True)
            if (p.returncode==0)!=success:
                raise RuntimeError(name+": "+p.stderr[-900:])
            if while_serving:
                raise RuntimeError("Выпуск завершился до наблюдения оплаты на кандидате.")
            windows.append((name,t,end)); mark(f"{' '.join(invocation)}: {p.returncode}")
            return rows
        time.sleep(2)
        select("third",newweb)
        rejection=command("candidate", "release",False)
        assert any(r.get("stage")=="candidate-probe" and r.get("outcome")=="failed" for r in rejection)
        def observation_for(url):
            payload=json.loads(run(*prod,"exec","-T","entry","wget","-qO-","-T","5",url))
            return dict(time=time.time(),status=200,count=len(payload))
        blind={"events":[{k:r[k] for k in ("time","stage","outcome","committed","target")} for r in rejection],
               "routes":{k:observation_for("http://"+host+":8080/api/v1/events") for k,host in
                         [("public","127.0.0.1"),("pool-a","http"),("pool-b","http-green")]}}
        operator=out.with_name("release-acceptance-operator-"+runid+".json")
        operator.write_text(json.dumps(blind,ensure_ascii=False,indent=2)+"\n")
        print("Обезличенный журнал:",operator,flush=True)
        select("two",newweb)
        command("switch","release",True,lambda:money("candidate"))
        (observation/"released").touch()
        newbuild=barrier("browser-switched")
        money("refund")
        env.pop("EVENTHUB_RELEASE_API_IMAGE");env.pop("EVENTHUB_RELEASE_WEB_IMAGE")
        command("return","rollback",True)
        (observation/"rolled-back").touch()
        save("browser.json",json.loads(barrier("browser.json")))
        money("restored")
        time.sleep(2);stop()
        reader.validate(windows)
        for route,versions in [("web",[oldbuild,newbuild]),("api",["one","two"])]:
            observed=[]
            for row in sorted((r for r in reader.rows if r["route"]==route),key=lambda r:r["start"]):
                if not observed or observed[-1]!=row["version"]: observed.append(row["version"])
            assert observed==[versions[0],versions[1],versions[0]], (route,observed)
        long=[json.loads(line) for line in (out/"inflight.jsonl").read_text().splitlines()]
        assert all(r.get("status")==200 and r["bodyOK"] for r in long)
        for i,version,previous in [(1,"two","one"),(2,"one","two")]:
            first=min(r["end"] for r in reader.rows if r["route"]=="api" and r["start"]>=windows[i][1] and r["version"]==version)
            assert any(r["accepted"]<first<r["end"] and r["version"]==previous for r in long)
        report.update(passed=True,sampleCount=len(reader.rows),periodSeconds=reader.period)
        mark("Все проверки завершены.")


if __name__=="__main__":
    def interrupt(*_):
        raise KeyboardInterrupt
    signal.signal(signal.SIGTERM,interrupt)
    parser=argparse.ArgumentParser(description=__doc__)
    for name in ("api","old-web","new-web","gateway","browser"):
        parser.add_argument("--"+name,required=True)
    main(parser.parse_args())
