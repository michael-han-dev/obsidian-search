# Dowse
hyper fast local search and more for your obsidian

Dowse is an Obsidian plugin that finds notes by what they mean, not the exact words you typed, and runs entirely on your Mac. It adds a side pane next to native Obsidian Search, which stays the tool for exact keyword lookup. Filters such as `tag:`, `path:`, and quoted text narrow the results before they are ranked by meaning. The first beta searches only the active vault, and each Mac keeps its own index outside the vault. Dowse is an early beta. Install it with [BRAT](https://github.com/TfTHacker/obsidian42-brat) by adding `michael-han-dev/obsidian-search` as a beta plugin, or copy `main.js`, `manifest.json`, and `styles.css` from the [latest release](https://github.com/michael-han-dev/obsidian-search/releases) into `<vault>/.obsidian/plugins/dowse/`.

```mermaid
flowchart LR
  Q[Typed search] --> P[Parse request]
  P --> F[Filters]
  P --> T[Meaning text]
  F --> E[Eligible notes]
  E -. no meaning text .-> L[Matching notes, no model]
  T --> QE["Query embedding<br/>gte-small, on device"]
  N[Vault notes] --> PS["Passages<br/>Whole note up to 480 tokens<br/>otherwise 80-token passages"]
  PS --> PE[Passage embeddings]
  E --> VS[Exact vector search]
  QE --> VS
  PE --> VS
  VS --> TH[Relevance threshold]
  TH --> OUT[Notes with best passages]
```

Filters narrow the eligible notes before anything is ranked, and a search with only filters lists the matching notes without the model. Meaning text is embedded after a 150 ms pause in typing and compared against every indexed passage of the eligible notes. Each note ranks by its best passage, and notes below the relevance threshold are hidden. At indexing time, Dowse stores a single vector when the note body, title context and special tokens fit within 480 tokens. Longer notes use 80-token passages within Markdown headings, so a result can open at the matching section. Passages are embedded in the background as notes change. On Apple Silicon with macOS 14 or later, Dowse embeds semantic queries with native ONNX Runtime on one CPU thread. Passage indexing and query fallback use WebGPU when available, with WebAssembly as the CPU fallback. The CPU ranks the saved passage vectors.

You can read about Dowse's progress in the [CHANGELOG](CHANGELOG.md).

## Setting up concept search

Searches with words need a small language model that runs on your Mac. Filters such as `tag:`, `path:`, and quoted text work without it. Open the Dowse pane and choose **Set up concept search**. Dowse downloads the model once, checks each file against its published SHA-256 checksum, and then indexes your notes. You can search the indexed notes while indexing continues. If you previously installed BGE-small, open setup once to get GTE-small. Dowse then rebuilds the vault index with the new model.

- Model: [thenlper/gte-small](https://huggingface.co/thenlper/gte-small/tree/17e1f347d17fe144873b1201da91788898c639cd) at revision `17e1f34`, MIT license, 133 MB.
- If you can't download from Dowse, download `onnx/model.onnx` (save it as `model.onnx`) and `vocab.txt` from that revision yourself. Then choose **Import** on the setup screen and enter the folder that holds them. Dowse applies the same checks.

## Network use

Dowse uses the network only when you choose to set up concept search. It then downloads the two model files listed above from huggingface.co, run by Hugging Face, because the model is too large to ship inside the plugin. These requests carry no note text, search queries, or account details. Indexing and searching run offline afterwards. Dowse has no telemetry.

## Files outside your vault

Dowse keeps its index, model, and packaged native runtime in `~/Library/Application Support/dowse`, outside your vault. That way sync services never copy or merge them, and each Mac builds its own index. The folder holds one index per vault and one copy of the model shared by all vaults. On first use, native query search unpacks its executable, ONNX Runtime library, and license notices into the `native/` subfolder. Removing the plugin leaves this folder behind. Delete it with **Delete local data** in the Dowse settings, or remove the folder yourself. Dowse never writes inside your vault.

## Development

Requires Node 25 and Obsidian 1.14.4 or later in `/Applications`, opened at least once. The suites copy its newest app package from Obsidian's data folder. Python 3 with `tokenizers` and `onnxruntime` is needed only to regenerate the reference fixtures in `test/fixtures/`.

- `node scripts/fetch-dev-model.ts` downloads the pinned model into a revision-specific folder under `dev-assets/models/` and verifies its checksums.
- `python3 -m venv dev-assets/pyenv && dev-assets/pyenv/bin/pip install blake3==1.0.9` installs the second BLAKE3 implementation the tests compare against.
- `npm test` builds the plugin and runs the four end-to-end suites in a separate Obsidian. Its windows open behind your other windows and never take focus, and it leaves your own Obsidian, its settings, and its command-line socket alone. The setup suite serves the model from a local test server. All tests are end to end.
- `npm run setup-real` runs a fresh-install setup against huggingface.co. It needs the network.
- `npm run load -- <label> 1000` measures a 1,000-note generated vault against the latency and memory budgets. On Apple Silicon it also compares native CPU query latency and rankings with WebGPU.
- `npm run build` writes `main.js`, `manifest.json`, and `styles.css` to `dist/`. Building the native release requires arm64 Node and Xcode command-line tools on macOS. The first build downloads pinned ONNX Runtime 1.32.0 assets. The installed plugin uses the bundled runtime offline.
- `npm run release -- <version> --notes "<text>"` publishes those three files as a GitHub pre-release that BRAT installs. Set the version in `manifest.json`, `package.json`, and `package-lock.json`, then commit and push first. The script builds, refuses a build or notes that contain your home path, username, or git email, uploads, and checks the uploaded files against `dist/`. Add `--dry-run` to stop before publishing and `--stable` for a full release.
- `npm run try` opens a separate Obsidian on a generated test vault with Dowse and the model installed. `npm run try -- --setup` leaves the model out, so you can walk through setup there first.
- `scripts/eval/` holds the encoder comparison that chose the model. It needs a Python environment with `onnxruntime`, `tokenizers`, `numpy`, and `pyarrow`.

The plugin ID is `dowse`. The plugin code uses the [MIT license](LICENSE).
