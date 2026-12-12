"""Verify a dgkma-production-v1 receipt and encrypted files on the key holder's Mac.

By default verify every file created in this generation. Reused part descriptors
are checked against the receipt, not counted as locally verified file contents.
--inventory-only verifies just the receipt and manifest. --next-work-dir performs
that same inventory check and then starts the next production backup over SSH.
Neither mode restores a database, extracts files, or prints the inventory.
"""
import argparse
import collections
import contextlib
import ctypes
import hashlib
import json
import os
from pathlib import Path
import re
import resource
import stat
import subprocess
import sys
import tarfile


AGE = "/opt/homebrew/bin/age"
RECIPIENT = "f11a9b499e2e9186f751c42a02a04c3bb3199ed31640ac8d6e6e0d5814196f0e"
PROJECT = "dc5e5541-525b-4ad6-b914-2d2db70cb4a9"
FORMAT = "dgkma-production-v1"
DIGEST = re.compile("[0-9a-f]{64}")
SNAPSHOT = re.compile("[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}")
PART = re.compile(r"objects-[0-9]{4,}\.tar\.age")
WORK = re.compile(r"/(?:tmp|home/runner(?:/workspace/tmp)?)/dgkma-backup-[A-Za-z0-9_-]{6,}")
ENV = {"PATH": "/usr/bin:/bin"}
CHUNK = 1024 * 1024
LIMIT = 64 * CHUNK
stage = "arguments"


def require(value):
    if not value:
        raise ValueError()


def private(info, directory=False):
    require(info.st_uid == os.getuid() and not info.st_mode & 0o077)
    if directory:
        require(stat.S_ISDIR(info.st_mode))
    else:
        require(stat.S_ISREG(info.st_mode) and info.st_nlink == 1 and info.st_size > 0)


@contextlib.contextmanager
def verified_file(root, name, digest, size=None):
    require(DIGEST.fullmatch(digest) and Path(name).name == name)
    with os.fdopen(os.open(root / name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), "rb") as f:
        info = os.fstat(f.fileno())
        private(info)
        require(info.st_size == size if size is not None else info.st_size <= LIMIT)
        checksum = hashlib.sha256()
        for chunk in iter(lambda: f.read(CHUNK), b""):
            checksum.update(chunk)
        require(checksum.hexdigest() == digest)
        f.seek(0)
        yield f


@contextlib.contextmanager
def identity():
    # Keychain-owned bytes go directly into the local age process's stdin.
    security = ctypes.CDLL("/System/Library/Frameworks/Security.framework/Security")
    ptr, length = ctypes.c_void_p(), ctypes.c_uint32()
    find = security.SecKeychainFindGenericPassword
    find.argtypes = [ctypes.c_void_p, ctypes.c_uint32, ctypes.c_char_p, ctypes.c_uint32,
                     ctypes.c_char_p, ctypes.POINTER(ctypes.c_uint32),
                     ctypes.POINTER(ctypes.c_void_p), ctypes.c_void_p]
    find.restype = ctypes.c_int32
    free = security.SecKeychainItemFreeContent
    free.argtypes = [ctypes.c_void_p, ctypes.c_void_p]
    free.restype = ctypes.c_int32
    service, account = b"org.dgkma.backup.age", b"production-v1"
    status = find(None, len(service), service, len(account), account,
                  ctypes.byref(length), ctypes.byref(ptr), None)
    require(status == 0 and ptr.value)
    try:
        require(0 < length.value <= 16384)
        data = memoryview((ctypes.c_ubyte * length.value).from_address(ptr.value)).cast("B")
        public = subprocess.run([AGE + "-keygen", "-y"], input=data, env=ENV, timeout=30,
                                stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, check=True)
        require(hashlib.sha256(public.stdout.strip()).hexdigest() == RECIPIENT)
        yield data
    finally:
        ctypes.memset(ptr, 0, length.value)
        free(None, ptr)


@contextlib.contextmanager
def decrypt(root, descriptor, key):
    with verified_file(root, descriptor["name"], descriptor["sha256"], descriptor["bytes"]) as f:
        # Keep the same descriptor after hashing. The only path given to age is an fd.
        fd = f.fileno()
        with subprocess.Popen([AGE, "-d", "-i", "-", f"/dev/fd/{fd}"], pass_fds=(fd,),
                              stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                              stderr=subprocess.DEVNULL, env=ENV) as child:
            try:
                child.stdin.write(key)
                child.stdin.close()
                yield child.stdout
                # age can report authentication failure only at the final chunk.
                require(child.stdout.read(1) == b"" and child.wait() == 0)
            finally:
                if child.poll() is None:
                    child.kill()


def verify_empty_tables(db):
    # The first generation kept the two empty definitions inside pg_dump.
    # Never treat a partially recorded new generation as that legacy format.
    if not {"columnsSource", "restricted", "emptyTables"}.intersection(db):
        return 0
    require(db["columnsSource"] == "pg_catalog-v1" and db["restricted"] is True)
    tables = db["emptyTables"]
    require([table["name"] for table in tables] == db["excludedRows"])
    for table in tables:
        require(set(table) == {"name", "columns", "constraints", "indexes"})
        columns = table["columns"]
        require(columns and len({c["name"] for c in columns}) == len(columns))
        last = 0
        for column in columns:
            require(set(column) == {"position", "name", "type", "notNull", "default"})
            require(type(column["position"]) is int and column["position"] > last)
            last = column["position"]
            require(all(isinstance(column[k], str) and column[k] for k in ("name", "type")))
            require(type(column["notNull"]) is bool)
            require(column["default"] is None or isinstance(column["default"], str))
        for key in ("constraints", "indexes"):
            items = table[key]
            require(isinstance(items, list) and len({item["name"] for item in items}) == len(items))
            for item in items:
                fields = {"name", "definition"}
                if key == "constraints":
                    fields.add("kind")
                require(set(item) == fields and all(isinstance(v, str) and v for v in item.values()))
        kinds = [item["kind"] for item in table["constraints"]]
        require(kinds.count("p") == 1)
        names = {c["name"] for c in columns}
        if table["name"] == "session":
            require({"sid", "sess", "expire"} <= names and table["indexes"])
        else:
            require({"state_hash", "session_binding_hash", "expires_at",
                     "created_at", "started_at"} <= names and "u" in kinds)
    return len(tables)


def inventory(receipt, manifest):
    snapshot = receipt["snapshot"]
    db = manifest["database"]
    files, reused = receipt["files"], receipt["dependencies"]
    require(manifest["format"] == receipt["format"] == FORMAT)
    require(SNAPSHOT.fullmatch(snapshot) and snapshot == manifest["snapshot"])
    require(manifest["recipientSha256"] == RECIPIENT and DIGEST.fullmatch(manifest["storage"]))
    require(db["name"] == "neondb" and db["schema"] == "public" and db["mode"] == "on")
    require(db["at"] == receipt["at"] and db["file"] == files[0])
    require(db["excludedRows"] == ["session", "kakao_oauth_states"] and DIGEST.fullmatch(db["columnsSha256"]))
    require(files[0]["name"] == "database.dump.age" and files[-1]["name"] == "manifest.json.age")
    require(len(reused) == receipt["reusedParts"] and manifest["parts"] == reused + files[1:-1])
    require(all(p["snapshot"] != snapshot for p in reused))
    require(all(p["snapshot"] == snapshot for p in files[1:-1]))
    for file in files + reused:
        require(type(file["bytes"]) is int and file["bytes"] > 0 and DIGEST.fullmatch(file["sha256"]))
    groups = {}
    for part in manifest["parts"]:
        pair = (part["snapshot"], part["name"])
        require(SNAPSHOT.fullmatch(pair[0]) and PART.fullmatch(pair[1]) and pair not in groups)
        groups[pair] = {}
    kinds = collections.Counter()
    entries = set()
    new_count = new_bytes = 0
    for item in manifest["objects"]:
        entry = hashlib.sha256(item["key"].encode()).hexdigest()
        require(entry == item["entry"] and entry not in entries and DIGEST.fullmatch(item["sha256"]))
        require(type(item["bytes"]) is int and 0 < item["bytes"] < 8 * 1024**3)
        require(item["generation"] and item["metageneration"] and item["refs"])
        groups[item["snapshot"], item["part"]][entry] = (item["bytes"], item["sha256"])
        entries.add(entry)
        kinds[item["kind"]] += 1
        if item["snapshot"] == snapshot:
            new_count += 1
            new_bytes += item["bytes"]
    require(entries and all(groups.values()) and dict(kinds) == manifest["counts"])
    require((len(entries), new_count, new_bytes) ==
            (receipt["objects"], receipt["newObjects"], receipt["newBytes"]))
    return groups, verify_empty_tables(db)


def verify_tar(stream, expected):
    # Parse the writer's restricted ustar format without extraction or seeking.
    for _ in range(len(expected)):
        header = stream.read(512)
        require(header[156:157] == b"0" and header[257:265] == b"ustar\x0000")
        member = tarfile.TarInfo.frombuf(header, "ascii", "strict")
        size, digest = expected.pop(member.name)
        require(member.size == size)
        remaining, checksum = size, hashlib.sha256()
        while remaining:
            block = stream.read(min(remaining, CHUNK))
            require(block)
            checksum.update(block)
            remaining -= len(block)
        padding = (-size) % 512
        require(checksum.hexdigest() == digest and stream.read(padding) == bytes(padding))
    require(not expected and stream.read(1024) == bytes(1024))


def verify_dump(stream):
    # PGDMP, 1.x format, integer/offset widths, archCustom. No DB connection.
    header = stream.read(11)
    require(header[:6] == b"PGDMP\x01" and header[6] >= 10 and header[10] == 1)
    require(header[8] in (4, 8) and header[9] in (4, 8))
    size = len(header)
    for block in iter(lambda: stream.read(CHUNK), b""):
        size += len(block)
    require(size > 512)
    return size


def start_next(args, data):
    # No free-form host, executable, environment, remote command or destination.
    job = args.next_work_dir
    require(WORK.fullmatch(job) and re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", args.version))
    require(re.fullmatch("[a-f0-9]{40}", args.commit))
    command = (
        f'cd /home/runner/workspace && test "$(realpath {job})" = {job} && '
        f'test -O {job} && test "$(stat -c %a {job})" = 700 && '
        f'test -O {job}/age && test ! -L {job}/age && test -x {job}/age && '
        f'export PATH={job}:"$PATH" && exec node --import tsx scripts/backup-production.mjs '
        f'--production --recipient-file {job}/recipient.txt --output {job}/snapshot '
        f'--version {args.version} --commit {args.commit} --previous-fd 0'
        + (" --shared-private-dir" if args.shared_private_dir else "")
    )
    result = subprocess.run(
        ["/usr/bin/ssh", "-F", "/dev/null", "-T", "-o", "BatchMode=yes",
         "-o", "StrictHostKeyChecking=yes", "-o", "IdentitiesOnly=yes",
         "-i", str(Path.home() / ".ssh/replit"), "-p", "22",
         PROJECT + "@ssh.sisko.replit.dev", command],
        input=data, env=ENV, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, check=True,
    )
    report = json.loads(result.stdout)
    require(DIGEST.fullmatch(report["receiptSha256"]))
    return report["receiptSha256"]


def main():
    global stage
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("directory", type=Path)
    parser.add_argument("--receipt-sha256", required=True)
    parser.add_argument("--age", choices=[AGE], default=AGE)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--inventory-only", action="store_true")
    mode.add_argument("--next-work-dir", help="Start a production backup in a prepared Replit directory")
    parser.add_argument("--version")
    parser.add_argument("--commit")
    parser.add_argument("--shared-private-dir", action="store_true")
    args = parser.parse_args()
    if args.next_work_dir is None:
        require(not (args.version or args.commit or args.shared_private_dir))
    else:
        require(args.next_work_dir and args.version and args.commit)
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    root = args.directory.resolve(strict=True)
    require(root.is_relative_to(Path(__file__).resolve().parents[1] / "tmp"))
    private(root.stat(), directory=True)
    stage = "receipt"
    with verified_file(root, "receipt.json", args.receipt_sha256) as f:
        receipt = json.load(f)
    files = receipt["files"]
    require(len(files) >= 2 and files[-1]["name"] == "manifest.json.age")
    partial = bool(args.inventory_only or args.next_work_dir)
    stage = "keychain-recipient"
    with identity() as key:
        stage = "manifest"
        with decrypt(root, files[-1], key) as stream:
            data = stream.read(LIMIT + 1)
            require(0 < len(data) <= LIMIT)
        groups, empty_tables = inventory(receipt, json.loads(data))
        report = {"mode": "inventory" if partial else "new-files",
                  "emptyTablesInManifest": empty_tables,
                  "objects": receipt["objects"], "reusedPartsNotRead": len(receipt["dependencies"])}
        if not partial:
            stage = "database"
            with decrypt(root, files[0], key) as stream:
                report["customDumpBytes"] = verify_dump(stream)
            stage = "attachments"
            for part in files[1:-1]:
                with decrypt(root, part, key) as stream:
                    verify_tar(stream, groups[receipt["snapshot"], part["name"]])
            report.update(verifiedFiles=len(files), verifiedObjects=receipt["newObjects"],
                          verifiedObjectBytes=receipt["newBytes"])
    if args.next_work_dir:
        stage = "next-backup"
        report["nextReceiptSha256"] = start_next(args, data)
    print(json.dumps(report))


if __name__ == "__main__":
    try:
        main()
    except (Exception, KeyboardInterrupt):
        # Neither exception text nor subprocess output is safe to log.
        print(json.dumps({"failed": stage}), file=sys.stderr)
        sys.exit(1)
