"""Copia consistente do SQLite para o storagebox; mantém 14 dias.

A cópia é feita primeiro no disco local (API de backup do sqlite3) e só depois o
arquivo pronto vai para o storagebox: o SQLite escrevendo direto em CIFS trava
no lock.
"""

import os
import shutil
import sqlite3
import sys
import tempfile
import time
from pathlib import Path

KEEP = 14


def main(db_path: str, dest_dir: str) -> None:
    dest = Path(dest_dir)
    if not (dest.parent / ".escutify-storage").is_file():
        sys.exit("storagebox não montado: backup cancelado")
    dest.mkdir(parents=True, exist_ok=True)
    target = dest / f"escutify-{time.strftime('%Y-%m-%d')}.db"
    with tempfile.TemporaryDirectory(dir=Path(db_path).parent) as tmpdir:
        local = Path(tmpdir) / "backup.db"
        src = sqlite3.connect(db_path)
        out = sqlite3.connect(local)
        with out:
            src.backup(out)
        out.close()
        src.close()
        partial = target.with_suffix(".db.tmp")
        shutil.copyfile(local, partial)
        os.replace(partial, target)
    for old in sorted(dest.glob("escutify-*.db"))[:-KEEP]:
        old.unlink()
    print(f"backup salvo em {target}")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
