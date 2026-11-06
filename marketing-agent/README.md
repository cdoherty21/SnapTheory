# SnapTheory Marketing Agent (local MVP)

A no-subscription content drafting and approval tool for SnapTheory. It reads the public Edge Finder feed, prepares X drafts from qualifying edge records when available, and otherwise creates clearly labeled evergreen product-education posts.

## Requirements
- Node.js 20.10+
- Internet connection to read https://snaptheory.app/data/edges.json
- Optional: Ollama installed locally for local copy editing. No cloud AI API key is required.

## Run on Windows
1. Open PowerShell in this `marketing-agent` folder.
2. Run `node server.mjs`.
3. Open http://127.0.0.1:4177.
4. Click **Generate drafts**, edit, approve, then open the X composer to publish manually.

No dependencies or npm install are required. Drafts are saved in `queue.json` on your computer.

## Optional local AI (free)
Install Ollama, then in PowerShell run:
```powershell
ollama pull qwen2.5:3b
ollama serve
```
In a second PowerShell window, start the agent with:
```powershell
$env:OLLAMA_MODEL="qwen2.5:3b"
node server.mjs
```
If Ollama is not installed or running, the app still generates deterministic template drafts from source data.

## Configuration
- `SNAPTHEORY_DATA_URL`: defaults to the public Edge Finder JSON feed.
- `OLLAMA_URL`: defaults to `http://127.0.0.1:11434`.
- `OLLAMA_MODEL`: defaults to `qwen2.5:3b`.
- `PORT`: defaults to `4177`.

## Important limits
- This MVP does not connect to the X API, scrape X, auto-post, or bypass platform restrictions.
- Publishing remains manual via the X composer. The agent does not promise profit or invent live betting picks.
- It only promotes a live market insight if the SnapTheory feed includes a qualifying edge record. If not, it falls back to evergreen product education.
- Verify each market price and source timestamp before publishing. A stale edge should not be presented as current.
- No automated performance/conversion attribution is included yet; add analytics after the initial workflow is tested.

## Next development steps
1. Integrate a first-party SnapTheory content endpoint with explicit freshness and provenance fields.
2. Add an approved content calendar and Windows Task Scheduler daily run.
3. Add opt-in click/conversion tracking using privacy-conscious first-party analytics.
