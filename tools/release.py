"""Check the Workspace Grid sources before tagging a GitHub release."""

import argparse
import hashlib
import json
from pathlib import Path
import re
import subprocess

ROOT = Path(__file__).resolve().parents[1]
REQUIRED = {
    "LICENSE", "README.md", "Geist-OFL.txt", "STREAM-NOTICES.txt",
    "grid.png", "tsconfig.json", "empty.workspace-grid", "orca-plugin.json",
    ".gitignore", ".gitattributes", "editor/main.ts", "editor/entry.ts", "editor/runtime.mjs", "editor/Geist-Variable.woff2",
    "editor/monaco-local.mjs", "editor/monaco-assets.mjs", "editor/monaco-local.d.mts",
    "editor/rich-local.mjs", "editor/rich-local.d.mts",
    "MONACO-NOTICES.txt", "RICH-NOTICES.txt", "PICKER-NOTICES.txt",
    "editor/native-picker.mjs", "editor/native-picker-style.mjs",
    "editor/native-picker.d.mts", "editor/native-picker-style.d.mts",
    "editor/native-commands.mjs", "editor/native-commands.d.mts", "worker/native-commands.mjs",
    "editor/native-file-links.mjs", "editor/native-file-links.d.mts",
    "editor/native-visual.mjs", "editor/native-visual.d.mts",
    "worker/file-policy.mjs", "worker/file-media.mjs", "worker/native-version.mjs",
    "editor/pdf-local.mjs", "editor/pdf-local.d.mts", "PDF-NOTICES.txt",
    "worker/entry.mjs", "editor/md-math.mjs", "editor/md-diagram.mjs", "MD-NOTICES.txt",
    "editor/md-math.d.mts", "editor/md-diagram.d.mts",
    "worker/main.mjs", "worker/stream-runtime.mjs", "worker/stream-text.mjs",
}
OPTIONAL = {"STREAMING.md", "SECURITY.md"}
FOLDERS = {"editor": {".ts", ".woff2"}, "worker": {".mjs"}, "docs": {".md", ".png"}}
PRIVATE_PATH = re.compile(
    rb"""(?i)(?:^|[\s"'=:(\[])(?:/Users/|/home/|[a-z]:[\\/]+Users[\\/]+)([\w.-]+)"""
)
SECRET = re.compile(
    rb"""(?i)-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----"""
    rb"""|(?:orca://pair(?:\?code=|#)|grid-local-v1:)[A-Za-z0-9_-]{12,}"""
    rb"""|(?:\bsk-|\bgh[pousr]_|\bgithub_pat_|\bxox[baprs]-)[A-Za-z0-9_-]{20,}"""
    rb"""|\bAKIA[A-Z0-9]{16}\b|https?://(?!a:b@example\.org\b)[^/\s:@]+:[^/\s@]+@"""
    rb"""|\bBearer\s+[A-Za-z0-9_.+/=-]{16,}"""
    rb"""|\bPUSHER(?:[_-]APP)?[_-]SECRET["']?\s*[:=]\s*["']?[\w./+=-]{16,}"""
    rb"""|(?:api[-_]?key|auth[-_]?token|device[-_]?token|password|client[-_]?secret)["']?\s*[:=]\s*["'][\w./+=-]{16,}"""
)


def check_file(name, data):
    parts = name.lower().split("/")
    leaf = parts[-1]
    if ("\\" in name or any(ord(c) < 32 for c in name)
            or any(p in {"", ".", "..", ".git", ".orca", "node_modules", "__pycache__", "dist"} for p in parts)
            or leaf in {".env", ".ds_store", ".npmrc", "auth.json", "orca-runtime.json", "id_rsa", "id_ed25519"}
            or leaf.startswith(".env.") or leaf.endswith((".pem", ".key", ".p12", ".db", ".sqlite"))
            or (leaf.endswith(".workspace-grid") and name != "empty.workspace-grid")):
        raise ValueError(f"Private or unsupported file: {name!r}")
    if SECRET.search(data) or SECRET.search(name.encode()):
        raise ValueError(f"Possible credential in {name!r}")
    for user in PRIVATE_PATH.findall(data):
        if ".test." not in leaf or user not in (b"example", b"test"):
            raise ValueError(f"Personal path in {name!r}")


def read_file(root, name):
    path = root / name
    if path.resolve() != path or not path.is_file():
        raise ValueError(f"Missing file or symlink: {name!r}")
    data = path.read_bytes()
    check_file(name, data)
    return data


def check_index(root):
    if not (root / ".git").exists():
        return None

    def git(*args):
        return subprocess.check_output(["git", "-C", str(root), *args])

    tracked = set()
    for line in git("ls-files", "--stage", "-z").split(b"\0"):
        if not line:
            continue
        meta, name = line.decode("utf-8").split("\t", 1)
        mode, oid, stage = meta.split()
        if mode not in ("100644", "100755") or stage != "0":
            raise ValueError(f"Symlink, submodule or unresolved conflict: {name!r}")
        data = read_file(root, name)
        # Also scan staged content when a later working-tree edit masked a leak.
        blob = b"blob %d\0" % len(data) + data
        if hashlib.new("sha1" if len(oid) == 40 else "sha256", blob).hexdigest() != oid:
            check_file(name, git("cat-file", "blob", oid))
        tracked.add(name)
    return tracked


def check(root, tag=None):
    root = root.resolve()
    tracked = check_index(root)
    names = REQUIRED | {n for n in OPTIONAL if (root / n).exists() or (root / n).is_symlink()}
    for folder, suffixes in FOLDERS.items():
        path = root / folder
        if path.is_symlink():
            raise ValueError(f"Symlink in release sources: {folder}")
        if path.exists():
            for f in path.iterdir():
                if f.suffix in suffixes and not f.name.startswith("."):
                    names.add(f.relative_to(root).as_posix())
    if tracked is None:
        for name in sorted(names):
            read_file(root, name)
    elif names - tracked:
        raise ValueError(f"Untracked release files: {sorted(names - tracked)!r}")
    manifest = json.loads(read_file(root, "orca-plugin.json"))
    version = manifest.get("version")
    if (manifest.get("id") != "workspace-grid" or not isinstance(version, str)
            or not re.fullmatch(r"\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?", version, re.ASCII)):
        raise ValueError("Invalid Workspace Grid manifest or version")
    if tag is not None and tag not in (version, "v" + version):
        raise ValueError(f"Release tag {tag!r} does not match orca-plugin.json version {version}")
    template = json.loads(read_file(root, "empty.workspace-grid"))
    if template != {"version": 1, "slots": [None] * 3, "splits": {}}:
        raise ValueError("Grid template must contain three empty slots")
    return version


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="Check release sources (the default)")
    parser.add_argument("--tag", help="Check the intended Git tag against the manifest version")
    args = parser.parse_args()
    try:
        print(f"Verified Workspace Grid {check(ROOT, args.tag)}")
    except (OSError, ValueError, subprocess.CalledProcessError) as exc:
        raise SystemExit(str(exc)) from None
