# Adding or updating a project with Claude

Claude adds a project to the portfolio, or updates it, through the **MCP server of the site** (`https://bergmann-florian.ch/mcp`): from Claude Code opened in the project folder, or from claude.ai. It reads the existing projects and the skill catalog, then proposes a full project sheet. Nothing is published until I accept the proposal on the site.

The writing rules (lengths, languages, technology names, privacy) are sent by the server itself when Claude connects: they live in `INSTRUCTIONS` and the tool descriptions of `src/lib/server/mcp/server.ts`. Keep them in sync with the project editor (`src/lib/components/edit/ProjectEditor.svelte`).

## Connect (once)

The server is protected by OAuth: no token to copy. Claude registers itself, I sign in to the site (password + code) and click **Authorize**.

- **Claude Code** (all folders, the VS Code extension included), in a terminal:

  ```sh
  claude mcp add --transport http --scope user portfolio https://bergmann-florian.ch/mcp
  ```

  Then `/mcp` in a chat, pick `portfolio` and authenticate: the browser opens the sign-in, then the authorization screen.

- **claude.ai**: Settings › Connectors › Add custom connector, URL `https://bergmann-florian.ch/mcp`, OAuth client "Register automatically". The site asks for the sign-in and the authorization.

The site header button **Proposals** › **Connected apps** lists the authorized apps and disconnects them. An app can only read projects and drop proposals. After a change of the tools, refresh the connector (claude.ai) or reconnect (`/mcp` in Claude Code).

## Use

In a chat opened in the project folder (or with the connector enabled on claude.ai):

```text
Ajoute ce projet à mon portfolio avec l'outil portfolio.
```

or, for a project already in the portfolio:

```text
Mets à jour la fiche de ce projet dans mon portfolio avec l'outil portfolio : <what changed>.
```

Claude analyses the project, asks about what it cannot infer, then calls `propose_project` with a summary of the changes. On the site, the **Proposals** button shows a badge: review the changed fields, pick the experience (personal project or a job) and the category of any new technology, then accept or reject.

## Tools

| Tool | Does |
| --- | --- |
| `list_projects` | Every project: name, personal or client, kind, year, status |
| `get_project` | The current sheet of a project, the starting point of an update |
| `list_skills` | The skill catalog by category, to reuse the exact names |
| `propose_project` | Proposes a new project or an update (full sheet + summary); replaces a pending proposal for the same project |
| `get_proposal` | Whether a proposal is pending, accepted or rejected |
