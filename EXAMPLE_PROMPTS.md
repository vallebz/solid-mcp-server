# Example prompts for Claude Desktop with the Solid MCP Server

Here are some useful prompts you can copy into Claude Desktop to test the Solid Pod MCP server functionality.

> **Note:** Make sure the MCP server connection is configured in Claude (plug/hammer icon in the chat UI).

## 1. Read data (READ)

Public profile cards (WebIDs) on Solid are a convenient test target for the `read-solid-file` tool.

**Summarize a public profile:**

> "Please use your tool to read the Solid profile card at `https://uxuxe.solid.aifb.kit.edu/profile/card#me`. Who is this person and what information can you extract from the RDF data?"

**Extract a specific piece of information:**

> "Read the file `https://uxuxe.solid.aifb.kit.edu/profile/card#me`. Which people or groups are referenced there?"

## 2. Write data (CREATE / UPDATE)

> **Warning:** These commands typically require a Pod you control (e.g., at inrupt.net or solidcommunity.net) and appropriate write permissions for the target path. Alternatively, you must authenticate the server with a Solid client session for the agent. Otherwise the server will return `401 Unauthorized` or `403 Forbidden`.

**Create a simple text note:**

> "Please create a new file on my Pod at `https://uxuxe.solid.aifb.kit.edu/public/test-note.txt` with the content: 'Hello Solid! This is a test from Claude.' Set the Content-Type to `text/plain`."

**Store structured JSON data:**

> "Write the following JSON object to `https://uxuxe.solid.aifb.kit.edu/public/data.json`: `{ "app": "mcp-test", "version": 1.0 }`. Use Content-Type `application/json`."

## 3. Delete data (DELETE)

You need the appropriate write/delete permissions on the Pod for this.

**Delete the test file:**

> "Please delete the test file we created at `https://uxuxe.solid.aifb.kit.edu/public/test-note.txt`."

## 4. Read profile name

> "Tell me the name associated with the WebID `https://uxuxe.solid.aifb.kit.edu/profile/card#me` using your get-solid-profile-name tool."

---

## Troubleshooting with Claude

If something fails, ask Claude to inspect the HTTP status code:

> "There was an error when writing the file. Can you check which status code the server returned and tell me whether it indicates missing authentication (e.g., 401/403)?"
