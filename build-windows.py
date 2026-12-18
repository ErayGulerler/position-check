r"""Build the extension and the Windows bundle from reviewed source files.

Run on Windows with Python 3.9+ and .NET Framework 4.8.
    python build-windows.py ..\dist
"""

import argparse
import hashlib
import io
import json
import os
from pathlib import Path
import stat
import struct
import subprocess
import tempfile
import zipfile


ROOT = Path(__file__).resolve().parent
VERSION = "2.1.0"
EXTENSION = (
    "manifest.json", "icon.png", "check.js", "read.js", "popup.html",
    "popup.css", "popup.js", "connect.js", "mode.js", "file-store.js",
    "sync.js", "setup.html", "setup.css", "setup.js", "welcome.js",
)
SOURCES = ("WindowsSetup.cs", "NativeHost.cs", "LocalReader.cs")
EXE = "Position-Check-Setup.exe"
GUIDE = "START-HERE.txt"


def digest(data):
    return hashlib.sha256(data).hexdigest()


def source(name):
    path = ROOT / name
    info = path.lstat()
    if (not stat.S_ISREG(info.st_mode) or info.st_nlink != 1
            or getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT):
        raise ValueError(f"Expected a regular source file: {name}")
    return path.read_bytes()


def make_icon(png):
    # One 32-bit PNG image, with the six-byte ICONDIR and one ICONDIRENTRY.
    if (png[:8] != b"\x89PNG\r\n\x1a\n" or png[12:16] != b"IHDR"
            or png[16:26] != struct.pack(">IIBB", 128, 128, 8, 6)):
        raise ValueError("Expected the 128x128 RGBA icon")
    return struct.pack("<HHHBBBBHHII", 0, 1, 1, 128, 128, 0, 0, 1, 32, len(png), 22) + png


def compile_setup(extension):
    base = Path(os.environ["SystemRoot"]) / "Microsoft.NET"
    compilers = [base / arch / "v4.0.30319" / "csc.exe"
                 for arch in ("Framework64", "Framework")]
    compiler = next((p for p in compilers if p.is_file()), None)
    if not compiler:
        raise FileNotFoundError("Install the .NET Framework 4.8 Windows build tools")
    # Hash the very same byte strings that will go in the extension archive.
    arrays = {
        "Names": EXTENSION,
        "Hashes": [digest(extension[n]) for n in EXTENSION],
    }
    bundle = "internal static class Bundle {\n"
    for field, values in arrays.items():
        literals = ", ".join(json.dumps(v) for v in values)
        bundle += f"public static readonly string[] {field} = {{ {literals} }};\n"
    bundle += "}\n"
    with tempfile.TemporaryDirectory(prefix="position-check-build-") as work:
        folder = Path(work)
        for name in SOURCES:
            (folder / name).write_bytes(source(name))
        (folder / "Bundle.cs").write_text(bundle, encoding="utf-8")
        (folder / "app.ico").write_bytes(make_icon(extension["icon.png"]))
        subprocess.run([
            str(compiler), "/nologo", "/noconfig", "/target:winexe", "/main:Program",
            "/platform:anycpu", "/optimize+", "/debug-", "/codepage:65001",
            "/r:System.dll", "/r:System.Core.dll", "/r:System.Windows.Forms.dll",
            "/r:System.Drawing.dll", "/win32icon:app.ico", "/out:" + EXE,
            *SOURCES, "Bundle.cs",
        ], cwd=folder, check=True)
        binary = (folder / EXE).read_bytes()
        if not binary.startswith(b"MZ"):
            raise ValueError("Compiler returned an invalid Windows program")
        return binary


def verify(archive, files):
    with zipfile.ZipFile(io.BytesIO(archive)) as z:
        if z.namelist() != list(files) or z.testzip() is not None:
            raise ValueError("Unexpected archive entries or CRC mismatch")
        for name, data in files.items():
            if z.read(name) != data:
                raise ValueError(f"Archive verification failed for {name}")


def package(files):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        for name, data in files.items():
            # Do not include source timestamps or filesystem metadata.
            z.writestr(zipfile.ZipInfo(name), data, compress_type=zipfile.ZIP_DEFLATED)
    result = buf.getvalue()
    verify(result, files)
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path, help="directory for both new archives")
    out = parser.parse_args().output.resolve()
    browser = out / f"Position-Check-{VERSION}.zip"
    windows = out / f"Position-Check-Windows-{VERSION}.zip"
    for target in (browser, windows):
        if target.exists() or target.is_symlink():
            raise FileExistsError(f"Will not overwrite {target}")
    extension = {name: source(name) for name in EXTENSION}
    if json.loads(extension["manifest.json"])["version"] != VERSION:
        raise ValueError("Unexpected manifest version")
    guide = source(GUIDE)
    binary = compile_setup(extension)
    desktop = {EXE: binary, GUIDE: guide}
    desktop.update(("extension/" + name, data) for name, data in extension.items())
    packages = [(path, files, package(files))
                for path, files in ((browser, extension), (windows, desktop))]
    out.mkdir(parents=True, exist_ok=True)
    for path, files, archive in packages:
        with path.open("xb") as stream:
            stream.write(archive)
        written = path.read_bytes()
        if written != archive:
            raise IOError(f"Write verification failed for {path.name}")
        verify(written, files)
        print(digest(written), path.name)
    print(digest(binary), EXE)


if __name__ == "__main__":
    main()
