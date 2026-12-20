import { useEffect, useState } from "react"
import { ChevronRight, FileText, Folder, FolderOpen, RotateCcw, Server } from "lucide-react"
import { Modal } from "@av/ui"
import type { AgentSetup, DirectoryPage } from "@av/protocol"
import { ArchiveDialog } from "./archive"
import { browseDirectory } from "./agent-client"

type Selection = Pick<DirectoryPage, "root" | "directory">
export type Preferences = {
  enabled: boolean
  web: boolean
  prompt: string
  workspaceId?: string
  folder?: Selection
}
export const initialPreferences: Preferences = { enabled: false, web: false, prompt: "" }
function parts({ root, directory }: Selection) {
  return [root, ...(directory.path === "." ? [] : directory.path.split("/"))]
}
function DirectoryPicker({
  current,
  select,
  close,
}: {
  current?: Selection
  select: (folder: Selection) => void
  close: () => void
}) {
  const [{ path, offset }, navigate] = useState({ path: current?.directory.path ?? ".", offset: 0 })
  const [page, show] = useState<DirectoryPage>()
  const [error, fail] = useState("")
  function go(path: string, offset = 0) {
    show(undefined)
    fail("")
    navigate({ path, offset })
  }
  useEffect(() => {
    const controller = new AbortController()
    void browseDirectory(path, offset, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) show(result)
      })
      .catch(() => {
        if (!controller.signal.aborted)
          fail("Could not open this folder. Check the server path and permissions.")
      })
    return () => controller.abort()
  }, [path, offset])
  return (
    <Modal title="Choose server folder" close={close}>
      <p className="folder-hint">
        The agent can search and read text in this folder and its subfolders. OpenAI receives the
        filenames and excerpts the agent retrieves.
      </p>
      {page ? (
        <>
          <nav className="folder-path" aria-label="Server path">
            <Server size={16} />
            {parts(page).map((part, i, all) => (
              <span key={all.slice(0, i + 1).join("/")}>
                {i > 0 && <ChevronRight size={14} />}
                {i === all.length - 1 ? (
                  <strong aria-current="location">{part}</strong>
                ) : (
                  <button onClick={() => go(all.slice(1, i + 1).join("/") || ".")}>{part}</button>
                )}
              </span>
            ))}
          </nav>
          <div className="directory-list" aria-label="Folder contents" key={path + ":" + offset}>
            {page.entries.map(({ name, folder }) =>
              folder ? (
                <button key={name} onClick={() => go(path === "." ? name : path + "/" + name)}>
                  <Folder size={17} />
                  <span>{name}</span>
                  <ChevronRight size={16} />
                </button>
              ) : (
                <div key={name}>
                  <FileText size={16} />
                  {name}
                </div>
              ),
            )}
            {!page.entries.length && <div>No visible files or folders here.</div>}
          </div>
          {page.total > 100 && (
            <div className="row directory-pages">
              <button disabled={!offset} onClick={() => go(path, offset - 100)}>
                Previous
              </button>
              <span>
                {offset + 1}–{offset + page.entries.length} of {page.total}
              </span>
              <button disabled={offset + 100 >= page.total} onClick={() => go(path, offset + 100)}>
                Next
              </button>
            </div>
          )}
        </>
      ) : error ? (
        <div role="alert" className="notice">
          {error}
          <div className="row">
            <button className="link" onClick={() => go(path, offset)}>
              Retry
            </button>
            {path !== "." && (
              <button className="link" onClick={() => go(".")}>
                Back to root
              </button>
            )}
          </div>
        </div>
      ) : (
        <div role="status">Loading folder…</div>
      )}
      <div className="row">
        <button className="btn" onClick={close}>
          Cancel
        </button>
        <button
          className="btn primary"
          disabled={!page}
          onClick={() => page && select({ root: page.root, directory: page.directory })}
        >
          Use this folder
        </button>
      </div>
    </Modal>
  )
}

export function AgentPicker({
  setup,
  value,
  update,
  disabled,
}: {
  setup: AgentSetup
  value: Preferences
  update: (p: Preferences) => void
  disabled: boolean
}) {
  const [archive, view] = useState(false)
  const [browsing, browse] = useState(false)
  const { folder, enabled, web, prompt, workspaceId } = value
  const change = (fields: Partial<Preferences>) => update({ ...value, ...fields })
  return (
    <>
      <label className="agent-picker">
        Agent
        <select
          aria-label="Agent"
          disabled={disabled}
          value={enabled ? "agent" : ""}
          onChange={(e) => {
            if (e.target.value) change({ enabled: true })
            else update({ ...initialPreferences, prompt: setup.defaultPrompt })
          }}
        >
          <option value="">No agent</option>
          <option value="agent">Agent</option>
        </select>
      </label>
      {setup.historyDays > 0 && (
        <div className="retention">
          <small>
            Agent conversations are saved on this server for {setup.historyDays}{" "}
            {setup.historyDays === 1 ? "day" : "days"}.
          </small>
          <button className="link" disabled={disabled} onClick={() => view(true)}>
            Saved conversations
          </button>
          {archive && <ArchiveDialog close={() => view(false)} />}
        </div>
      )}
      {enabled && (
        <fieldset className="agent-settings" disabled={disabled}>
          {!setup.historyDays && (
            <small>Conversation history lasts until this agent session ends.</small>
          )}
          <div className="option-row">
            <strong>Prompt</strong>
            <button
              className="link"
              disabled={prompt === setup.defaultPrompt}
              onClick={() => change({ prompt: setup.defaultPrompt })}
            >
              <RotateCcw size={13} />
              Reset prompt
            </button>
          </div>
          <textarea
            aria-label="Agent prompt"
            placeholder="Optional instructions or background"
            maxLength={4000}
            rows={4}
            value={prompt}
            onChange={(e) => change({ prompt: e.target.value })}
          />
          <div className="option-row">
            <strong>Workspace</strong>
            {setup.allowFolder && (
              <button className="link" onClick={() => browse(true)}>
                <FolderOpen size={16} />
                {folder ? "Change folder" : "Browse server"}
              </button>
            )}
          </div>
          {browsing && (
            <DirectoryPicker
              current={folder}
              close={() => browse(false)}
              select={(folder) => {
                change({ folder, workspaceId: undefined })
                browse(false)
              }}
            />
          )}
          {folder ? (
            <div className="server-folder">
              <strong>
                <Folder size={16} />
                {parts(folder).join("/")}
              </strong>
              <div className="option-row">
                <small>Server · read-only</small>
                <button className="link" onClick={() => change({ folder: undefined })}>
                  Remove folder
                </button>
              </div>
            </div>
          ) : (
            <>
              {setup.workspaces.length > 0 && (
                <select
                  aria-label="Saved workspace"
                  value={workspaceId ?? ""}
                  onChange={(e) => change({ workspaceId: e.target.value || undefined })}
                >
                  <option value="">No workspace</option>
                  {setup.workspaces.map((w) => (
                    <option key={w.id} disabled={w.online && !web} value={w.id}>
                      {w.label}
                      {w.online ? " · GitHub (requires internet)" : ""}
                    </option>
                  ))}
                </select>
              )}
              {!workspaceId && (
                <small>
                  {setup.allowFolder
                    ? "Optional · search a server folder in place"
                    : "Server browsing is unavailable. Check the workspace root on the Linux broker."}
                </small>
              )}
            </>
          )}
          <label className="check">
            <input
              type="checkbox"
              checked={web}
              disabled={!setup.allowWeb}
              onChange={(e) =>
                change({
                  web: e.target.checked,
                  workspaceId:
                    !e.target.checked && setup.workspaces.some((w) => w.id === workspaceId && w.online)
                      ? undefined
                      : workspaceId,
                })
              }
            />
            Enable internet access
          </label>
          <small>
            {!setup.allowWeb
              ? "Web search is disabled by the broker."
              : web
                ? "OpenAI web search may send queries to search providers. Avoid confidential material."
                : "Use OpenAI web search when needed."}
          </small>
        </fieldset>
      )}
    </>
  )
}
export function Disclosure({ ask }: { ask: () => void }) {
  return (
    <div className="disclosure">
      <p>
        OpenAI receives your prompt, questions and tool results. Calls share audio and transcripts with
        the broker. Optional video goes directly to OpenAI. Spoken descriptions may appear in saved
        history. Agent and tool charges are separate from call charges.
      </p>
      <button className="btn" onClick={ask}>
        Ask agent
      </button>{" "}
      <small>Text only · no mic</small>
    </div>
  )
}
