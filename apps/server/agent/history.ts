import { Database } from "bun:sqlite"
import { chmodSync, closeSync, constants, lstatSync, realpathSync, mkdirSync, openSync } from "node:fs"
import { homedir } from "node:os"
import { isAbsolute, join, relative, resolve, sep } from "node:path"
import {
  resultHeader,
  type Archive,
  type HistoryPage,
  type HistoryRequest,
  type SessionMode,
  type TimelineEntry,
  type VerifiedResult,
} from "@av/protocol"

function storagePath() {
  const xdg = process.env.XDG_DATA_HOME
  const base =
    process.platform === "darwin"
      ? join(homedir(), "Library/Application Support")
      : process.platform === "win32"
        ? process.env.LOCALAPPDATA || join(homedir(), "AppData/Local")
        : xdg && isAbsolute(xdg)
          ? xdg
          : join(homedir(), ".local/share")
  return join(base, "assemblavatar", "chat")
}

function privateFile(dir: string, workspaceRoots: string[]) {
  // Reject a data home inside a web project or a browsable server folder.
  // Dot directories such as ~/.local are outside the workspace tool's scope.
  function check(path: string) {
    const project = relative(resolve(import.meta.dir, "../../.."), path)
    if (!project || (!project.startsWith(".." + sep) && !isAbsolute(project)))
      throw Error("History inside application")
    for (const root of workspaceRoots) {
      const parts = relative(root, path).split(sep)
      if (!parts.some((part) => part.startsWith("."))) throw Error("History inside workspace")
    }
  }
  check(dir)
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  check(realpathSync(dir))
  const stat = lstatSync(dir)
  if (!stat.isDirectory() || (process.getuid && stat.uid !== process.getuid()))
    throw Error("Unsafe history directory")
  chmodSync(dir, 0o700)
  const file = join(dir, "history.sqlite")
  closeSync(openSync(file, constants.O_RDWR | constants.O_CREAT | constants.O_NOFOLLOW, 0o600))
  const db = lstatSync(file)
  if (!db.isFile() || db.nlink !== 1 || (process.getuid && db.uid !== process.getuid()))
    throw Error("Unsafe history file")
  chmodSync(file, 0o600)
  return file
}

export interface Reader {
  page(request: HistoryRequest): HistoryPage
  result(id: string): VerifiedResult | undefined
}
export interface Conversation extends Reader {
  readonly last: number
  append(
    kind: Exclude<TimelineEntry["kind"], "answer">,
    text: string,
    userJoin?: TimelineEntry["userJoin"],
  ): void
  save(result: VerifiedResult): void
  clear(): void
  end(): void
}

export class History {
  private db: Database
  private sweep?: ReturnType<typeof setInterval>
  constructor(
    private days = 0,
    dir = storagePath(),
    workspaceRoots: string[] = [],
  ) {
    this.db = new Database(days ? privateFile(dir, workspaceRoots) : ":memory:")
    try {
      this.db.exec(`
      PRAGMA foreign_keys=ON;
      PRAGMA secure_delete=ON;
      PRAGMA temp_store=MEMORY;
      PRAGMA busy_timeout=1000;
      CREATE TABLE IF NOT EXISTS conversations(
        cursor INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL,
        owner TEXT NOT NULL, mode TEXT NOT NULL, started INTEGER NOT NULL, ended INTEGER
      );
      CREATE INDEX IF NOT EXISTS by_end ON conversations(ended);
      CREATE INDEX IF NOT EXISTS by_owner ON conversations(owner,cursor) WHERE ended IS NOT NULL;
      CREATE TABLE IF NOT EXISTS timeline(
        session TEXT REFERENCES conversations(id) ON DELETE CASCADE,
        position INTEGER NOT NULL, entry TEXT NOT NULL, PRIMARY KEY(session, position)
      ) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS reports(
        session TEXT REFERENCES conversations(id) ON DELETE CASCADE,
        id TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY(session,id)
      ) WITHOUT ROWID;
    `)
      if (days) {
        this.purge()
        this.sweep = setInterval(() => {
          try {
            this.purge()
          } catch {
            console.warn("Could not expire local chat history. Will retry.")
          }
        }, 60000)
        this.sweep.unref()
      }
    } catch (error) {
      this.db.close()
      throw error
    }
  }

  private purge() {
    const now = Date.now()
    // A crashed broker cannot keep an orphan live past the session lifetime.
    this.db
      .query(
        "UPDATE conversations SET ended=started+1800000 WHERE ended IS NULL AND started+1800000 < ?",
      )
      .run(now)
    this.db.query("DELETE FROM conversations WHERE ended <= ?").run(now - this.days * 86400000)
  }
  list(owner: string, before = Number.MAX_SAFE_INTEGER) {
    this.purge()
    return this.db
      .query<Archive, [string, number]>(
        `SELECT cursor,id,mode,started FROM conversations
      WHERE owner=? AND cursor<? AND ended IS NOT NULL ORDER BY cursor DESC LIMIT 20`,
      )
      .all(owner, before)
  }
  archive(owner: string, id: string): Reader | undefined {
    this.purge()
    if (
      this.db
        .query("SELECT 1 FROM conversations WHERE owner=? AND id=? AND ended IS NOT NULL")
        .get(owner, id)
    )
      return this.reader(id)
  }
  delete(owner: string, id: string) {
    return (
      this.db
        .query("DELETE FROM conversations WHERE owner=? AND id=? AND ended IS NOT NULL")
        .run(owner, id).changes > 0
    )
  }
  private last(id: string) {
    return this.db
      .query<{ pos: number }, [string]>(
        "SELECT coalesce(max(position),0) pos FROM timeline WHERE session=?",
      )
      .get(id)!.pos
  }
  private reader(id: string): Reader {
    const db = this.db
    return {
      page: ({ before, after }) => {
        const forward = after !== undefined
        const sql = forward ? "position>? ORDER BY position ASC" : "position<? ORDER BY position DESC"
        const rows = db
          .query<{ entry: string }, [string, number]>(
            "SELECT entry FROM timeline WHERE session=? AND " + sql + " LIMIT 20",
          )
          .all(id, after ?? before ?? Number.MAX_SAFE_INTEGER)
        return {
          last: this.last(id),
          entries: (forward ? rows : rows.reverse()).map((r) => JSON.parse(r.entry)),
        }
      },
      result(resultId) {
        const row = db
          .query<{ body: string }, [string, string]>("SELECT body FROM reports WHERE session=? AND id=?")
          .get(id, resultId)
        if (row) return JSON.parse(row.body)
      },
    }
  }
  start(id: string, mode: SessionMode, owner = ""): Conversation {
    if (this.days && !owner) throw Error("Missing history owner")
    const db = this.db
    db.query("INSERT INTO conversations(id,owner,mode,started) VALUES(?,?,?,?)").run(
      id,
      owner,
      mode,
      Date.now(),
    )
    const last = () => this.last(id)
    const append = (data: Omit<TimelineEntry, "position" | "at">) => {
      const position = last() + 1
      const entry: TimelineEntry = { position, at: Date.now(), ...data }
      db.query("INSERT INTO timeline VALUES(?,?,?)").run(id, position, JSON.stringify(entry))
    }
    const clear = db.transaction(() => {
      db.query("DELETE FROM reports WHERE session=?").run(id)
      db.query("DELETE FROM timeline WHERE session=?").run(id)
    })
    return {
      ...this.reader(id),
      get last() {
        return last()
      },
      append: (kind, text, userJoin) => append({ kind, text, userJoin }),
      save: db.transaction((result: VerifiedResult) => {
        db.query("INSERT INTO reports VALUES(?,?,?)").run(id, result.resultId, JSON.stringify(result))
        append({ kind: "answer", text: "", result: resultHeader(result) })
      }),
      clear,
      end: () => {
        if (this.days && last())
          db.query("UPDATE conversations SET ended=? WHERE id=?").run(Date.now(), id)
        else db.query("DELETE FROM conversations WHERE id=?").run(id)
      },
    }
  }
  close() {
    clearInterval(this.sweep)
    this.db.close()
  }
}
