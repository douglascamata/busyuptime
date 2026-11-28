#!/usr/bin/env python3
"""Profile one Jira hold-OK refresh in an isolated app; restore Uptime afterward."""
import argparse, json, shutil, subprocess, time, socket, tempfile
from pathlib import Path
from urllib.request import Request, urlopen
from urllib.error import HTTPError

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--host", default="10.0.4.20")
parser.add_argument("--etag", action="store_true", help="Measure full history, then conditional reads after restart and in the same session")
args = parser.parse_args()
root = Path(__file__).resolve().parent.parent
temp_base = Path.home() / "code/tmp/uptime-optimize-25325b"
temp_base.mkdir(parents=True, exist_ok=True)
work = Path(tempfile.mkdtemp(prefix="profile-", dir=temp_base))
app = "io.github.douglascamata.uptime"
probe = app + ".manual-probe"
base = f"http://{args.host}/api"


def patch(source, before, after):
    assert source.count(before) == 1, f"Profiler anchor changed: {before}"
    return source.replace(before, after)


def req(path, data=None, method=None):
    with urlopen(
        Request(
            base + path,
            data=data,
            method=method,
            headers={"Content-Type": "application/octet-stream"},
        ),
        timeout=30,
    ) as r:
        return json.load(r)


def storage(id):
    return "/storage/read?path=/ext/apps_data/jsrunner/" + id + ".localstorage.json"


def stop():
    try:
        req("/apps/quit", b"")
    except HTTPError as e:
        if e.code != 409:
            raise


work.mkdir(exist_ok=True)
shutil.copytree(root / "src", work / "src", dirs_exist_ok=True)
shutil.copy(root / "package.json", work / "package.json")
if not (work / "node_modules").exists():
    (work / "node_modules").symlink_to(root / "node_modules")
p = work / "src/appmeta/manifest.json"
m = json.loads(p.read_text())
m.update(id=probe, name="Jira manual probe")
p.write_text(json.dumps(m))
(work / "src/profile.ts").write_text("""
export const profile = {startedAt:0, requests:[] as any[], jobs:[] as any[], draws:[] as any[], errors:[] as string[]};
export async function profileFetch(url:string, options?:RequestInit) {
  const timing={url,startedAt:Date.now(),bytes:0,headersMs:0,readMs:0,decodeMs:0,parseMs:0,yieldMs:0,yields:0,reads:0,cancelMs:0,totalMs:0,jsonMs:0,finalizeMs:0,decodedBytes:0,recordJsonMs:0,foldMs:0,status:0,conditional:!!options};
  profile.requests.push(timing);
  const response=await fetch(url,options);
  timing.headersMs=Date.now()-timing.startedAt; timing.status=response.status;
  return response;
}
""")
p = work / "src/transport.ts"
s = 'import { profile, profileFetch } from "./profile.ts";\n' + p.read_text()
s = patch(s, 'await fetch(source)', 'await profileFetch(source)')
s = patch(s, 'await fetch(url, etag', 'await profileFetch(url, etag')
s = patch(s, '    return { unchanged: true, etag };',
    '    const timing=profile.requests[profile.requests.length-1];\n    timing.totalMs=Date.now()-timing.startedAt;\n    return { unchanged: true, etag };')
s = patch(s, '  const reader = response.body!.getReader();',
    '  const timing=profile.requests[profile.requests.length-1];\n  const startedAt=timing.startedAt;\n  const reader = response.body!.getReader();')
s = patch(
    s,
    "      const chunk = await reader.read();",
    """      const readAt=Date.now();
      const chunk = await reader.read();
      timing.readMs+=Date.now()-readAt; timing.reads++;""",
)
s = patch(
    s,
    "        if (push(chunk.value.subarray(offset, offset + 2048))) return true;",
    """        const parseAt=Date.now();
        const done=push(chunk.value.subarray(offset,offset+2048));
        timing.parseMs+=Date.now()-parseAt;
        if(done)return true;""",
)
s = patch(
    s,
    "export const byteText = (bytes: Uint8Array): string => String.fromCharCode.apply(null, bytes as unknown as number[]);",
    """export function byteText(bytes: Uint8Array): string {
  const start=Date.now();
  const text=String.fromCharCode.apply(null,bytes as unknown as number[]);
  const timing=profile.requests[profile.requests.length-1];
  timing.decodeMs+=Date.now()-start; timing.decodedBytes+=bytes.length;
  return text;
}""",
)
s = patch(
    s,
    "          await new Promise(resolve => setTimeout(resolve, 1));",
    """          const yieldStart=Date.now();
          await new Promise(resolve => setTimeout(resolve, 1));
          timing.yieldMs+=Date.now()-yieldStart;timing.yields++;""",
)
s = patch(
    s,
    "  } finally { await reader.cancel(); }",
    """  } finally {
    const cancelAt=Date.now(); await reader.cancel(); timing.cancelMs=Date.now()-cancelAt;
    timing.bytes=received; timing.totalMs=Date.now()-startedAt;
  }""",
)
s = patch(
    s,
    "  return JSON.parse(text);",
    """  const parseAt=Date.now(); const result=JSON.parse(text);
  profile.requests[profile.requests.length-1].jsonMs=Date.now()-parseAt;
  return result;""",
)
p.write_text(s)
p = work / "src/incidents.ts"
s = 'import { profile } from "./profile.ts";\n' + p.read_text()
s = patch(
    s, "    parser.finish();", "    const finalizeAt=Date.now();\n    parser.finish();"
)
s = patch(
    s,
    "    return { incidents, history };",
    "    profile.requests[profile.requests.length-1].finalizeMs=Date.now()-finalizeAt;\n    return { incidents, history };",
)
s = patch(
    s,
    "            accept(JSON.parse(pending));",
    """            const timing=profile.requests[profile.requests.length-1];
            let t=Date.now();const item=JSON.parse(pending);timing.recordJsonMs+=Date.now()-t;
            t=Date.now();accept(item);timing.foldMs+=Date.now()-t;""",
)
p.write_text(s)
settings = req("/apps/settings?app_id=" + app)["values"]
assert (
    settings.get("providers", {}).get("jira", {}).get("enabled", True)
), "Enable Jira before profiling"
p = work / "src/main.ts"
s = 'import { profile } from "./profile.ts";\n' + p.read_text()
s = patch(s, "    drawing = true;", "    drawing = true;\n    const drawAt=Date.now();")
s = patch(
    s,
    "        previous = next;",
    """        previous = next;
        if(profile.startedAt) {
          profile.draws.push({atMs:Date.now()-profile.startedAt,ms:Date.now()-drawAt,refresh:!!checking,changed:changed.length});
          localStorage.setItem("profile",JSON.stringify(profile));
        }""",
)
s = patch(
    s,
    "      const provider = state.provider;",
    "      const provider = state.provider;\n      const jobAt=Date.now();\n      let dataAt=jobAt; let savedAt=jobAt;",
)
s = patch(
    s,
    "        const checkedAt = Date.now();",
    "        dataAt=Date.now();\n        const checkedAt = Date.now();",
)
s = patch(
    s, "        save(state);", "        savedAt=Date.now();\n        save(state);"
)
s = patch(
    s,
    '        report(provider.name + ": " + String(error));',
    '        profile.errors.push(String(error));\n        report(provider.name + ": " + String(error));',
)
s = patch(
    s,
    "      if (live) state.due =",
    """      if(profile.startedAt) {
        profile.jobs.push({live:!!live,totalMs:Date.now()-jobAt,dataMs:dataAt-jobAt,applyMs:savedAt-dataAt,saveMs:Date.now()-savedAt,atMs:Date.now()-profile.startedAt});
        localStorage.setItem("profile",JSON.stringify(profile));
      }
      if (live) state.due =""",
)
s = patch(
    s,
    '    if (event.key === "encoder") {',
    """    if(event.key==="ok" && event.action==="long") {
      profile.startedAt=Date.now(); profile.requests=[]; profile.jobs=[]; profile.draws=[];
    }
    if (event.key === "encoder") {""",
)
s = patch(
    s,
    '    showName = settings.provider_display === "name";',
    "    settings="
    + json.dumps(settings)
    + ';\n    showName = settings.provider_display === "name";',
)
s = patch(
    s,
    "    details = demo;",
    """    states.forEach(s=>{s.due=Date.now()+3600000;s.historyDue=Date.now()+3600000;});
    selected=states.findIndex(s=>s.provider.id==="jira");
    details = true;""",
)
p.write_text(s)
subprocess.run(
    [str(root / "node_modules/.bin/busy-cli"), "build"],
    cwd=work,
    check=True,
)
stop()
saved = req(storage(app))
assert "demo-v1" not in saved["data"], "Disable demo before profiling"
boot = req("/status/system")["boot_time"]
installed = False
try:
    try:
        staged = req("/apps/stage", (work / f"dist/{probe}.tgz").read_bytes())
    except TimeoutError:
        boot = req("/status/system")["boot_time"]
        staged = req("/apps/stage", (work / f"dist/{probe}.tgz").read_bytes())
    req("/apps/install?install_key=" + str(staged["install_key"]), b"")
    installed = True
    probe_saved = json.loads(json.dumps(saved))
    if args.etag:
        history = json.loads(probe_saved["data"]["jira-history-v1"])
        history.pop("etag", None)
        probe_saved["data"]["jira-history-v1"] = json.dumps(history)
    req(
        "/storage/write?path=/ext/apps_data/jsrunner/" + probe + ".localstorage.json",
        json.dumps(probe_saved).encode(),
    )
    results = []
    for run in range(3 if args.etag else 1):
        if run < 2:
            req("/apps/launch?app_id=" + probe, b"")
            time.sleep(3)
        with socket.create_connection((args.host, 23), timeout=3) as connection:
            connection.recv(8192)
            connection.sendall(b"input send InputKeyOk InputTypeLong\r")
            time.sleep(0.2)
        print("Long OK sent", flush=True)
        for i in range(36):
            time.sleep(5)
            data = req(storage(probe))["data"]
            result = json.loads(data.get("profile", "{}"))
            print(
                json.dumps(
                    {
                        "waitSeconds": 5 * (i + 1),
                        "jobs": result.get("jobs", []),
                        "requests": len(result.get("requests", [])),
                    }
                ),
                flush=True,
            )
            if len(result.get("jobs", [])) >= 2 and any(
                not d["refresh"] for d in result["draws"]
            ):
                break
        else:
            raise AssertionError("Manual refresh did not finish")
        assert not result["errors"], result["errors"]
        assert req("/status/system")["boot_time"] == boot, "Device restarted"
        result.update(boot_time=boot, rebooted=False, heapKiB=128)
        result["history"] = json.loads(data["jira-history-v1"])
        results.append(result)
        if args.etag:
            request = result["requests"][-1]
            assert request["status"] == (200 if run == 0 else 304), request
            assert request["conditional"] == (run > 0), request
            assert result["history"].get("etag"), "Validator was not saved"
            if run > 0:
                assert result["history"]["days"] == results[0]["history"]["days"]
                assert result["history"]["historyAt"] > results[0]["history"]["historyAt"]
            if run == 0:
                stop()
    output = "jira-etag-refresh-profile.json" if args.etag else "jira-optimized-refresh-profile.json"
    path = root / ".agents/screenshots" / output
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(results if args.etag else results[0], indent=2) + "\n")
    assert req(storage(app)) == saved, "Production cache changed"
    print(json.dumps(result, indent=2), flush=True)
finally:
    stop()
    req("/apps/launch?app_id=" + app, b"")
    if installed:
        req("/apps?app_id=" + probe, method="DELETE")
    shutil.rmtree(work)
