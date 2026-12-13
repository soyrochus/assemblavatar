# 003 · Live conversation and local history

**13 December 2026 · Assemblavatar Chat**

A person should be able to follow a conversation while the avatar speaks, read a complete report when needed and return to an earlier answer without interrupting the call. A long session must cost about the same to display as a short one.

This proposal updates [002](002-spec-incorporate-agent-sdk.md) for agent sessions. It supersedes the earlier limits on retained results, the full result event and the prohibition on optional local history. Ordinary calls, the offline demo, Studio, microphone gating, workspace permissions and the avatar format stay unchanged.

## 1. Conversation and delivery

- Present a single chronological timeline with timestamps and distinct labels for the caller, avatar, agent activity and verified reports. Include spoken exchanges that trigger no agent task. Caption visibility on the avatar is an independent choice.
- The broker groups deduplicated sideband transcript fragments in timestamp order. Notify readers at most once every 200 ms during a continuous turn. Save pending text before dependent work or shutdown. Do not copy the same spoken question into a second typed bubble when Live delegates it. A speech summary sent to Live is never proof of what the avatar said.
- Keep the caller’s speech in one bubble through pauses of up to 2.5 seconds, measured between audio timestamps. A longer pause or a speaker change starts a new bubble. Normalize whitespace in spoken input and preserve typed line breaks. The avatar keeps its existing 650 ms idle timer. Display grouping never delays delegation, speech or interruption.
- Save a caller draft after 2.5 seconds without a fragment. A late continuation can extend the preceding caller bubble in live and saved views without rewriting history. The optional `userJoin` field on a caller entry or draft gives the separator to use when the previous entry is also caller speech. An empty string joins parts of a word and a single space separates words. Without this field, start a new bubble. Keep the original positions for pagination.
- Record typed submissions, corrections, actual workspace or web activity, terminal notices and verified results. Show the current task status and approval controls even if history is collapsed or the person is reading older content. Keep progress factual. Exclude raw tool output, prompts from tools, internal reasoning and speculative model text.
- Commit a result before announcing it. The client accepts its compact notice and immediately sends the existing task, revision and result receipt. This works even if the answer is collapsed or a page fetch fails. Preserve the five-second receipt limit, speech holds, cancellation, console-only preference and existing failure receipts. Reading history never triggers speech.
- Keep the existing authenticated event stream and generation/sequence recovery. Reconnection restores the latest history position and current task state. Snapshots and replay never include full documents or cause a second spoken answer.

## 2. Storage and privacy

Separate three responsibilities.

| Responsibility | Scope and lifetime |
| --- | --- |
| Conversation archive | Broker-owned SQLite records, keyed by session and chronological position. Keep complete verified results separately from small timeline entries. |
| Model context | Bounded recent exchanges and a compact summary of older answers in this session. Retrieve an earlier result explicitly by ID for a follow-up. Never replay a saved conversation automatically to a model. |
| Browser | A small page window, current status, draft and expanded content in memory. Keep credentials, history and results out of browser local storage. |

Use Bun SQLite behind a provider-independent conversation interface. Keep database code out of the OpenAI adapter, shared renderer and audio path. Use indexed keyset pagination. Each entry has a stable monotonically increasing position, timestamp and kind. Store the source list and Markdown once per result. Atomically associate its index entry with that result.

`ASSEMBLAVATAR_CHAT_HISTORY_DAYS` is a server setting, resolved from the OS, working-directory `.env`, per-user configuration and then the default. Zero (default), empty or invalid selects session-only storage. Use SQLite in memory and delete that conversation on end, disconnect expiry or shutdown. The existing session and usage timeouts are independent of retention.

An operator may choose 1–365 days of local retention. Indicate the setting before the first message. Save in a private application data directory outside the selected workspace, on Linux under `$XDG_DATA_HOME/assemblavatar/chat/history.sqlite` or `~/.local/share/assemblavatar/chat/history.sqlite`. Never make the database available through workspace tools or the web bundle. Use restrictive filesystem permissions. Fall back to session memory if opening private storage fails. Close the session if a later commit fails. Data is readable to the OS account. Do not claim encryption or guaranteed physical erasure.

Bind archives to the local subject and a browser-specific opaque identifier in an HttpOnly, SameSite cookie when persistence is enabled. Keep only a digest as owner. Without that browser credential, fail closed for archive access. Keep live access protected by the existing subject and bearer token. No public hosted history endpoint. Clean up expired archives on startup and during use. Allow inspecting and deleting completed conversations without resuming the model, opening the microphone or granting prior workspace permissions. Disabling storage stops opening the database. Existing archives remain on disk until deleted or purged when retention is active again.

Never record raw audio, avatar media, API keys, session credentials, approval secrets, tool arguments, private reasoning or whole workspace files in history. Conversation text and citations can themselves be sensitive. Clear results invalidates running work, pending speech, history, summaries, client caches and stale reads for this session. End releases live resources even with persistence enabled. Neither action can recall content already sent to a provider.

## 3. Transport

Use strict same-origin JSON POST routes under `/api/v1/agent` with no-store responses. Use the existing authenticated session namespace for active reads. Version 4 of the agent catalogue advertises the effective retention setting. Deploy the broker and Chat together.

| Operation | Input | Output |
| --- | --- | --- |
| `sessions/{id}/history` | Optional exclusive `before` or `after` position | A chronological page of up to 20 entries, newest by default, with the current end position |
| `sessions/{id}/result` | Result ID | Complete Markdown, verified links and named feeds used for rendering |
| `sessions/{id}/sources` | Result ID | Source titles, links, named feeds, revisions and line ranges |
| `archive` | Optional older-page cursor | Completed conversations belonging to this browser |
| `archive/{id}/history`, `result`, `sources` | Same read requests | Read-only access for the archive owner |
| `archive/{id}/delete` | Empty object | Remove this completed archive and dependent records |

Validate request shapes and ownership before reading. An expired or out-of-scope identifier reveals no other conversation. The stream carries small history change notifications and result headers with ID, outcome, title, summary and citation counts. When open and following, request only newly added rows. Coalesce bursts. A hidden panel fetches no pages or documents. Bound browser work independently of the replay buffer. Abort superseded requests, discard stale replies and provide retry for failed reads.

## 4. Interaction and rendering

1. Open at the newest entry. Follow updates when close to the bottom. For long answers show a short summary with separate controls for the complete answer and sources. Reuse the restricted Markdown renderer, approved links, copy and section explanation behaviour.
2. Scrolling up pauses following. Preserve the first visible entry when prepending earlier pages. Show a floating new-message count or **Jump to latest** control. Keep the composer, task cancellation, approvals and microphone controls usable throughout.
3. Keep up to three 20-entry pages in the browser and one expanded document. Load older and newer pages near their boundaries, with accessible button alternatives. Virtualize offscreen content and release expanded documents when closed or evicted. Reopening the console returns to the latest messages. Preserve an unsent draft across collapse.
4. Saved conversations use the same timeline reader without agent actions. Confirm deletion. Handle empty, loading, error and expired states. Keep keyboard navigation, narrow layouts and accessible status announcements usable.

## 5. Acceptance

- Exercise a session with more than eight answers and a synthetic history of thousands of entries. Verify ordered bidirectional pages, bounded rendering, older result retrieval and no full bodies in events or history pages.
- Cover session-only cleanup, opt-in restart recovery, expiry, authorization, deletion, malformed cursors, clearing and stale references. Verify earlier answers remain retrievable while model input remains bounded.
- Test live user and avatar utterances without delegation, duplicate suppression, collapsed receipt and voice delivery, failed searches, reconnect and cancellation. Confirm history reads never call a model.
- In the browser test follow mode, paused scrolling, jump to latest, reopening, draft preservation, on-demand requests, source safety and mobile layout. Run existing checks for configuration, ordinary voice, offline Chat and Studio. Use simulated services and synthetic conversation data.
