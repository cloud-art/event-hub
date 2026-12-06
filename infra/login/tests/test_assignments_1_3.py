import os
import json
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import assignments_1_3 as probe


PROJECT = "reviewroles-"+"a"*24


class AssignmentTest(unittest.TestCase):
    def test_refuse_original_or_unprepared_directory_before_docker(self):
        with tempfile.TemporaryDirectory() as temp, patch.object(probe, "docker") as docker:
            for root,project in ((probe.HERE.parents[2],PROJECT),(temp,PROJECT),(temp,"eventhub-login")):
                with self.subTest(root=root), self.assertRaises(RuntimeError):
                    probe.directory(root,project)
            docker.assert_not_called()

    def test_only_real_assignment_failure_counts(self):
        for code,output,accept in ((2,probe.DENIED,True),(124,probe.DENIED,False),
                                   (2,"Ошибка базы",False),(0,probe.DENIED,False)):
            result = subprocess.CompletedProcess([],code,(output+"\n").encode())
            with self.subTest(code=code,output=output), patch.object(probe.subprocess,"run",return_value=result) as run, \
                    patch.dict(os.environ,BITRIX_ACCEPT_LICENSE="1",MAKEFLAGS="-n",COMPOSE_PROJECT_NAME="original"):
                if accept:
                    probe.make(Path("/copy"),PROJECT,{"api":1234},"demo",True)
                else:
                    with self.assertRaises(RuntimeError):
                        probe.make(Path("/copy"),PROJECT,{"api":1234},"demo",True)
                args, kwargs = run.call_args
                self.assertEqual(args[0][-2:],["make","demo"])
                self.assertEqual(kwargs["env"]["LOGIN_PROJECT"],PROJECT)
                self.assertEqual(kwargs["env"]["LOGIN_API_PORT"],"1234")
                self.assertTrue({"MAKEFLAGS","BITRIX_ACCEPT_LICENSE","COMPOSE_PROJECT_NAME"}.isdisjoint(kwargs["env"]))
                self.assertGreater(kwargs["timeout"],0)

    def test_sequence_and_false_positives(self):
        # Подменяем только границы со стендом; порядок, ожидаемые коды и проверки набора настоящие.
        for fault in ("none","initial-extra","source-extra","foreign-file","second-lost","regrant"):
            with self.subTest(fault=fault), tempfile.TemporaryDirectory() as temp:
                root = Path(temp)
                creds = [root/name for name in ("organizer","admin")]
                for path in creds:
                    path.write_text('{"email":"'+path.name+'"}')
                assigned = {probe.REQUIRED}
                if fault == "initial-extra":
                    assigned.add("extra")
                calls = []
                def docker(*args,data=None):
                    if args == ("context","show"):
                        return "default"
                    if "REVIEW_ACTION=assigned" in args:
                        return json.dumps(sorted(assigned | ({"extra"} if fault == "source-extra" else set())))
                    if "REVIEW_ACTION=create" in args:
                        assigned.add(next(x.split("=")[1] for x in args if x.startswith("REVIEW_EVENT=")))
                        return "8:7"
                    if "REVIEW_ACTION=revoke" in args:
                        assigned.remove(probe.REQUIRED)
                        return ""
                    return "7" if probe.REQUIRED in assigned else ""
                def http(port,method,path,token=None,body=None,raw=False):
                    if "/bitrix/" in path:
                        return 200,b""
                    if path.endswith("sessions/token"):
                        return 200,{"access_token":body["email"]}
                    if path.endswith("organizer/events"):
                        return 200,{"events":[{"id":i} for i in assigned]}
                    event = path.split("/")[5]
                    if token != "admin" and event not in assigned:
                        if fault == "foreign-file" and event == probe.FOREIGN and path.endswith("/file"):
                            return 200,b"file"
                        return 403,b""
                    return (202,{"id":"job"}) if method == "POST" else (200,b"\xef\xbb\xbfheader")
                def make(root,project,ports,target,negative=False):
                    calls.append((target,negative))
                    if fault == "second-lost":
                        assigned.intersection_update({probe.REQUIRED})
                    if fault == "regrant" and negative:
                        assigned.add(probe.REQUIRED)
                with patch.object(probe,"directory",return_value=root), patch.object(probe,"docker",docker), \
                        patch.object(probe,"check_copy",return_value=("cms",{"api":1,"cms":2},creds)), \
                        patch.object(probe,"http",http), patch.object(probe,"make",make):
                    if fault == "none":
                        probe.run(root,PROJECT)
                        self.assertEqual(calls,[("demo",False),("demo-check-revoke",False),("demo",True)])
                    else:
                        with self.assertRaises(RuntimeError):
                            probe.run(root,PROJECT)
                        if fault in ("initial-extra","source-extra","foreign-file"):
                            self.assertEqual(calls,[])
