# Building fast local search for Obsidian

I built Dowse to see how far I could push a local search engine on a Mac. Obsidian gave me a useful constraint. Anyone who remembers a distinctive word from a note already has a good way to find it. Keyword search. The search worth adding was semantic search (searching by meaning).

In the first beta, typing a query into Dowse took 195 ms at p95 to produce visible results on my test vault of 1,000 notes. I spent 150 ms of that waiting to see if the person was still typing. The engine had already done most of the expensive work. When a note changed, it split the Markdown into passages and computed a vector for each one. At search time it ran the model once for the query, compared the result with every eligible passage, and returned a ranked list of notes. The model, the vectors, the query, and the text all stayed on the Mac.

The interesting part of that result is where the work went. Someone had to pay for those passage vectors on the first install. Editing a title could invalidate dozens of them. A background inference already in progress could hold up the next keystroke, even with the model running off the UI thread. And timing a search in a vault this size left a separate question about whether the passage that came back was any good. Each of those concerns changed the implementation before I shipped it. [Dowse 0.0.1](https://github.com/michael-han-dev/obsidian-search/releases/tag/0.0.1)

## Deciding what to build beside native Search

The first plan was considerably larger. It called for searching local folders, a TypeScript service and CLI, a keyword index, and a model that could find semantically related text. I looked at qmd as an example of an existing local retrieval system. A stretch goal was to halve the wait for a warm search at comparable quality.

Moving the project into Obsidian changed what belonged in it. At one point the plan had three modes for literal, semantic, and mixed search. Mixed mode would have to decide how much influence to give an exact word match and when a later semantic result could move the selected row. The design also had a popup alongside the pane. Two clients could now issue searches against one model. A perfectly sensible review found that a newer request from the popup could displace a still-current request from the pane. The proposed fix was a pending query per client and fair scheduling between them.

Reading the modes back, I couldn't see a good reason to implement strict keyword lookup a second time. Obsidian already shipped the search box I'd use for an exact error message. I kept a single pane for concept search and a subset of filters people already knew. That removed an index, a ranking policy, and a scheduling problem. It also made the first milestone harder in a productive way. To show a meaningful result, the installed plugin had to run a real model. A mocked encoder or a working keyword demo would give me the wrong information about whether the design was viable.

I narrowed the beta to Markdown in the active vault on an Apple Silicon Mac. Files outside that vault, arbitrary document formats, and a standalone service each introduced their own decisions about access, extraction, and navigation. Inside a vault, a result had a concrete contract I could test. It named a file, displayed text from that file, and opened it at the location that supplied the match. This contract is why source coordinates and revisions appear so early in what otherwise looks like a vector search problem.

## The first installation determined the runtime

A public Obsidian plugin ships as JavaScript, a manifest, and an optional stylesheet. A model running happily in a Python environment on my machine established very little about what a reader could install. I bundled the WebAssembly backend of ONNX Runtime into the plugin's JavaScript. Its roughly 14 MB WASM binary compressed to about 3.65 MB. For the first milestone I imported the weights for e5-small-v2 from disk. That let me prove the execution path before committing to a model or designing the download experience. [Build script](https://github.com/michael-han-dev/obsidian-search/blob/0.0.1/scripts/build.ts)

I checked the two places where an implementation can produce a plausible ranking for the wrong reason. First, the TypeScript tokenizer had to produce the same token IDs as the Hugging Face reference. It splits punctuation, normalizes accents, and looks up the longest WordPiece prefix, using continuation pieces for the rest of a word. One subtlety is lowercasing a Unicode code point at a time. Lowercasing a whole JavaScript string can apply the Greek final-sigma rule and send a different sequence into the vocabulary lookup. The eventual installed-plugin check compared 493 reference texts, where exact agreement was a reasonable requirement.

Second, I fed identical token IDs to the WASM runtime and to Python ONNX Runtime and compared the pooled vectors. For the initial encoder, the largest difference across eight sample texts was about 1.8 × 10⁻⁷. This separated tokenizer mistakes from inference mistakes. Changing the token sequence can legitimately change a vector by far more than numerical differences between two runtimes. A top-result assertion alone would have hidden both errors on an easy query. [Tokenizer](https://github.com/michael-han-dev/obsidian-search/blob/0.0.1/src/core/tokenizer.ts) · [Independent embedding reference](https://github.com/michael-han-dev/obsidian-search/blob/0.0.1/scripts/reference/embed.py)

The first live run still opened a completely empty pane. My result-opening method was called `open()`, which overrode Obsidian's own view lifecycle method. Calling the pane's initialization manually made everything appear, a useful clue that the host had never called it. Renaming the method to `openResult()` fixed the integration. The next check typed a query, pressed Enter, and read the line where the editor landed. That one operation exercised packaging, worker startup, inference, ranking, display, and navigation through the same entry point someone would use. [First installed search pane](https://github.com/michael-han-dev/obsidian-search/commit/1353325)

## Building an index that could open the right paragraph

A daily note can contain a meeting, a recipe, and a repair estimate. Giving the whole note one embedding makes the meeting compete with dinner for how the file is represented. Titles alone present the opposite problem. A file called `2026-09-19.md` carries almost no information about what happened that day. I chose passages as the unit passed to the model, files as the unit returned to the reader, and the highest-scoring passage as the file's score.

The Markdown adapter walks the original lines. It skips frontmatter for embedding, tracks the heading hierarchy, ends paragraphs at blank lines, and keeps fenced code together as a block before applying the token budget. A block holds a heading path and a span into the source. A passage can combine adjacent blocks in the same section if they fit. Crossing a heading starts a new group. A heading called “Risks” under “Beacon” gives a paragraph context that the same heading under “Atlas” would change. Including the title, aliases, and heading path in the model input preserves that distinction.

The exact text sent to the model and the exact text shown to the reader serve different purposes. I can prepend the title to ten passage inputs without pretending the author wrote it ten times. A result keeps the file revision plus one-based line numbers and zero-based UTF-16 columns into the source. UTF-16 matters because the editor and JavaScript strings use those units. Counting UTF-8 bytes after an emoji can put the cursor several positions away from the match. The pane reconstructs its excerpt from the source span. It checks the revision again when someone opens the result. If the file has changed since that row was built, Dowse opens the file at the top and explains why. [Markdown extraction](https://github.com/michael-han-dev/obsidian-search/blob/0.0.1/src/core/markdown.ts) · [Opening a result](https://github.com/michael-han-dev/obsidian-search/blob/0.0.1/src/plugin/view.ts)

With the first index working, I had to decide where it lived. Putting it beside the plugin in the vault would let a sync service copy it to a second Mac. That sounds attractive when computing the index takes minutes. But even if I edit on only one device at a time, the other Mac sees the arriving edit and starts updating its own index. Both computers can now write the same derived file. A perfectly readable copy may describe yesterday's version of the notes, and a file being transferred can arrive separately from the notes it describes.

I gave each Mac one index per vault under its application support directory and shared one copy of the model across vaults on that machine. The directory name includes a hash of the vault's canonical path. A symlink to an existing vault resolves to the same index. Renaming the vault folder incurs a rebuild. This is a trade I can explain to a user. Each Mac pays for its own first indexing, sync moves the Markdown, and deleting Dowse's local data leaves the notes intact. It also means uninstalling a plugin and reclaiming its model and index are distinct operations, so the settings include a deletion control.

## Why I kept an exact scan

By the end of the first milestone, the retrieval loop was small enough to inspect directly. The shipped model produces a normalized 384-dimensional vector per passage. Both query and passage have unit length, so their dot product gives the cosine similarity. Each note stores its passage vectors consecutively in a `Float32Array`. Here is the inner part of the shipped loop. [Exact search implementation](https://github.com/michael-han-dev/obsidian-search/blob/0.0.1/src/core/search.ts)

```ts
let score = 0;
const row = i * dimensions;
for (let d = 0; d < dimensions; d++) score += query[d]! * source.vectors[row + d]!;
if (top.length === passagesPerFile && score <= top.at(-1)!.score) continue;
```

The engine keeps the three best passages seen for the current note. A fourth passage that scores below all three needs no insertion. Once every eligible note has a score, the engine sorts the files by their best passage, breaking ties by path, and reconstructs text only for the requested results. The search response can carry three supporting passages per file. The beta pane renders the best one. That difference matters when testing what a reader can actually see.

The unit of scale here is passages times dimensions. In the final pilot, an unfiltered search over 4,485 passages meant 1,722,240 multiply-accumulate steps and about 6.9 MB of vector values to read. Those are counts derived from the index shape. They say nothing by themselves about elapsed time on a particular CPU. They did tell me what an approximate index would buy. It could reduce the number of candidate passages visited, at the cost of index construction, maintenance on edits, and the possibility of skipping a relevant passage. With an exact scan, I could reproduce every score and investigate a bad ranking without first establishing whether the engine had visited the right paragraph.

I also needed a reference implementation against which to judge any future speedup. For example, retrieving the globally nearest passages and then discarding files outside a requested folder can yield an empty page even when that folder contains excellent matches. In an early SQLite experiment, post-filtering the global top ten produced zero eligible hits in a 25-note fixture. Restricting the search first produced four. The same error is available to a much more sophisticated vector index. I kept exhaustive scoring over eligible passages until I could show a workload where it missed a user-facing budget.

## Making filters behave like Obsidian's

The next milestone brought Obsidian's metadata and the model into the same query. Consider `"Beacon" what could go badly wrong`. The quote is a mandatory file-level predicate. The words after it are the text to embed. Two project files can both have a section about risks, yet only files containing “Beacon” in the accepted locations should participate. If the user deletes the question and leaves the quote, the query changes character. Dowse can answer it immediately, even on a fresh install with no model.

```mermaid
flowchart TD
    A["Search box"] --> B["Parse constraints and relevance text"]
    B --> C{"Any relevance text?"}
    C -->|No, filters only| D["Filter current documents and sort by title"]
    C -->|Yes| E["Wait for typing to settle and embed the query once"]
    E --> F["Apply constraints and select fully embedded notes"]
    F --> G["Score every eligible passage"]
    G --> H["Rank files by best passage and apply cutoff"]
    H --> I["Show the best excerpt and its source location"]
```

For file, path, tag, and property filters, I can often reject a note using metadata alone. The filter compiler orders those checks before predicates that need the file text. It lowercases a file's text lazily and reuses that value if a second text predicate needs it. All the predicates must pass. With words to rank, the engine embeds the query, determines the eligible files, and then starts scoring. With only filters, the same document model can include a newly read note whose passages are still waiting for the encoder. Results have a deterministic title and path order. [Query parser](https://github.com/michael-han-dev/obsidian-search/blob/0.0.1/src/core/query.ts) · [Filter implementation](https://github.com/michael-han-dev/obsidian-search/blob/0.0.1/src/core/filter.ts)

Compatibility took more work than the syntax suggests. I wanted `tag:work` to find `#work/project` and exclude `#workshop`. Writing a regex for tags would have meant reproducing Obsidian's decisions about where in Markdown a tag is legal. Instead I used its metadata cache as the source of tags, properties, and aliases. Automated probes compared native Search with Dowse on a scratch vault, including unusual punctuation and Unicode. One probe found that normalizing two visually identical accent sequences made Dowse match a tag that native Search excluded. The compatible implementation lowercases the tag and preserves that distinction.

Text matching has its own rules. In a note body a quoted phrase needs a word boundary at either end. In a filename a matching substring suffices. The exclusion `-draft` can match inside a longer word in either the filename or the body. Folder names belong to the path filter. Frontmatter remains available to literal filters even though the passage builder skips it. I retained each note's raw text once and stored spans for blocks and passages, allowing all these behaviors to share the same bytes. This also fixed an earlier representation that had accidentally serialized passage text twice.

A quote can make a file eligible because it occurs in the filename, while a completely different paragraph in that file gives the best semantic answer. That behavior is useful for the Beacon example. It is less satisfying when the reader expects to see the quoted words highlighted under every result. Those are two separate requirements. The beta enforces the quote for the file and chooses the excerpt by its semantic score. [Installed filter comparisons](https://github.com/michael-han-dev/obsidian-search/blob/0.0.1/scripts/live/check-m2.ts)

## Keeping the index current while notes change

The engine needs three answers to “is this the same thing?” A path identifies the source within this vault. A BLAKE3 digest of the note text identifies the revision whose coordinates I can safely open. A third key identifies work the encoder has already done. Conflating any two creates a bug. A file can keep its path while its contents change. Two files can have identical bodies under different titles. Moving a file to another folder can change its path while leaving every token the model sees identical.

The plugin accumulates dirty paths from vault and metadata events. After 300 ms of quiet, or at most two seconds from the first change, it reads the current state of those paths. Reading at flush time matters for atomic saves, where Obsidian might report a deletion followed shortly by a creation. Reads and posts run in order so a slow earlier read can't arrive after a newer one. A failed read remains eligible for retry. A batch delivers changed files and removals together, which gives the engine both sides of a move while the old vectors are still available for reuse.

```mermaid
flowchart TD
    A["Vault and metadata events"] --> B["Batch paths and read current files"]
    B --> C["Compare revision and metadata"]
    C -->|Unchanged| D["Keep indexed note"]
    C -->|Changed| E["Retire old vectors and mark note pending"]
    E --> F["Build passages and hash exact model inputs"]
    F --> G{"Vector available for this input?"}
    G -->|Yes| H["Copy existing vector"]
    G -->|No| I["Run one passage inference"]
    H --> J["Publish note when all passages are ready"]
    I --> J
    J --> K["Write a snapshot after indexing settles"]
```

Hashing the paragraph text alone would make the cache especially effective and quietly wrong. The actual key includes the ordered token IDs of the assembled input and a fingerprint of the encoder. The fingerprint covers the pinned model and vocabulary, prefixes, template revision, pooling, normalization, precision, and dimensions. A heading-only edit can change one section's vectors. A title change can change them throughout the note. Conversely, two files with identical full inputs can share the inference even while they retain different paths and navigation targets. A change to Markdown extraction can require re-examining every note and still cost zero inferences if it produces the same model inputs. [Encoder fingerprint and embedding key](https://github.com/michael-han-dev/obsidian-search/blob/0.0.1/src/core/encoder-spec.ts)

When a changed revision enters the engine, its old vectors leave the searchable set. I keep reusable values separately and mark the new revision pending. It becomes eligible for semantic search once all its passages have vectors. That creates a short interval when a file can disappear from semantic results after an edit. I preferred that to offering an excerpt I already knew came from an obsolete revision. During bulk indexing, the pane can say how many eligible notes were actually searched. A restrictive filter might be fully covered while the rest of the vault is still indexing.

There is another race inside a single passage. The worker can await inference and receive a change or deletion affecting the source it was working on. Before storing the answer it checks that the current entry is still the exact pending state that requested it. This guard in the shipped worker prevents an old inference from publishing into a new revision. Query answering has the complementary rule. Once the query vector is available, eligibility, scoring, and coverage are computed synchronously against one index state. [Engine implementation](https://github.com/michael-han-dev/obsidian-search/blob/0.0.1/src/worker/engine.ts)

```ts
if (this.sources.get(id) !== state) return;
state.vectors.set(vector, state.next * dimensions);
state.next++;
```

For persistence I used a metadata file and a flat file of 32-bit floats. Dowse writes the floats under a fresh name, writes a temporary metadata file pointing at them, then renames the temporary file over `index.json`. Old vectors can be removed afterward. If the process exits between writing the new vectors and publishing the pointer, the previous metadata still names its own vectors. On restore the reader checks the expected filename shape, vector dimensions and counts, extraction information, and bounds of source spans. A malformed span once survived restoration and threw only when someone searched. Checking it at load time lets Dowse rebuild while the vault is still the authoritative copy. [Storage publication](https://github.com/michael-han-dev/obsidian-search/blob/0.0.1/src/plugin/storage.ts) · [Snapshot validation](https://github.com/michael-han-dev/obsidian-search/blob/0.0.1/src/core/snapshot.ts)

A valid snapshot can also be stale. On startup, restored results wait for reconciliation with the vault. A test edited a note with Obsidian closed and searched across startup. The observable sequence was an absent result followed by the new revision. Restoring an unchanged vault, on the other hand, took zero passage inferences. The simplest part of this design still has a scaling cost. Once indexing settles, Dowse can rewrite the whole snapshot even for a small edit. Reusing all but one embedding saves model time while still incurring that disk write.

## How I used agents to test the installed plugin

Coding agents did much of the automated testing. I had them install each build into a separate Obsidian, generate fixture vaults, drive Settings and the search pane, edit files, restart the host, and inspect results. Partway through the build I asked to move the checks into that environment and remove the standalone unit tests. The empty-pane failure was a good example of why I cared about the boundary. My question was whether the *packaged* tokenizer, workers, model, and host could collectively deliver a usable search.

For behavior the UI couldn't distinguish, I added small observables. A passage inference counter distinguishes a correct edit that embedded one paragraph from an equally correct edit that re-embedded the entire vault. A worker probe returns the tokenizer IDs and embedding values from inside Obsidian for comparison with the independent reference fixtures. The live checks could now distinguish a rebuild, a cache hit, and a stale answer even if the first result looked identical in all three cases. [Core live suite](https://github.com/michael-han-dev/obsidian-search/blob/0.0.1/scripts/live/check.ts) · [Everyday searches](https://github.com/michael-han-dev/obsidian-search/blob/0.0.1/scripts/live/check-everyday.ts)

The test host needed checks of its own. A separate profile still allowed a test window to take focus on my Mac. The updater changed the app version on restarts, and the test instance could take over the CLI socket belonging to my real Obsidian. A wrapper in each test profile now opens its windows inactive, keeps the updater out of the run, and assigns the profile a private socket. A sampler observed the frontmost app about 2,300 times during a suite run and never saw a test Obsidian. This made repeated agent-driven runs practical while I was using the machine. [Test host wrapper](https://github.com/michael-han-dev/obsidian-search/blob/0.0.1/scripts/live/test-obsidian.cjs)

Automation also introduced a bias. The agent that wrote fourteen early queries had written the notes containing their answers. All fourteen ranked the intended note first. Later, some everyday searches were reworded after seeing their results. Those fixtures were valuable regression checks. Treating them as independent evidence about what other people would find in their own vaults would overstate the result. Before choosing a model, I needed a set where a miss would stay a miss.

## Choosing the encoder with the search pipeline attached

I froze a development set with eight paraphrases, a literal-plus-semantic search, and deliberately unanswerable questions. The paraphrases had a target passage in an uninformatively named file and a distractor with plausible vocabulary. A question about water coming through from the flat above should find an untitled clipping about a neighbour's washing machine and who pays for the damage. A plumber's quote for a dripping kitchen tap is a reasonable related document and a poor answer. Scoring just the title or judging only whether a water-related file appeared would make this task much easier than the search I wanted to ship. [Frozen paraphrase fixtures](https://github.com/michael-han-dev/obsidian-search/blob/0.0.1/test/fixtures/paraphrase.ts)

I wrote the selection rule before comparing the candidates. A suitable license, a pinned full-precision ONNX artifact, a compatible tokenizer, memory limits, and single-passage inference time constrained the field. Among eligible models I counted development misses using Dowse's own passage builder and file ranking. For contenders tied there, I compared mean nDCG@10 on SciFact, NFCorpus, and FiQA. This metric rewards putting judged relevant material near the top of the first ten results. I treated scores within 0.01 as tied, then considered download size and inference time. Freezing the order prevented me from discovering, after seeing the table, that the dataset my favorite model won had been the most important one all along.

For the runtime comparison I timed 112-token passages using the plugin's single-threaded WASM backend in a standalone Node process. That was the longest input the first build produced. Base-size candidates took roughly 340–446 ms per passage. A user query cannot preempt an inference already running. Spending more than the entire 300 ms interactive budget on one background passage disqualified those models before their public benchmark scores could influence the choice. Extra-small candidates ran in roughly half the time of the small models but missed more development searches. The four remaining contenders each put the expected note first on 33 of 34 ranked queries. [Candidate selection code](https://github.com/michael-han-dev/obsidian-search/blob/0.0.1/scripts/eval/select.ts)

| Encoder | SciFact | NFCorpus | FiQA | Mean nDCG@10 |
| --- | ---: | ---: | ---: | ---: |
| e5-small-v2 | 0.688 | 0.325 | 0.375 | 0.462 |
| arctic-embed-s | 0.699 | 0.326 | 0.397 | 0.474 |
| bge-small-en-v1.5 | 0.713 | 0.343 | 0.404 | 0.487 |
| gte-small | 0.727 | 0.347 | 0.393 | 0.489 |

GTE and BGE finished inside the tie band. Their downloads both rounded to 133 MB and their passage times differed by about 0.3 ms. The selection script returned BGE-small-en-v1.5. I regard them as effectively tied on those criteria. A further observation in BGE's favor was the separation between good hits and questions with no answer, which matters if the pane is allowed to return nothing. [Public retrieval evaluation](https://github.com/michael-han-dev/obsidian-search/blob/0.0.1/scripts/eval/beir.py)

With BGE, the query gets a retrieval instruction prefix. Passages get the title, aliases, headings, and body. The encoder takes the first token's final hidden state and normalizes it to unit length. That change of model, pooling rule, and input format is exactly why model identity belongs in a persistent embedding key. A file of 384-dimensional vectors can have the expected byte length and still be meaningless beside query vectors generated under another configuration.

On the 33 development searches whose target ranked first, the lowest winning score was 0.542. Across eight questions with no relevant file, the highest score was 0.518. I set the cutoff at 0.53. E5 illustrates why that number can't travel between models. Its weakest correct winner scored 0.782 and its strongest no-answer hit scored 0.795. No single threshold separated those groups on that data. BGE's gap let me give the beta an explicit “No strong matches” state. Eight no-answer questions are a small sample, and choosing the cutoff on them uses up their value as an independent test.

The shared miss was “why do new customers stop using the product.” The desired meeting note explains that churn was concentrated in teams that failed to invite a second member. BGE placed it fourth and put a firmware rollback warning first, at 0.578. Raising the threshold enough to suppress the warning would also suppress some correct first-place answers. I kept that miss in the suite. It captures a limitation that a better cutoff alone cannot repair.

## Fitting indexing between keystrokes

Once I had selected an encoder, I revisited passage length inside Obsidian. Both interactive queries and background passages share one live inference session. The engine keeps the newest pending query and checks for it before beginning another background inference. That keeps a long queue of obsolete keystrokes from forming, but a query can still arrive one millisecond into a long passage. The latency of one indivisible call therefore mattered more to the interaction than the total throughput of a batch of ten.

One session and one thread are separate decisions. An early two-thread attempt failed while fetching the runtime's thread worker. Later, probing the installed host showed that Obsidian's workers lacked the cross-origin isolation the WASM backend requires for multithreading. I sized the work for one inference thread. Moving that thread off the UI kept the editor responsive. Query generations solved another problem. If a newer search superseded an outstanding request, the client could discard the older response when it arrived.

The 112-token limit had been provisional. At roughly 91 ms for a typical full passage it left little room inside the 100 ms target. Timing 3,334 passages in Obsidian put the cost around 0.80 ms per token over the measured range. Within a length band, the slowest observation reached 1.42 times the typical one. Applying that observed variation to candidate budgets gave me a way to choose without pretending I had a worst-case guarantee.

| Total input tokens | Typical full passage | Estimate at 1.42× typical |
| ---: | ---: | ---: |
| 112 | 91 ms | 129 ms |
| 96 | 78 ms | 111 ms |
| 80 | 65 ms | 93 ms |

Reducing the token budget can split an answer across passages and repeat more context. The development notes were too short to measure that effect. They produced the same rankings at budgets from 80 to 256 tokens. I ran the actual passage builder on longer public documents and ranked each document by its best passage. Moving from 112 to 80 tokens took SciFact nDCG@10 from 0.705 to 0.710 and left NFCorpus at 0.356. Both differences fell within the chosen tolerance. On the generated vault, the shorter passages increased the count from 3,326 to 4,485 and the total model input by about 6%. I accepted the extra indexing work to shorten the interval during which an interactive search could be stuck behind one call.

The beta's 80 tokens include two special tokens and up to 32 tokens shared by the title, aliases, and heading context. A passage using all 32 has 46 tokens left for the body. Long titles can crowd out heading context. When a block exceeds its remaining budget, the builder splits on lines, then within a line as necessary, and records the resulting columns. A 2,725-character single-line fixture produced ten passages. Queries targeting its beginning, middle, and end returned spans beginning at columns 0, 1,032, and 2,462. This is why simply truncating the model input would have been a correctness bug. A result could otherwise claim a source span containing words that never reached the encoder. [Passage builder](https://github.com/michael-han-dev/obsidian-search/blob/0.0.1/src/core/passages.ts) · [Passage and lifecycle checks](https://github.com/michael-han-dev/obsidian-search/blob/0.0.1/scripts/live/check-m3.ts)

The most expensive scheduling bug occurred *between* inferences. An early pilot started at about five notes per second. After roughly 90 seconds it dropped to 0.75. I suspected the extra worker that owned the model, but direct and nested worker experiments took 91 and 92 ms for the same inference. The engine was yielding via `setTimeout(0)` between passages. When the window was hidden, Chromium throttled those timers. Anyone leaving Obsidian in the background to finish its first index could hit the slow path.

I replaced the timer with a port message on a `MessageChannel`. The engine could return control to the event loop, receive a pending query, and resume without waiting for the hidden window's timer. Indexing fell from 872 seconds to 307 on the rerun. There was also a separate 470 ms passage in one run that I couldn't reproduce. Instrumenting inside the model worker and around its caller put the round-trip overhead below 2 ms. That narrowed down where the time went, but it didn't establish the cause of the outlier. In the final pilot the slowest of 4,485 passage inferences took 81 ms. [Worker scheduling loop](https://github.com/michael-han-dev/obsidian-search/blob/0.0.1/src/worker/engine.ts)

## Shipping the model and measuring what the user pays

The beta ships the inference runtime in the plugin and asks before downloading the weights and vocabulary from a pinned Hugging Face revision. The model download can resume after a connection drops or Obsidian quits. Each file must pass its SHA-256 check before installation. Local import goes through the same checks. Agents drove the setup pane against a local HTTP server that could interrupt a transfer, serve corrupt bytes, or refuse a connection. Separate fresh installs exercised the real download URL. In two recorded setups the transfer took 3.0 and 3.5 seconds on that connection. After setup, indexing and search need no network access. [Model acquisition](https://github.com/michael-han-dev/obsidian-search/blob/0.0.1/src/plugin/model-files.ts)

The on-disk model size told me surprisingly little about the memory cost of keeping search warm. In an isolated experiment the renderer occupied 683 MB after loading and indexing. Releasing the ONNX session left it at 683 MB. Terminating the worker dropped it to 168 MB. I therefore gave the encoder its own worker. The engine can terminate that worker after five idle minutes while retaining the searchable index and the ability to answer filters. The next semantic query recreates one session. This exchanges a measurable wake-up delay for memory that macOS actually gets back.

I measured the final build on a 24 GB M5 Pro using 1,000 generated Markdown notes, about 1.09 MB of source text. The load harness typed queries into the installed pane during indexing and again after it finished. The warm set repeated fourteen queries over three rounds. Query inference counters establish that those requests actually ran the model. Footprint is the renderer's macOS physical footprint relative to the same vault open in Obsidian without Dowse. These figures describe that machine, vault shape, and run. [Load harness](https://github.com/michael-han-dev/obsidian-search/blob/0.0.1/scripts/live/load.ts) · [Generated workload](https://github.com/michael-han-dev/obsidian-search/blob/0.0.1/scripts/load/notes.ts)

| What the user does | What the pilot measured |
| --- | --- |
| Enable concept search on a new vault | 133 MB of model files shared across vaults. First indexing took 217 s. The finished index occupied 10.9 MB. |
| Search while the first index builds | 218 ms p95 from last input to visible results across 62 searches, with coverage shown as notes became searchable. |
| Search with the index ready | 183 ms median and 195 ms p95 across 42 searches. Query embedding alone took 19 ms median and 30 ms p95. |
| Type only filters | 6.4 ms median and 9.6 ms p95 across 40 searches, with zero model calls. |
| Save a small edit without a backlog | Median 434 ms from save to searchable. All eight observed edits were searchable within 450 ms. |
| Keep the model loaded | 467 MB above baseline at steady state. The renderer's lifetime peak during the run was 808 MB above baseline. |
| Leave search idle and return | After release, 60 MB above baseline. The three wake-up searches took 767, 782, and 827 ms including typing delay. The pilot shortened the idle timer to exercise repeated releases. |
| Reopen an unchanged vault | Ready about 0.67 s after plugin load, with zero passage inferences. |

The larger corpus also changed the rankings. The query about rent and savings had found its target first in the small fixture. Among 1,000 notes the same target came nineteenth, inside the pane’s twenty-file limit but well below the first screen of results. The expected file for a sleep query disappeared from the returned list altogether. Adding hundreds of plausible competitors made the original fourteen questions harder without changing a word of their text.

One measurement in that table needed a correction before I trusted it. To measure freshness, the harness appended a sentence about frost to a gardening note. The edit was indexed, but its passage ranked fifth among nine in a note already full of frost advice. Waiting for that passage to appear among the engine's top three made a successful edit look stale. The corrected check queries a quoted marker unique to the revision along with the semantic query, then waits for the file to appear. Only the new embedded revision can qualify. Seven of the eight edited passages also appeared among the top three. Measuring both outcomes made the user-facing distinction explicit.

For someone deciding whether to install Dowse, the main trade is paying several minutes once per Mac and several hundred megabytes while the model is warm, in exchange for offline retrieval while they type. Someone who opens search twice a day will experience the wake-up numbers more often than the warm benchmark. Someone who searches repeatedly as they edit gets the warm path and mostly pays to re-embed changed passages. Either can use filters while the model is absent.

The largest vault I measured for this beta had 1,000 notes. The next scale decision is whether exact scoring or rewriting snapshots becomes expensive first on the planned 10,000-note workload. I'd measure them separately before introducing an approximate index. To judge quality, I’d have people look for passages in notes they actually wrote and record which results they opened. Those two measurements would tell me where another round of engineering would save someone time, whether that's shaving milliseconds off a scan or putting the paragraph they wanted one row higher.
