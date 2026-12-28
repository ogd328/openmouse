"""Builds the Windows zip that runs without Node.js.

Run `npm ci` and `npx vite build` first, then:
    python packaging/windows/make-zip.py VERSION OUTPUT_DIR LIBRARY_SOURCE_DIR
LIBRARY_SOURCE_DIR holds the source zips of the two bundled AGPL libraries, named after LIBRARIES.
"""
import hashlib
import json
import os
import subprocess
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
HERE = Path(__file__).resolve().parent
CSC = Path(os.environ["WINDIR"]) / "Microsoft.NET/Framework64/v4.0.30319/csc.exe"
LIBRARIES = {"@openmouse/protocol": "mouse-protocol", "@openmouse/keyboard-protocol": "keyboard-protocol"}
SKIP = {"_headers", "server"}  # only used by the original project's web host


def package(path):
    return json.loads((path / "package.json").read_text(encoding="utf-8"))


def bundled_packages():
    out = subprocess.run("npm ls --omit=dev --all --parseable", cwd=ROOT, shell=True, capture_output=True, text=True).stdout
    return [Path(line) for line in out.splitlines()[1:] if line.strip()]


def license_files(path):
    return sorted(p for p in path.iterdir() if p.is_file() and p.name.lower().startswith(("license", "licence", "notice", "copying")))


def notices():
    parts = ["This program includes the software below. Each part keeps its own license.\n"]
    packages = sorted(bundled_packages(), key=lambda p: package(p)["name"])
    for path in packages:
        info = package(path)
        texts = license_files(path)
        if not texts:
            # Some packages ship no license file; a sibling from the same project under the same license has it.
            scope = info["name"].split("/")[0]
            texts = next((license_files(p) for p in packages if package(p)["name"].split("/")[0] == scope
                          and package(p).get("license") == info.get("license") and license_files(p)), [])
        if not texts and info["name"] not in LIBRARIES:
            sys.exit(f"No license text for {info['name']}.")
        body = "\n\n".join(p.read_text(encoding="utf-8", errors="replace").strip() for p in texts)
        if info["name"] in LIBRARIES:
            body = "GNU AGPL-3.0, see LICENSE.txt. Source: the source folder."
        parts.append(f"{'=' * 78}\n{info['name']} {info['version']} ({info.get('license', 'see below')})\n{'=' * 78}\n{body}\n")
    parts.append(f"{'=' * 78}\nDM Sans (SIL Open Font License 1.1)\n{'=' * 78}\nSee app/fonts/DM-Sans-OFL.txt.\n")
    return "\n".join(parts)


def main(version, output, library_sources):
    output, library_sources = Path(output), Path(library_sources)
    output.mkdir(parents=True, exist_ok=True)
    if not (ROOT / "dist/index.html").exists():
        sys.exit("Run `npx vite build` first.")
    exe = output / "OpenMouse-Angle.exe"
    subprocess.run([str(CSC), "-nologo", "-codepage:65001", "-optimize+", "-target:winexe", f"-win32icon:{ROOT / 'dist/favicon.ico'}",
                    f"-out:{exe}", str(HERE / "Launcher.cs")], check=True)

    source = output / "source.tmp"
    listed = subprocess.run(["git", "ls-files", "-co", "--exclude-standard", "-z"], cwd=ROOT, capture_output=True, check=True).stdout
    files = sorted({name for name in listed.decode("utf-8").split("\0") if name and (ROOT / name).is_file()})
    with zipfile.ZipFile(source, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as z:
        for name in files:
            z.write(ROOT / name, f"openmouse-angle-{version}/{name}")

    top = "OpenMouse-Angle"
    target = output / f"OpenMouse-Angle-{version}-windows.zip"
    with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as z:
        def text(name, content):
            # Notepad wants a BOM and Windows line ends to show Japanese in any version.
            z.writestr(f"{top}/{name}", "\ufeff" + content.replace("\r\n", "\n").replace("\n", "\r\n"))

        z.write(exe, f"{top}/OpenMouse-Angle.exe")
        text("README.txt", (HERE / "README.txt").read_text(encoding="utf-8"))
        text("LICENSE.txt", (ROOT / "LICENSE").read_text(encoding="utf-8"))
        text("THIRD-PARTY-NOTICES.txt", notices())
        for path in sorted((ROOT / "dist").rglob("*")):
            relative = path.relative_to(ROOT / "dist")
            if path.is_file() and relative.parts[0] not in SKIP:
                z.write(path, f"{top}/app/{relative.as_posix()}")
        z.write(source, f"{top}/source/openmouse-angle-{version}.zip", zipfile.ZIP_STORED)
        for name, repository in LIBRARIES.items():
            archive = library_sources / f"{repository}-v{package(ROOT / 'node_modules' / name)['version']}.zip"
            z.write(archive, f"{top}/source/{archive.name}", zipfile.ZIP_STORED)
    source.unlink()
    exe.unlink()
    digest = hashlib.sha256(target.read_bytes()).hexdigest()
    (output / f"{target.name}.sha256").write_text(f"{digest}  {target.name}\n", encoding="ascii", newline="\n")
    print(target, f"{target.stat().st_size / 1e6:.1f} MB", digest)


if __name__ == "__main__":
    if len(sys.argv) != 4:
        sys.exit(__doc__)
    main(*sys.argv[1:])
