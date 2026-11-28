"""Из корня проекта: запускает отдельный стенд и удаляет только его тома."""
import os
import secrets
import subprocess
from uuid import uuid4

project = "ehflags" + uuid4().hex[:10]
env = dict(os.environ, UNLEASH_PORT="0", UNLEASH_DB_PASSWORD=secrets.token_hex(24),
           UNLEASH_ADMIN_PASSWORD=secrets.token_hex(24),
           UNLEASH_CLIENT_TOKEN="default:development." + secrets.token_hex(24))
compose = ["docker", "compose", "-p", project, "-f", "compose.yaml", "-f",
           "compose.bitrix-catalog.yaml", "--profile", "flags"]


def run(*args, timeout=60):
    subprocess.run([*compose, *args], env=env, check=True, timeout=timeout)


try:
    run("up", "-d", "db", "unleash")
    run("exec", "-T", "unleash", "node", "-e",
        """(async()=>{for(let i=0;i<60;i++){try{if((await fetch('http://localhost:4242/health')).ok)return}
        catch{}await new Promise(r=>setTimeout(r,500))}process.exit(1)})()""")
    run("run", "--rm", "--no-deps", "--build", "-e", "UNLEASH_ADMIN_PASSWORD",
        "flag-sync", "php", "-d", "zend.assertions=1", "tests/registration-flags.php", timeout=240)
finally:
    run("down", "-v", "--rmi", "local")
