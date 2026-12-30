import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tarfile
import tempfile
import unittest
from unittest.mock import patch
import zipfile

if __package__:
    from . import release
else:
    import release


class ReleaseTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        for name in release.REQUIRED:
            self.write(name, "example")
        self.write("empty.workspace-grid", '{"version":1,"slots":[null,null,null],"splits":{}}')
        self.write("orca-plugin.json", json.dumps({"version": "1.0.2", "id": "workspace-grid"}))

    def write(self, name, data):
        path = self.root / name
        path.parent.mkdir(exist_ok=True, parents=True)
        path.write_text(data, encoding="utf-8")
        return path

    def test_cli_only_checks_sources_with_or_without_flag(self):
        script = self.write("tools/release.py", Path(release.__file__).read_text(encoding="utf-8"))
        self.write("worker/extra.mjs", "export const answer=42")
        self.write("docs/intro.md", "처음 시작하기")
        before = set(self.root.rglob("*"))
        for args in (["--check"], []):
            with self.subTest(args=args):
                output = subprocess.check_output([sys.executable, "-B", str(script), *args], text=True)
                self.assertIn("1.0.2", output)
                self.assertEqual(set(self.root.rglob("*")), before)

    def test_release_tag_must_match_manifest(self):
        for tag in ("v1.0.2", "1.0.2"):
            self.assertEqual(release.check(self.root, tag), "1.0.2")
        for tag in ("v1.0.3", "v1.0.2-rc.1", "main"):
            with self.subTest(tag=tag), self.assertRaisesRegex(ValueError, "does not match"):
                release.check(self.root, tag)

    def test_git_keeps_manifest_but_downloads_omit_it(self):
        # Use a disposable index so this also checks uncommitted attribute changes.
        env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
        env.update(GIT_CONFIG_NOSYSTEM="1", GIT_CONFIG_GLOBAL=os.devnull)

        def git(*args):
            return subprocess.check_output(["git", *args], cwd=self.root, env=env)

        self.write(".gitattributes", (release.ROOT / ".gitattributes").read_text(encoding="utf-8"))
        git("init", "-q")
        git("add", ".gitattributes", "README.md", "orca-plugin.json")
        tree = git("write-tree").decode().strip()
        manifest = json.loads(git("cat-file", "blob", tree + ":orca-plugin.json"))
        self.assertEqual(manifest["id"], "workspace-grid")
        with zipfile.ZipFile(io.BytesIO(git("archive", "--format=zip", tree))) as archive:
            self.assertIn("README.md", archive.namelist())
            self.assertNotIn("orca-plugin.json", archive.namelist())
        with tarfile.open(fileobj=io.BytesIO(git("archive", "--format=tar", tree))) as archive:
            self.assertIn("README.md", archive.getnames())
            self.assertNotIn("orca-plugin.json", archive.getnames())

    def test_reject_untracked_plugin_source(self):
        (self.root / ".git").mkdir()
        self.write("editor/extra.ts", "export const answer=42")
        with patch.object(release, "check_index", return_value=release.REQUIRED):
            with self.assertRaisesRegex(ValueError, "editor/extra.ts"):
                release.check(self.root)

    def test_invalid_name_template_or_missing_source(self):
        for name, contents in [
            ("orca-plugin.json", '{"id":"workspace-grid","version":"../../outside"}'),
            ("empty.workspace-grid", '{"version":1,"slots":["sample_id"],"splits":{}}'),
            ("worker/main.mjs", None),
            ("worker/native-version.mjs", None),
            ("editor/native-picker.mjs", None),
            ("editor/native-picker-style.mjs", None),
            ("editor/native-picker.d.mts", None),
            ("editor/native-picker-style.d.mts", None),
            ("PICKER-NOTICES.txt", None),
            ("editor/entry.ts", None),
            ("editor/runtime.mjs", None),
            ("editor/native-file-links.mjs", None),
            ("editor/pdf-local.mjs", None),
            ("PDF-NOTICES.txt", None),
            ("worker/file-policy.mjs", None),
            ("worker/file-media.mjs", None),
        ]:
            with self.subTest(name=name):
                path = self.root / name
                before = path.read_bytes()
                if contents is None:
                    path.unlink()
                else:
                    path.write_text(contents)
                with self.assertRaises(ValueError):
                    release.check(self.root)
                path.write_bytes(before)

    def test_symlink_refusal(self):
        for source in ["worker/outside.mjs", "docs"]:
            with self.subTest(source=source):
                link = self.root / source
                link.symlink_to(self.root / "README.md" if source.endswith(".mjs") else self.root / "worker")
                with self.assertRaises(ValueError):
                    release.check(self.root)
                link.unlink()

    def test_leaks_fail_without_printing_the_value(self):
        for content in [
            "PUSHER_APP_SECRET=" + "x" * 20,
            "PUSHER_APP_SECRET: '" + "q" * 28 + "'",
            'pusher_secret = "' + "s" * 20 + '"',
            "/Users" + "/sampleperson/Desktop",
            "C:" + "\\Users\\sampleperson\\notes",
            "sk-" + "q" * 44,
            "orca://pair?code=" + "d" * 36,
            "Bearer " + "T" * 32,
            "-----BEGIN " + "OPENSSH PRIVATE KEY-----",
            "https://" + "name:password@host.invalid",
        ]:
            self.write("worker/extra.mjs", content)
            with self.assertRaises(ValueError) as rejected:
                release.check(self.root)
            self.assertNotIn(content, str(rejected.exception))
        self.assertFalse((self.root / "dist").exists())

    def test_reject_leak_in_staged_version_even_when_worktree_changed(self):
        (self.root / ".git").mkdir()
        self.write("tools/local.py", "safe")
        index = b"100644 " + b"a" * 40 + b" 0\ttools/local.py\0"
        with patch.object(release.subprocess, "check_output", side_effect=[index, b"sk-" + b"t" * 44]):
            with self.assertRaisesRegex(ValueError, "credential"):
                release.check(self.root)

    def test_reject_ignored_private_files_forced_into_index(self):
        (self.root / ".git").mkdir()
        self.write(".orca/private.json", "{}")
        index = b"100644 " + b"f" * 40 + b" 0\t.orca/private.json\0"
        with patch.object(release.subprocess, "check_output", return_value=index):
            with self.assertRaisesRegex(ValueError, "Private"):
                release.check(self.root)

    def test_realistic_fixtures_are_not_credentials(self):
        release.check_file("worker/example.test.mjs", b"/home" + b"/test/example /Users" + b"/example/fixture")
        release.check_file("worker/stream.mjs", b"orca://pair?code=" + b"$" + b"{token}")
        release.check_file("worker/auth.mjs", b"authToken: target.authToken")


if __name__ == "__main__":
    unittest.main()
