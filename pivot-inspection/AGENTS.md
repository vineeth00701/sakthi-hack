<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.

## What Lovable manages

Rules outside this block are the project's own. Change the pieces below in
Lovable, not by hand. With the [Lovable MCP](https://mcp.lovable.dev)
connected, `send_message` asks Lovable to do it; otherwise ask the user to
use the editor.

- **Database.** Do not add or edit `supabase/migrations/` or `drizzle/`.
  Ask Lovable to change the schema.
- **Generated files.** Do not edit a file whose header says it is automatically
  generated.
- **AI gateway.** Keep model calls on Lovable's gateway, and keep
  `LOVABLE_API_KEY` out of browser code.
- **Connectors.** Lovable provides native connectors. `list_connectors` shows
  which are enabled; `get_connector_setup_url` only returns the dashboard link. When a
  connector is enabled, calls go through the connector gateway and need
  `LOVABLE_API_KEY`. When Lovable does not provide one, users can bring their
  own key and store it in Secrets.
- **Secrets.** Lovable manages them. Do not put secret values in the repo.
<!-- LOVABLE:END -->

## Project rules

- The inspection workspace UI is an imperative port of the original app: `src/lib/pivot/workspace.ts` drives the static markup in `src/routes/workspace.tsx` (URL `/workspace`; `/` is the landing page) by element id, and new UI reads workspace state from that DOM rather than editing `workspace.ts`. Keep that route component stateless (session-driven UI goes in child components) so React never re-renders over DOM the workspace owns.
- Metrology rules (parsing, ISO 2768-m limits, release gate, revision compare) live in pure modules under `src/lib/pivot/` with tests in `src/test/pivot-rules.test.ts`; keep them free of DOM and network code so they stay testable.
- Drawing reading runs server-side through the Lovable AI Gateway in `src/lib/analyze.server.ts` and requires sign-in, because each read spends AI credits. The original Python reader is not part of this app.
- Release locking and the release gate are enforced by a database trigger on `inspection_layouts`, not only in the UI, so a released layout cannot be changed by any client.
- The original stylesheet is appended to `src/styles.css` with its own CSS variables (`--bg`, `--panel`, `--ink`, `--dim`…); avoid class names that are also Tailwind utilities (e.g. `table`).
