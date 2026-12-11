#!/usr/bin/env python3
"""Run doc-vault.sh against a fake HTTP API with real sh, curl and jq."""

import json
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import shutil
import stat
import subprocess
import tempfile
import threading
import unittest
from urllib.parse import quote


SCRIPT = Path(__file__).resolve().parents[1] / "doc-vault.sh"
TOKEN = "dv_secret-token-0123456789"

ARTIFACT = {
    "id": "art1",
    "title": "Report",
    "ownerEmail": "me@example.com",
    "currentVersion": 2,
    "versionCount": 2,
    "format": "pdf",
    "size": 12,
    "publicSlug": None,
    "publicUrl": None,
    "appUrl": "https://vault.example.com/a/art1",
    "createdAt": "2026-12-11T00:00:00Z",
    "updatedAt": "2026-12-11T01:00:00Z",
}
VERSIONS = {
    "versions": [
        {"id": "v2", "number": 2, "format": "pdf", "filename": "Báo cáo v2.pdf", "mime": "application/pdf",
         "size": 12, "sha256": "bb", "note": None, "createdBy": "me@example.com", "createdAt": "2026-12-11T01:00:00Z"},
        {"id": "v1", "number": 1, "format": "pdf", "filename": "../../evil name.pdf", "mime": "application/pdf",
         "size": 10, "sha256": "aa", "note": "first", "createdBy": "me@example.com", "createdAt": "2026-12-11T00:00:00Z"},
    ]
}
BINARY = bytes(range(256)) * 40 + b"\r\n\x00tail\n"


class FakeVault:
    """A recording HTTP server; `routes` maps (method, path-with-query) to (status, body, content type)."""

    def __init__(self):
        self.routes = {}
        self.requests = []
        outer = self

        class Handler(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def handle_any(self):
                length = int(self.headers.get("Content-Length") or 0)
                body = self.rfile.read(length) if length else b""
                outer.requests.append({
                    "method": self.command,
                    "path": self.path,
                    "headers": {key.lower(): value for key, value in self.headers.items()},
                    "body": body,
                })
                status, payload, ctype = outer.routes.get(
                    (self.command, self.path),
                    (404, json.dumps({"error": {"code": "not_found", "message": "No such route"}}).encode(),
                     "application/json"),
                )
                self.send_response(status)
                if status != 204:
                    self.send_header("Content-Type", ctype)
                self.send_header("Content-Length", str(len(payload) if status != 204 else 0))
                self.end_headers()
                if status != 204:
                    self.wfile.write(payload)

            do_GET = do_POST = do_PUT = do_DELETE = handle_any

            def log_message(self, *args):
                pass

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.url = f"http://127.0.0.1:{self.server.server_address[1]}"
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()

    def json(self, method, path, payload, status=200):
        self.routes[(method, path)] = (status, json.dumps(payload).encode(), "application/json")

    def raw(self, method, path, payload, status=200, ctype="application/octet-stream"):
        self.routes[(method, path)] = (status, payload, ctype)

    def close(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join()


SHIM = """#!/bin/sh
for arg in "$@"; do printf '%s\\n' "$arg" >> "$CURL_ARGV_LOG"; done
exec "$REAL_CURL" "$@"
"""


@unittest.skipUnless(shutil.which("jq") and shutil.which("curl"), "jq and curl are required by doc-vault.sh")
class DocVaultCliTests(unittest.TestCase):
    def setUp(self):
        self.vault = FakeVault()
        self.addCleanup(self.vault.close)
        self.root = Path(tempfile.mkdtemp(prefix="doc-vault-test-"))
        self.addCleanup(shutil.rmtree, self.root, ignore_errors=True)
        self.home = self.root / "home"
        self.home.mkdir()
        self.tmp = self.root / "tmp"
        self.tmp.mkdir()
        self.work = self.root / "work"
        self.work.mkdir()
        shim_dir = self.root / "bin"
        shim_dir.mkdir()
        shim = shim_dir / "curl"
        shim.write_text(SHIM)
        shim.chmod(0o755)
        self.argv_log = self.root / "curl-argv.log"
        self.env = {
            key: value for key, value in os.environ.items()
            if not key.startswith(("DOC_VAULT_", "XDG_"))
        }
        self.env.update(
            HOME=str(self.home),
            TMPDIR=str(self.tmp),
            PATH=f"{shim_dir}{os.pathsep}{os.environ['PATH']}",
            REAL_CURL=shutil.which("curl"),
            CURL_ARGV_LOG=str(self.argv_log),
            DOC_VAULT_URL=self.vault.url,
            DOC_VAULT_TOKEN=TOKEN,
        )
        self.vault.json("GET", "/api/me", {"email": "me@example.com", "name": "Me", "picture": "", "canUpload": True})

    def run_cli(self, *args, stdin="", env=None, cwd=None):
        return subprocess.run(
            [str(SCRIPT), *args],
            input=stdin,
            capture_output=True,
            text=True,
            env=env or self.env,
            cwd=cwd or self.work,
            timeout=60,
        )

    def ok(self, *args, **kwargs):
        result = self.run_cli(*args, **kwargs)
        self.assertEqual(result.returncode, 0, result.stderr)
        return result

    def last_request(self):
        return self.vault.requests[-1]

    def api_requests(self):
        return [r for r in self.vault.requests if r["path"].startswith("/api/")]

    # ---------------------------------------------------------------- config and auth

    def test_whoami_sends_bearer_token_and_pretty_prints_json(self):
        result = self.ok("whoami")
        request = self.last_request()
        self.assertEqual((request["method"], request["path"]), ("GET", "/api/me"))
        self.assertEqual(request["headers"]["authorization"], f"Bearer {TOKEN}")
        self.assertEqual(json.loads(result.stdout)["email"], "me@example.com")
        self.assertIn('\n  "email"', result.stdout)

    def test_login_saves_private_config_and_later_commands_use_it(self):
        xdg = self.root / "xdg"
        self.env.pop("DOC_VAULT_URL")
        self.env.pop("DOC_VAULT_TOKEN")
        self.env["XDG_CONFIG_HOME"] = str(xdg)
        result = self.ok("login", "--url", self.vault.url + "/", stdin=f"  {TOKEN}\n")
        self.assertEqual(json.loads(result.stdout)["email"], "me@example.com")
        self.assertIn("Logged in", result.stderr)
        self.assertNotIn(TOKEN, result.stdout + result.stderr)
        config = xdg / "doc-vault" / "config"
        self.assertEqual(stat.S_IMODE(config.stat().st_mode), 0o600)
        self.assertEqual(json.loads(config.read_text()), {"url": self.vault.url, "token": TOKEN})
        self.assertEqual(self.last_request()["headers"]["authorization"], f"Bearer {TOKEN}")

        self.vault.requests.clear()
        self.ok("whoami")
        self.assertEqual(self.last_request()["headers"]["authorization"], f"Bearer {TOKEN}")

    def test_login_defaults_to_home_config_and_tightens_existing_permissions(self):
        self.env.pop("DOC_VAULT_URL")
        self.env.pop("DOC_VAULT_TOKEN")
        config = self.home / ".config" / "doc-vault" / "config"
        config.parent.mkdir(parents=True)
        config.write_text("{}")
        config.chmod(0o644)
        self.ok("login", "--url", self.vault.url, stdin=TOKEN)
        self.assertEqual(stat.S_IMODE(config.stat().st_mode), 0o600)
        self.assertEqual(json.loads(config.read_text())["token"], TOKEN)

    def test_login_with_rejected_token_writes_nothing(self):
        self.env.pop("DOC_VAULT_TOKEN")
        self.vault.json("GET", "/api/me", {"error": {"code": "unauthorized", "message": "Invalid token"}}, 401)
        result = self.run_cli("login", "--url", self.vault.url, stdin="wrong\n")
        self.assertEqual(result.returncode, 1)
        self.assertIn("Invalid token", result.stderr)
        self.assertFalse((self.home / ".config" / "doc-vault").exists())

    def test_login_needs_url_and_a_token(self):
        self.env.pop("DOC_VAULT_URL")
        self.assertEqual(self.run_cli("login", stdin=TOKEN).returncode, 2)
        self.assertEqual(self.run_cli("login", "--url", self.vault.url, stdin="").returncode, 1)

    def test_environment_overrides_config_file(self):
        config = self.home / ".config" / "doc-vault" / "config"
        config.parent.mkdir(parents=True)
        config.write_text(json.dumps({"url": "http://127.0.0.1:1", "token": "from-config"}))
        self.ok("whoami")
        self.assertEqual(self.last_request()["headers"]["authorization"], f"Bearer {TOKEN}")

    def test_missing_credentials_and_unsafe_urls_fail_before_any_request(self):
        no_config = {k: v for k, v in self.env.items() if not k.startswith("DOC_VAULT_")}
        result = self.run_cli("whoami", env=no_config)
        self.assertEqual(result.returncode, 1)
        self.assertIn("login", result.stderr)
        for url in ("http://vault.example.com", "ftp://vault.example.com", "vault.example.com"):
            result = self.run_cli("whoami", env={**self.env, "DOC_VAULT_URL": url})
            self.assertEqual(result.returncode, 1, url)
            self.assertIn("https://", result.stderr)
        self.assertEqual(self.vault.requests, [])

    def test_plain_http_is_limited_to_loopback_hosts_without_credentials(self):
        port = self.vault.url.rsplit(":", 1)[1]
        accepted = f"http://vault.localhost:{port}"
        # Whether *.localhost resolves depends on the system; only the URL guard is under test here.
        result = self.run_cli("whoami", env={**self.env, "DOC_VAULT_URL": accepted})
        self.assertNotIn("https://", result.stderr)
        accepted_requests = len(self.vault.requests)
        for url in (f"http://localhost:{port}@evil.example.com/", f"http://user:pw@127.0.0.1:{port}",
                    "http://evil.example.com?.localhost", "http://evil.example.com#.localhost",
                    "http://evil.example.com\\.localhost", "http://localhost.evil.example.com",
                    "https://user@vault.example.com"):
            result = self.run_cli("whoami", env={**self.env, "DOC_VAULT_URL": url})
            self.assertEqual(result.returncode, 1, url)
            self.assertRegex(result.stderr, "https://|credentials|backslashes", url)
        self.assertEqual(len(self.vault.requests), accepted_requests)

    # ---------------------------------------------------------------- publish

    def test_publish_sends_raw_bytes_and_encoded_headers(self):
        self.vault.json("POST", "/api/artifacts", {"artifact": ARTIFACT, "version": VERSIONS["versions"][1]}, 201)
        source = self.work / "Báo cáo #1 (final).pdf"
        source.write_bytes(BINARY)
        result = self.ok("publish", str(source), "--title", "Báo cáo / Q4", "--note", "tóm tắt: 100% & more")
        request = self.last_request()
        self.assertEqual((request["method"], request["path"]), ("POST", "/api/artifacts"))
        self.assertEqual(request["body"], BINARY)
        headers = request["headers"]
        self.assertEqual(headers["authorization"], f"Bearer {TOKEN}")
        self.assertEqual(headers["content-type"], "application/pdf")
        self.assertEqual(headers["x-filename"], quote("Báo cáo #1 (final).pdf", safe=""))
        self.assertEqual(headers["x-title"], quote("Báo cáo / Q4", safe=""))
        self.assertEqual(headers["x-note"], quote("tóm tắt: 100% & more", safe=""))
        self.assertEqual(json.loads(result.stdout)["artifact"]["id"], "art1")

    def test_publish_with_id_uploads_a_new_version_without_optional_headers(self):
        self.vault.json("POST", "/api/artifacts/art1/versions", {"artifact": ARTIFACT, "version": VERSIONS["versions"][0]}, 201)
        source = self.work / "notes.md"
        source.write_bytes(b"# hi\n")
        self.ok("publish", str(source), "--id", "art1")
        request = self.last_request()
        self.assertEqual(request["path"], "/api/artifacts/art1/versions")
        self.assertEqual(request["body"], b"# hi\n")
        self.assertEqual(request["headers"]["content-type"], "text/markdown")
        self.assertNotIn("x-title", request["headers"])
        self.assertNotIn("x-note", request["headers"])

    def test_publish_content_types_by_extension(self):
        self.vault.json("POST", "/api/artifacts", {"artifact": ARTIFACT, "version": {}}, 201)
        expected = {
            "a.EPUB": "application/epub+zip", "a.html": "text/html", "a.htm": "text/html",
            "a.txt": "text/plain", "a.png": "image/png", "a.jpeg": "image/jpeg", "a.svg": "image/svg+xml",
            "a.bin": "application/octet-stream", "noext": "application/octet-stream",
            "pdf": "application/octet-stream",
        }
        for name, mime in expected.items():
            (self.work / name).write_bytes(b"x")
            self.ok("publish", name)
            self.assertEqual(self.last_request()["headers"]["content-type"], mime, name)

    def test_publish_rejects_bad_input_without_sending_anything(self):
        self.assertEqual(self.run_cli("publish", "missing.pdf").returncode, 1)
        (self.work / "a.pdf").write_bytes(b"x")
        self.assertEqual(self.run_cli("publish", "a.pdf", "--id", "../x").returncode, 2)
        self.assertEqual(self.run_cli("publish", "a.pdf", "--title").returncode, 2)
        self.assertEqual(self.run_cli("publish", "a.pdf", "--bogus", "1").returncode, 2)
        self.assertEqual(self.run_cli("publish").returncode, 2)
        self.assertEqual(self.api_requests(), [])

    # ---------------------------------------------------------------- read commands

    def test_ls_and_shared(self):
        self.vault.json("GET", "/api/artifacts", {"artifacts": [ARTIFACT]})
        self.vault.json("GET", "/api/artifacts?shared=1", {"artifacts": []})
        self.assertEqual(json.loads(self.ok("ls").stdout)["artifacts"][0]["id"], "art1")
        self.assertEqual(json.loads(self.ok("ls", "--shared").stdout), {"artifacts": []})
        self.assertEqual(self.run_cli("ls", "--bogus").returncode, 2)

    def test_versions_and_restore(self):
        self.vault.json("GET", "/api/artifacts/art1/versions", VERSIONS)
        self.vault.json("POST", "/api/artifacts/art1/versions/1/restore", {"artifact": ARTIFACT, "version": VERSIONS["versions"][1]}, 201)
        self.assertEqual(len(json.loads(self.ok("versions", "art1").stdout)["versions"]), 2)
        self.ok("restore", "art1", "1")
        self.assertEqual(self.last_request()["method"], "POST")
        self.assertEqual(self.last_request()["headers"]["content-length"], "0")
        self.assertEqual(self.run_cli("restore", "art1", "x").returncode, 2)
        self.assertEqual(self.run_cli("restore", "art1").returncode, 2)

    def test_url_prints_the_app_url_as_a_plain_line(self):
        self.vault.json("GET", "/api/artifacts/art1", {"artifact": ARTIFACT, "currentVersion": VERSIONS["versions"][0], "role": "owner"})
        self.assertEqual(self.ok("url", "art1").stdout, "https://vault.example.com/a/art1\n")

    # ---------------------------------------------------------------- delete

    def test_rm_requires_yes_and_deletes_artifact_or_version(self):
        self.vault.raw("DELETE", "/api/artifacts/art1", b"", 204)
        self.vault.raw("DELETE", "/api/artifacts/art1/versions/2", b"", 204)
        refused = self.run_cli("rm", "art1")
        self.assertEqual(refused.returncode, 2)
        self.assertIn("--yes", refused.stderr)
        self.assertEqual(self.run_cli("rm", "art1", "--version", "2").returncode, 2)
        self.assertEqual(self.api_requests(), [])

        self.assertEqual(json.loads(self.ok("rm", "art1", "--yes").stdout), {"ok": True})
        self.assertEqual((self.last_request()["method"], self.last_request()["path"]), ("DELETE", "/api/artifacts/art1"))
        self.ok("rm", "art1", "--version", "2", "--yes")
        self.assertEqual(self.last_request()["path"], "/api/artifacts/art1/versions/2")
        self.assertEqual(self.run_cli("rm", "art1", "--version", "two", "--yes").returncode, 2)

    # ---------------------------------------------------------------- sharing

    def test_share_public_add_and_remove(self):
        self.vault.json("PUT", "/api/artifacts/art1/public", {"artifact": ARTIFACT})
        self.vault.json("POST", "/api/artifacts/art1/shares", {"shares": ["a+b@example.com"]})
        self.vault.json("DELETE", "/api/artifacts/art1/shares/a%2Bb%40example.com", {"shares": []})

        self.ok("share", "art1", "--public", "on")
        request = self.last_request()
        self.assertEqual((request["method"], json.loads(request["body"])), ("PUT", {"enabled": True}))
        self.assertEqual(request["headers"]["content-type"], "application/json")
        self.ok("share", "art1", "--public", "off")
        self.assertEqual(json.loads(self.last_request()["body"]), {"enabled": False})

        self.assertEqual(json.loads(self.ok("share", "art1", "--add", "a+b@example.com").stdout), {"shares": ["a+b@example.com"]})
        self.assertEqual(json.loads(self.last_request()["body"]), {"email": "a+b@example.com"})
        self.assertEqual(json.loads(self.ok("share", "art1", "--remove", "a+b@example.com").stdout), {"shares": []})
        self.assertEqual(self.last_request()["method"], "DELETE")

    def test_share_rejects_bad_usage(self):
        for args in (["art1"], ["art1", "--public", "maybe"], ["art1", "--add"],
                     ["art1", "--add", "a@b.c", "--public", "on"], ["bad/id", "--public", "on"]):
            self.assertEqual(self.run_cli("share", *args).returncode, 2, args)
        self.assertEqual(self.api_requests(), [])

    # ---------------------------------------------------------------- download

    def stage_download(self, query, content=BINARY):
        signed = f"{self.vault.url}/content/art1?sig=abc"
        self.vault.json("GET", f"/api/artifacts/art1/content-url?{query}", {"url": signed, "expiresAt": "2026-12-11T02:00:00Z"})
        self.vault.raw("GET", "/content/art1?sig=abc", content)

    def test_get_downloads_newest_version_with_a_safe_filename_and_no_token_on_the_content_origin(self):
        self.vault.json("GET", "/api/artifacts/art1/versions", VERSIONS)
        self.stage_download("download=1")
        result = self.ok("get", "art1")
        self.assertEqual(result.stdout, "Báo cáo v2.pdf\n")
        self.assertEqual((self.work / "Báo cáo v2.pdf").read_bytes(), BINARY)
        content_request = self.last_request()
        self.assertEqual(content_request["path"], "/content/art1?sig=abc")
        self.assertNotIn("authorization", content_request["headers"])

        refused = self.run_cli("get", "art1")
        self.assertEqual(refused.returncode, 1)
        self.assertIn("already exists", refused.stderr)

    def test_get_specific_version_strips_directories_from_the_server_filename(self):
        self.vault.json("GET", "/api/artifacts/art1/versions", VERSIONS)
        self.stage_download("download=1&v=1")
        result = self.ok("get", "art1", "--version", "1")
        self.assertEqual(result.stdout, "evil name.pdf\n")
        self.assertEqual((self.work / "evil name.pdf").read_bytes(), BINARY)
        self.assertFalse((self.root / "evil name.pdf").exists())

    def test_get_with_output_path_skips_the_version_lookup_and_overwrites(self):
        self.stage_download("download=1")
        target = self.work / "out.bin"
        target.write_bytes(b"old")
        result = self.ok("get", "art1", "-o", str(target))
        self.assertEqual(result.stdout, f"{target}\n")
        self.assertEqual(target.read_bytes(), BINARY)
        self.assertNotIn("/api/artifacts/art1/versions", [r["path"] for r in self.vault.requests])

    def test_get_refuses_a_directory_and_handles_dash_filenames(self):
        self.stage_download("download=1")
        (self.work / "dir").mkdir()
        result = self.run_cli("get", "art1", "-o", "dir")
        self.assertEqual(result.returncode, 1)
        self.assertIn("directory", result.stderr)
        self.assertEqual(list((self.work / "dir").iterdir()), [])

        versions = json.loads(json.dumps(VERSIONS))
        versions["versions"][0]["filename"] = "-rf.pdf"
        self.vault.json("GET", "/api/artifacts/art1/versions", versions)
        result = self.ok("get", "art1")
        self.assertEqual(result.stdout, "-rf.pdf\n")
        self.assertEqual((self.work / "-rf.pdf").read_bytes(), BINARY)

    def test_get_failures(self):
        self.vault.json("GET", "/api/artifacts/art1/versions", VERSIONS)
        self.assertEqual(self.run_cli("get", "art1", "--version", "9").returncode, 1)

        self.stage_download("download=1", content=b"")
        self.vault.raw("GET", "/content/art1?sig=abc", b"expired", 403, "text/plain")
        result = self.run_cli("get", "art1", "-o", "out.bin")
        self.assertEqual(result.returncode, 1)
        self.assertIn("HTTP 403", result.stderr)
        self.assertFalse((self.work / "out.bin").exists())

        self.vault.json("GET", "/api/artifacts/art1/content-url?download=1", {"url": "javascript:alert(1)", "expiresAt": ""})
        self.assertEqual(self.run_cli("get", "art1", "-o", "out.bin").returncode, 1)

    # ---------------------------------------------------------------- errors

    def test_server_error_message_goes_to_stderr_with_exit_1(self):
        self.vault.json("GET", "/api/artifacts/art1/versions",
                        {"error": {"code": "forbidden", "message": "You cannot see this"}}, 403)
        result = self.run_cli("versions", "art1")
        self.assertEqual(result.returncode, 1)
        self.assertEqual(result.stdout, "")
        self.assertIn("You cannot see this", result.stderr)
        self.assertIn("forbidden", result.stderr)

    def test_non_json_error_and_unreachable_server_exit_1(self):
        self.vault.raw("GET", "/api/artifacts", b"<html>boom</html>", 502, "text/html")
        result = self.run_cli("ls")
        self.assertEqual(result.returncode, 1)
        self.assertIn("HTTP 502", result.stderr)

        self.vault.raw("GET", "/api/artifacts", b"<html>not the api</html>", 200, "text/html")
        self.assertEqual(self.run_cli("ls").returncode, 1)

        dead = FakeVault()
        dead.close()
        result = self.run_cli("whoami", env={**self.env, "DOC_VAULT_URL": dead.url})
        self.assertEqual(result.returncode, 1)
        self.assertIn("failed", result.stderr)

    def test_usage_errors_exit_2(self):
        self.assertEqual(self.run_cli().returncode, 2)
        self.assertEqual(self.run_cli("nope").returncode, 2)
        self.assertEqual(self.run_cli("versions").returncode, 2)
        self.assertEqual(self.run_cli("versions", "a/b").returncode, 2)
        self.assertEqual(self.run_cli("whoami", "extra").returncode, 2)
        self.assertEqual(self.vault.requests, [])

    # ---------------------------------------------------------------- secrets and cleanup

    def test_token_never_appears_in_curl_arguments_and_temp_files_are_removed(self):
        self.vault.json("POST", "/api/artifacts", {"artifact": ARTIFACT, "version": {}}, 201)
        self.vault.json("GET", "/api/artifacts", {"artifacts": []})
        self.vault.json("GET", "/api/artifacts/art1/versions", VERSIONS)
        self.vault.json("GET", "/api/artifacts/art1", {"artifact": ARTIFACT})
        self.vault.json("PUT", "/api/artifacts/art1/public", {"artifact": ARTIFACT})
        self.vault.raw("DELETE", "/api/artifacts/art1", b"", 204)
        self.stage_download("download=1")
        (self.work / "a.md").write_bytes(b"x")
        for args in (["whoami"], ["publish", "a.md", "--title", "T"], ["ls"], ["versions", "art1"], ["url", "art1"],
                     ["share", "art1", "--public", "on"], ["rm", "art1", "--yes"], ["get", "art1", "-o", "o.bin"],
                     ["versions", "missing"]):
            self.run_cli(*args)
        self.env.pop("DOC_VAULT_TOKEN")
        self.env["XDG_CONFIG_HOME"] = str(self.root / "xdg")
        self.ok("login", "--url", self.vault.url, stdin=TOKEN)

        argv = self.argv_log.read_text()
        self.assertGreater(len(argv), 100, "the curl shim must have recorded the invocations")
        self.assertIn("-H", argv)
        self.assertNotIn(TOKEN, argv)
        self.assertNotIn("Bearer", argv)
        self.assertEqual(list(self.tmp.iterdir()), [])
        self.assertTrue(all(r["headers"].get("authorization") == f"Bearer {TOKEN}"
                            for r in self.api_requests()))


if __name__ == "__main__":
    unittest.main()
