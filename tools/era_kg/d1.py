"""Write D1 (SQLite) import files: schema + batched INSERTs that stay under D1's statement size limit."""
import json
import os

MAX_STATEMENT = 90_000  # D1 rejects statements over 100 KB


def lit(v):
    if v is None:
        return "NULL"
    if isinstance(v, bool):
        return "1" if v else "0"
    if isinstance(v, (int, float)):
        return repr(v)
    if isinstance(v, (list, dict)):
        v = json.dumps(v, ensure_ascii=False, separators=(",", ":"))
    return "'" + str(v).replace("'", "''") + "'"


class SqlFile:
    def __init__(self, path):
        os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
        self.path = path
        self.f = open(path, "w", encoding="utf-8")
        self.rows = 0

    def raw(self, sql):
        self.f.write(sql.rstrip() + "\n")

    def insert(self, table, cols, rows):
        head = f"INSERT INTO {table} ({','.join(cols)}) VALUES "
        batch, size = [], len(head)
        for row in rows:
            tup = "(" + ",".join(lit(v) for v in row) + ")"
            if len(tup) + len(head) > MAX_STATEMENT:
                # a single row too large for one statement: truncate the biggest text value
                row = [v[:20000] + "…" if isinstance(v, str) and len(v) > 20000 else v for v in row]
                tup = "(" + ",".join(lit(v) for v in row) + ")"
            if batch and size + len(tup) + 1 > MAX_STATEMENT:
                self.f.write(head + ",".join(batch) + ";\n")
                batch, size = [], len(head)
            batch.append(tup)
            size += len(tup) + 1
            self.rows += 1
        if batch:
            self.f.write(head + ",".join(batch) + ";\n")

    def close(self):
        self.f.close()
        return os.path.getsize(self.path)
