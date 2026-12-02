# Dowse vs. qmd on the blog’s 1,000-note vault

**Current result, December 1, 2026.** On 100 new searches of the same 1,000 notes, Dowse with GTE-small adaptive returned ranked files in **4.5 ms** at median and put an answer-bearing note first **76/100** times. qmd single-vector search with EmbeddingGemma took **10.2 ms** and succeeded **82/100** times. Dowse met the half-latency target on this run. The quality difference depended on what the user was looking for. [100-query results by search type](#100-query-comparison-on-the-same-vault)

## Original 14-query comparison

**Dowse did not halve the wait for a repeated search.** With both engines already running, the released CPU build of Dowse returned ranked notes in **20.3 ms** at p50, versus **25.0 ms** for qmd hybrid, a **19% shorter wait**. Halving it would have required 12.5 ms. Both put the expected note first on 10 of 14 queries. Hybrid put it in the top three on all 14, while Dowse missed two expected notes entirely in its top ten.

Two comparisons change how to read that result. For a **previously unseen query** on a warm engine, Dowse took **20.6 ms** and qmd hybrid took **1,547.9 ms** at p50. For the **closest match to Dowse’s retrieval method**, qmd’s single-vector SDK search took **6.1 ms** on repeats and ranked the expected note first on **13 of 14**. The blog can claim a large first-query advantage over qmd hybrid on this fixture. A general claim of twice the warm-search speed at comparable quality would overstate the evidence.

## Search time and quality

Times are milliseconds from submitting one complete query to receiving up to ten ranked files. Each cell gives **p50 / p95**. The first pass contains 14 distinct queries after a separate warm-up. The repeat column pools five more passes, for 70 requests per mode. Quality counts give the number of distinct queries whose expected file appeared within the stated rank.

| Search path | First pass, ms | Repeats, ms | Range of repeat-pass p50s, ms | Top 1 | Top 3 | Top 10 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Dowse, installed CPU build | 20.6 / 23.9 | 20.3 / 23.4 | 20.1–20.3 | 10/14 | 12/14 | 12/14 |
| qmd single vector, SDK | 6.9 / 9.7 | 6.1 / 8.7 | 5.7–6.3 | 13/14 | 14/14 | 14/14 |
| qmd `vsearch`, expanded vector search | 500.5 / 4,108.8 | 29.6 / 48.8 | 28.5–30.7 | 12/14 | 13/14 | 13/14 |
| qmd `query`, hybrid with reranking | 1,547.9 / 4,884.3 | 25.0 / 37.7 | 23.6–26.2 | 10/14 | 14/14 | 14/14 |
| qmd keyword, BM25 | 0.3 / 1.6 | 0.2 / 0.5 | 0.2–0.3 | 0/14 | 0/14 | 0/14 |

**The wait in Obsidian’s pane was 187.7 ms p50 and 201.0 ms p95** across one additional pass of all 14 queries. That clock starts at the final keystroke and ends on the animation frame after the results render. It includes the pane’s 150 ms typing delay. The blog’s earlier 195 ms p95 used this pane measurement. The qmd timings above exclude shell startup, output formatting and display. [Dowse load harness](scripts/live/load.ts) · [Pane measurement](src/plugin/view.ts)

**Why hybrid changes on repeats.** On the first pass, qmd’s stage timers measured a median of 497 ms for query expansion and 1,029 ms for reranking. Both stages reported a median of 0 ms on repeats, when qmd could reuse cached expansions and scores. Embedding still took a median of 14 ms on repeats. Dowse ran one query inference per search throughout. qmd’s single-vector SDK path embeds just the original query. Its `vsearch` command also searches model-generated variants. Keyword search returned zero files for all 14 natural-language queries. A one-word control, `bread`, returned ten files from the same index. [qmd source](https://github.com/tobi/qmd)

## Follow-up with Dowse on the GPU

Switching Dowse’s existing FP32 BGE model to WebGPU reduced repeat-request p50 from **20.3 to 16.9 ms** (17%) and p95 from **23.4 to 18.5 ms** on the same M5 Pro. The GPU build reused the original 1,000-note index. All 84 searches returned the same files in the same order as the CPU build. qmd’s single-vector SDK path was still faster at **6.1 ms p50**.

I also ran the new build with GPU access disabled and verified that Obsidian could not acquire a WebGPU adapter. With the same model, index and 70 repeated requests, moving embedding from the CPU fallback to the GPU reduced median embedding time from **14.5 to 10.9 ms**. Scoring and assembling results took **5.9 ms** in both runs. Median whole-request time for the fallback was **20.7 ms**. Median time from the last keystroke to a visible result moved from 187.7 to 185.0 ms. A separate instrumented search counted 308 WebGPU compute dispatches inside the encoder worker. The model weights, tokenization, ranking and 150 ms typing delay were held fixed. Each build ran in its own session. These timings measure the runtime change with full-precision weights. The benchmark did not test quantizing BGE.

A second run built a fresh GPU index and exercised the pane during and after indexing. All 1,000 notes became searchable in 51.7 seconds (217 seconds in the earlier CPU pilot). The 42 warm requests in that run also took 16.9 ms at p50. With the harness typing into the pane, last keystroke to visible results took 192.9 ms p50 and 197.6 ms p95. The pane timings varied between runs. The renderer used an extra 669 MiB when loaded and 1,117 MiB at peak, up from 467 and 808 MiB in the CPU pilot. These footprint measurements exclude the separate GPU process. One of 4,485 background passage embeddings took 102 ms, exceeding the 100 ms per-passage budget. The other load checks passed.

## Which notes the engines found

Each number is the rank of the fixture’s expected file. A dash means it fell outside the returned results. The expected file’s rank stayed the same across all six passes for every query and mode. The keyword column is omitted because it returned no files.

| Query | Dowse | qmd single vector | qmd vsearch | qmd hybrid |
| --- | ---: | ---: | ---: | ---: |
| avoid charging a customer twice | 1 | 1 | 1 | 1 |
| change a table without taking the site offline | 1 | 1 | 1 | 1 |
| how often should I feed the bread culture | 2 | 1 | 1 | 2 |
| tips for falling asleep faster | — | 1 | 2 | 2 |
| things to see in Tokyo | 1 | 1 | 1 | 1 |
| who to call when the main database goes down | 1 | 1 | 1 | 1 |
| why are my plant leaves going yellow | 3 | 1 | 1 | 1 |
| the woman who wrote the first computer program | 1 | 1 | 1 | 1 |
| the book about two systems of thinking | 1 | 1 | 1 | 2 |
| generic functions that work for any type in C plus plus | 1 | 1 | 1 | 1 |
| the warehouse that feeds sales dashboards | 1 | 1 | 1 | 1 |
| screening job applicants | 1 | 1 | 1 | 1 |
| how much money goes to rent and savings | — | 2 | — | 3 |
| marketing newsletter html | 1 | 1 | 1 | 1 |

The two Dowse misses were the designated sleep-hygiene and budget notes. Other generated notes also discuss sleep and rent. These counts measure recovery of one predetermined file per query. They do not grade every plausible answer, the highlighted passage, or performance on someone’s personal vault. Fourteen queries are too few to establish general quality parity. [Queries and expected files](test/fixtures/vault.ts)

## How to reproduce the workload

1. Use Dowse 0.0.1 at commit `1da02ff163adf8faffd020f3b430415dac8885cb` and install qmd with `npm install @tobilu/qmd@2.9.0`. This run used an Apple M5 Pro with 24 GB RAM, macOS 26.6.2, Node 25.2.0 and Obsidian 1.15.1 on November 19, 2026.
2. Write the output of `loadNotes(1000)` with its default seed of 1 into a fresh test vault. Point one qmd Markdown collection at that same directory. All 1,000 indexed qmd documents matched the vault files byte for byte, totaling 1,089,819 bytes. Dowse reported 1,000/1,000 notes embedded. qmd reported 1,001 chunks and zero embedding errors. [Vault generator](scripts/load/notes.ts)
3. Build Dowse and use the guarded background Obsidian harness to install the plugin and its BGE-small-en-v1.5 model. Open the pane and wait for ready. In qmd, run collection update and embedding with its default EmbeddingGemma model, query-expansion model and Qwen3 reranker. Start expanded-vector and hybrid search from separate copies of the embedded index with empty query caches. [Obsidian harness](scripts/live/harness.ts) · [Dowse encoder specification](src/core/encoder-spec.ts)
4. Keep each engine resident. Warm each path with `mountain walking boots`, exclude that request, then run the 14 fixture queries in order six times, one request at a time, with limit 10. Time the awaited Dowse plugin `search` call from inside the renderer. For qmd use `searchVector`, `searchLex`, and the installed command handlers’ retrieval functions `vectorSearchQuery` and `hybridQuery` with default ranking settings. Use the returned file paths to score each query. For the separate pane pass, type each query at 30 ms per character and read the pane’s recorded latency.
5. Compute nearest-rank percentiles, as the blog’s load harness does. With 14 observations, first-pass p95 is the slowest query. The five repeat passes show within-session variation. Engines ran in separate sequential blocks on one Mac. Separate launches, alternating run order and independent vaults were outside this measurement.

The local installation, benchmark drivers, per-request times and returned paths are in the ignored directory `dev-assets/qmd-comparison/`. The Dowse run recorded 99 query inferences for one warm-up, 84 engine requests and 14 pane searches. All semantic requests completed and returned files.

### decision making

**What would count as halving the wait?** We started with the blog’s stretch goal of halving warm-search latency at comparable quality. Its headline figure of 195 ms included 150 ms spent waiting for the next keystroke. To compare engines, we timed a complete query through to ranked files with each engine already running, and measured the visible pane separately. We used the same 1,000 notes and 14 queries so we could ask two questions of every result: how long did it take, and where did the expected note land?

**Which qmd search does the same job?** Against qmd hybrid, the answer depended on whether the user had asked the question before. Hybrid took 1,548 ms at median on first-seen queries and 25.0 ms on repeats because it could reuse query expansions and reranking scores. Even qmd’s `vsearch` command generates alternative phrasings. The closest comparison turned out to be the SDK’s `searchVector()`: like Dowse, it embeds the original query once and ranks files by their closest stored vector. On repeats it took 6.1 ms and put the expected note first 13 times out of 14. CPU Dowse took 20.3 ms and did so 10 times. That result settled the original question for this fixture and gave us a specific path to investigate.

**How could two engines using the same algorithm return different notes?** They give the model different text. qmd indexed 1,001 chunks, almost one per note. Dowse indexed 4,485 shorter passages with title and heading context so it could open the matching paragraph. For “tips for falling asleep faster,” qmd picked *Sleep hygiene*. Dowse picked *Private stretching 226*, a note that repeatedly mentions screens before bed. Its passage genuinely discusses sleep, but the fixture asks for the dedicated sleep note. The example shows why file rank and passage usefulness can diverge. Isolating the effect of passage length would require holding the embedding model fixed. [Dowse passage construction](src/core/passages.ts) · [File ranking](src/core/search.ts)

**What did we have reason to change first?** The earlier CPU pilot spent 19 ms at median embedding the query alone. Dowse ran BGE-small with 32-bit weights in single-threaded WebAssembly. qmd ran EmbeddingGemma with 8-bit quantized weights through native llama.cpp, which selected Metal on this Mac. A runtime is the software that executes the model. C++ can compile to native machine code or to WebAssembly, so those two product timings couldn’t tell us the cost of WebAssembly alone. Precision was another independent choice: FP32 uses four bytes per weight, FP16 uses two, and Q8 uses roughly one plus scaling data. Fewer bits can reduce memory traffic and can also change rankings. We chose to test the GPU first because it let us keep the model, weights, tokenizer, and index fixed. [Dowse model specification](src/core/encoder-spec.ts)

**What did the GPU experiment settle?** Obsidian’s encoder worker could reach the Apple GPU through WebGPU, and we observed 308 GPU compute dispatches during one real search. In the same build, enabling the GPU reduced median query embedding from 14.5 to 10.9 ms. Ranking and assembling results still took 5.9 ms. All 84 searches returned the same files in the same order. We kept GPU embedding as the default with a CPU fallback. The largest gain was in building the index, which took 51.7 seconds versus 217 seconds in the earlier pilot. The tradeoff was higher renderer memory, and one passage exceeded the 100 ms budget by 2 ms. [GPU encoder](src/worker/ort-encoder.ts)

**Where does that leave the goal?** GPU Dowse took 16.9 ms per warm repeated search. Halving qmd’s 6.1 ms single-vector result on this fixture would mean about **3.1 ms for the whole request**. Dowse already spends 5.9 ms after embedding, so even a zero-cost encoder would leave it above that target. A precision experiment can answer how much faster the same model runs at FP16 or Q8 and whether its ranks change. Reaching the original target would also require examining the passage scan and result assembly. The GPU experiment answered one of those questions and leaves the others open.

**Why was qmd still faster after the GPU change?** I timed the embedding call inside qmd’s resident single-vector search on the same M5 Pro. Across 70 repeated requests, the median was 4.0 ms inside the embedding call and 1.9 ms in the rest of the request. Whole-request p50 in this instrumented run was 6.9 ms, versus 6.1 ms in the original run. Each request embedded the query once, and all 84 ranked lists across six passes matched the earlier qmd results. Each median was calculated independently. Dowse spent 10.9 ms producing its query vector and 5.9 ms scoring and assembling results. WebGPU accelerated the first stage. qmd already used native Metal inference, and its retrieval stage scanned 1,001 chunk vectors through sqlite-vec. Dowse’s JavaScript scan covered 4,485 passages and returned up to three located passages per note. The timings locate the gap in both stages. They do not isolate the individual effects of precision, model, runtime, or passage count.

#### Separating the runtime, model, and weight precision

On November 21 we reran just query embedding on the same M5 Pro. The largest change came from running **BGE-small at FP32 in both runtimes**. The installed Dowse path took 10.5 ms at median. The same BGE model through qmd’s llama.cpp/Metal path took 2.96 ms. Once BGE was on the native path, switching its weights from FP32 to Q8 saved another 0.19 ms. At Q8 on the same native runtime, BGE was actually faster than EmbeddingGemma on these queries.

| Model and embedding path | Weight format | First run p50 | Repeat p50 | First run p95 |
| --- | --- | ---: | ---: | ---: |
| Dowse BGE-small, ONNX Runtime Web / WebGPU | FP32 | 10.50 ms | 10.40 ms | 11.10 ms |
| BGE-small, llama.cpp / Metal | FP32 | 2.96 ms | 2.99 ms | 3.11 ms |
| BGE-small, llama.cpp / Metal | FP16 | 2.81 ms | 2.81 ms | 2.96 ms |
| BGE-small, llama.cpp / Metal | Q8_0 | 2.77 ms | 2.76 ms | 2.98 ms |
| qmd EmbeddingGemma, llama.cpp / Metal | Q8_0 | 3.59 ms | 3.56 ms | 6.05 ms |

Each run warmed all five configurations and rotated their order across ten passes of the same 14 queries, giving 140 timed embeddings per configuration. The Dowse timer came from a real search in the installed plugin and ended before passage scoring. The native timer covered qmd’s embedding call. All models were resident and processed one query at a time. Every BGE configuration received the same prompt and we checked every input token ID, including the start and end tokens. EmbeddingGemma used qmd’s normal prompt and its own tokenizer. For each BGE query, the cosine similarity between the native and Dowse vectors exceeded 0.999999 at FP32 and 0.9999 at Q8. This checks agreement on the 14 query vectors. A retrieval-quality comparison after re-embedding notes at Q8 would be a separate experiment. [BGE GGUF files, pinned conversion](https://huggingface.co/CompendiumLabs/bge-small-en-v1.5-gguf/tree/d32f8c0)

The repeat also timed each request from message receipt to reply inside Dowse’s encoder worker. It spent 7.9 ms there at median. Another 2.5 ms elapsed outside that boundary, including tokenization, worker communication and scheduling. Even inside the worker, the median exceeded the entire native FP32 embedding call. The measured advantage belongs to the native execution path as a whole: the model export, inference engine, GPU operations and host integration changed together. The precision comparison isolates weight format on llama.cpp. It leaves the speed of FP16 or Q8 **on WebGPU** open.

The benchmark driver, per-query times, device information and reference vectors are in the local ignored directory `dev-assets/qmd-comparison/factors/`. This experiment used the existing Dowse build throughout.

#### Native ONNX Runtime and Candle on the M5 Pro

The fastest warm search in the November 22 test used native ONNX Runtime on one CPU thread. It returned ranked notes in 8.7 ms at median, compared with 9.9 ms for llama.cpp on Metal, 11.1 ms for Candle on Metal, and 16.3 ms for Dowse’s WebGPU encoder. All six configurations used Dowse’s BGE-small model and its existing passage index. The llama.cpp row measures Dowse search with its encoder swapped, so qmd’s retrieval code does not enter these figures.

| FP32 encoder configuration | Query embedding p50 | Ranked notes p50 | Ranked notes p95 | Range of pass medians for ranked notes |
| --- | ---: | ---: | ---: | ---: |
| Native ONNX Runtime, one CPU thread | 2.9 ms | 8.7 ms | 9.1 ms | 8.6–8.7 ms |
| Native ONNX Runtime, Core ML, fixed 32-token input | 3.8 ms | 9.7 ms | 13.4 ms | 9.0–10.3 ms |
| llama.cpp, Metal | 4.1 ms | 9.9 ms | 12.4 ms | 9.7–10.1 ms |
| Candle, Metal | 5.4 ms | 11.1 ms | 13.8 ms | 11.0–11.2 ms |
| Dowse, ONNX Runtime Web / WebGPU | 10.4 ms | 16.3 ms | 27.2 ms | 16.1–16.6 ms |
| Native ONNX Runtime, Core ML, variable-length input | 204.8 ms | 210.9 ms | 218.0 ms | 202.2–213.0 ms |

**How we measured.** In a separate, background Obsidian instance, a benchmark-only switch at Dowse’s encoder let the normal search request use either the WebGPU worker or a resident native helper. Dowse tokenized the query, received a 384-number vector, scanned the same passages, and returned up to ten files. Query embedding includes tokenization and communication with the encoder. Ranked-notes latency runs from calling the plugin’s search method to receiving the ordered files. The native versions include the local test bridge, whose overhead would depend on how a shipping plugin called the library. Startup, indexing, keystroke debounce, and drawing results are outside these timers.

We ran the same 14 fixture queries on the same 1,000 notes in two fresh launches. Each configuration got one warm-up pass and six timed passes per launch. We rotated the order every pass and reversed the starting order in the second launch. That gave 168 timed searches per configuration and 1,008 total. Percentiles use nearest rank. Every timed search returned the same ordered file list as the WebGPU reference for its query. Every native vector was finite, unit-length within 0.001, and had cosine similarity greater than 0.999999 to its reference. This tests a query encoder against the existing index. Long inputs and indexing throughput remain unmeasured.

**What ran.** Native ONNX Runtime 1.32.0 loaded Dowse’s existing FP32 ONNX file. A pilot included one, two, four, and eight CPU threads. The final CPU arm used one. Candle 0.11.1 used its BERT implementation, built in Rust release mode with Metal enabled, and FP32 safetensors from the same pinned BGE revision. llama.cpp used the existing FP32 GGUF through node-llama-cpp 3.22.3 and reported 13 layers on Metal. Each native call received the original Dowse token IDs. All three returned a normalized vector based on the first token. Timing the native work from token IDs to a ready vector, before sending it back to Obsidian, gave medians of 2.34 ms for ONNX CPU, 3.26 ms for fixed-length Core ML, 3.78 ms for llama.cpp, and 4.93 ms for Candle.

**Why Core ML has two rows.** The queries occupied 13–21 tokens including Dowse’s prefix and special tokens. With variable-length inputs, ONNX Runtime sent 562 of 623 graph operations to Core ML in 38 separate groups and ran the rest on CPU. Even with GPU use enabled, Apple’s compute plan assigned the operations inside those groups to the CPU. Padding each input to 32 and masking the padding let Core ML take the entire optimized graph as one group. Apple’s compute plan assigned its 642 operations to the M5 Pro GPU. We collected the hardware profiles separately and disabled profiling for the timed comparisons. The change in plan and latency shows why input shape matters for this model. A production implementation would also need a path for queries longer than 32 tokens. [ONNX Runtime Core ML options](https://onnxruntime.ai/docs/execution-providers/CoreML-ExecutionProvider.html)

The local benchmark driver, release-build manifest and lockfile, raw timings (`run-a.json` and `run-b.json`), and separate hardware profiles are in `dev-assets/qmd-comparison/runtimes/`. The experiment made no change to Dowse’s shipped encoder.

#### Packaged native CPU queries

On November 28, the installed Dowse build used ONNX Runtime 1.32.0 on one CPU thread on an Apple M5 Pro with macOS 26.6.2 and Obsidian 1.15.1. The comparison path used ONNX Runtime Web 1.30.0. A separate sample confirmed 308 WebGPU compute dispatches for one search.

| Query path | Query to vector p50 / p95 | Query to ranked notes p50 / p95 | Range of ranked-notes medians |
| --- | ---: | ---: | ---: |
| Packaged native CPU | 2.5 / 2.8 ms | 8.2 / 8.8 ms | 8.1–8.4 ms |
| WebGPU | 10.3 / 11.1 ms | 16.2 / 17.1 ms | 16.1–16.2 ms |

Each path ran all 14 queries after warm-up, alternating which path went first across six passes. The run recorded 84 searches per path, 168 query inferences, and identical ordered results for every query. Both paths used the same 1,000-note vault and 4,485 WebGPU-indexed passages. Query-to-vector time starts in the engine worker and includes tokenization and encoder communication. Query-to-ranked-notes time starts at the plugin's search call and ends when it returns ranked results. The pane's 150 ms typing debounce is excluded from both. Four earlier runs measured native ranked-notes medians of 8.2–11.1 ms and WebGPU medians of 16.2–17.5 ms. Each paired pass was faster on native CPU, with complete ranking agreement.

The first native search while the fresh vault was indexing took 896 ms, including model verification, runtime extraction, and native session creation. The helper used 193 MiB of physical memory at steady state and released it on idle. Compared with the same vault open without Dowse, the renderer and helper together added 871 MiB steady and 1,323 MiB peak. The measurement covers the renderer and helper processes. On a separate offline restart with the snapshot restored and the web encoder ready, the first search took 189 ms on native CPU and 85 ms on WebGPU. After both sessions had idled out, it took 981 ms on native CPU and 807 ms on WebGPU. These are individual requests, and the idle times include recreating the web session. A separate pane pass measured 180.5 ms p95 from entering completed query text to visible results, including the debounce. Typing while indexing measured 176 ms p95 from the last keystroke. The completed load run met the UI, edit freshness, restart, and memory budgets. One of 4,485 WebGPU passage inferences took 367 ms against the 100 ms limit on a run paused by macOS thermal sleep. Two earlier indexing runs recorded maxima of 92 ms and 79 ms.

Run `npm run load -- native-cpu 1000` to generate the vault, repeat the paired comparison, and check the memory and latency budgets. The run writes its complete report and per-query samples under `dev-assets/load/results/`. The script uses the same installed search path as the pane. It selects the web encoder per request for the comparison. [Load driver](scripts/live/load.ts) · [Query timing driver](scripts/live/query-benchmark.ts)

The three-file install contains the native helper, its ONNX Runtime library, and the runtime's MIT license and third-party notices inside `main.js`. The three release files total 22.28 MB. The native payload accounts for 13.09 MB of the bundle and expands to 35.69 MB on disk. The ad hoc-signed Apple Silicon files were verified and executed in a fresh offline Obsidian profile with a system-only PATH and a quarantined plugin bundle. This check used the development Mac. A separate clean Mac remains untested. [Build](scripts/native/build.ts) · [Live install check](scripts/live/check.ts)

The original offline upgrade check used commit `1da02ff` as the prior build. Both builds used BGE, so the native query rollout could reuse the old index byte for byte. The current BGE-to-GTE upgrade check covers a model change and verifies a rebuild. [Offline upgrade check](scripts/live/check-native-upgrade.ts)

#### Six embedding models and chunk size by note length

**For a vault that mixes quick notes with long meeting minutes, the strongest candidate was EmbeddingGemma with adaptive chunking.** Use qmd’s chunker to see whether a note fits in one vector. If it fits, embed the note once. If it splits, index that note’s heading-aware 80-token passages instead. This used **1,010 vectors** on the original vault, nine more than qmd. It put the expected note first for **13 of 14** queries and in the top three for **all 14**, with **7.1 ms** median warm search. It also landed directly on **8 of 8** answers in long, mixed-topic notes. The one original miss put a note about rent ahead of the intended budget covering both rent and savings. The budget ranked second.

| Choice by use case | Index vectors on 1,000 notes | Model file | Warm p50 / p95 (ms) | Correct note first / 14 | Lands at answer / 8 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Dowse baseline, BGE-small with fine passages | 4,485 | 133 MB | 8.4 / 8.9 | 10 | 6 |
| Fastest adaptive search, Arctic-XS | 1,189 | 90 MB | 3.3 / 3.6 | 9 | 7 |
| CPU speed and passage accuracy, GTE-small | 1,189 | 133 MB | 4.0 / 4.5 | 10 | 7 |
| Highest retrieval accuracy here, EmbeddingGemma adaptive | 1,010 | 334 MB | 7.1 / 9.5 | 13 | 8 |
| EmbeddingGemma with ordinary qmd chunks | 1,001 | 334 MB | 6.8 / 9.4 | 13 | 0 |

EmbeddingGemma would add a llama.cpp/Metal deployment path and requires a new vault index. GTE-small also requires re-indexing but can use the native ONNX runtime already packaged for Apple Silicon. GTE-small is the candidate I’d try with the existing one-thread ONNX CPU runtime. It matched the fine BGE baseline on file retrieval (10 first, 12 in the top three), landed on one additional detail, and used a model file of the same size. One example of the remaining gap was the backed-up kitchen drain. GTE placed the correct meeting note fourth. Arctic-XS cut the model download to 90 MB and kept seven precise jumps, at the cost of one more missed first-place note. Nomic with qmd’s chunks used the largest model file (547 MB), ranked 10 notes first and made zero precise jumps.

Holding the model, query encoder and ranker fixed, ordinary qmd chunks already got 13/14 files first. But for the projector query they ranked a different meeting’s review first, and the correct file fell outside the top ten. Putting fine passages in long notes allowed the query to match the line about the silver adapter. Scanning only broad chunks, then choosing a finer preview inside the returned files, made zero precise jumps with Gemma. A second index cannot repair that file selection if its fine passages are consulted only after the correct file has been dropped.

**What changed.** Dowse’s current policy builds passages of up to 80 input tokens within a Markdown heading. The 480-token alternative lets a passage cross headings and reserves room for title context. That alone reduced the original index from 4,485 to 1,020 vectors. The actual qmd chunker, with its default 900-token target and its own tokenizer, produced 1,001. Respectively, 117, 980 and 999 notes fit in a single vector. These counts depend on how long the notes are. A 512-token model can approximate qmd’s *count* on this vault even though it cannot embed a 900-token input in one pass.

**What “accurate” means here.** The first two quality columns use the original 14 questions against exactly the original 1,000 notes. For the detail columns, we added four long meeting notes, each covering many unrelated topics. Each has two labeled answers, one early and one late. We searched all 1,004 notes. “Detail note first” requires the correct file at rank one. “Lands at answer” also requires its first preview to contain the answer and start within two lines above it. For example, the projector query asks what to reconnect when a presentation has a violet tint. The answer specifies the short silver adapter behind the lectern. A preview starting at the top of the meeting minutes would make the reader hunt for it. [Original queries](test/fixtures/vault.ts) · [Detail queries and answers](test/fixtures/model-chunk-detail.ts)

**How we timed it.** Each search went through the installed plugin’s search method in a separate background Obsidian on the M5 Pro. A benchmark-only encoder bridge sent the query to a resident local process. Each request performed exactly one verified inference. We indexed the notes with the corresponding model, used its query and document formatting, and scored normalized vectors with Dowse’s exact ranker. The five ONNX models ran in FP32 on one CPU inference thread. EmbeddingGemma used qmd’s Q8_0 model through llama.cpp on Metal. The warm timer includes embedding, the bridge, scoring and returning ten files. It excludes initial model load, vault indexing, typing debounce and rendering. Different runtime, precision and vector width contribute to the cross-model timings. The packaged native BGE numbers above use a different bridge. The qmd-chunker rows below still use Dowse to score and return files. The earlier **6.1 ms** result measures qmd’s own single-vector SDK and SQLite scorer.

**How to read the layouts.** In the two-stage rows, broad vectors nominate 20 files and fine vectors rerank them. In the preview rows, broad vectors determine file order and fine vectors select the first passage inside each of the ten returned files. Both store two sets of vectors. The adaptive rows store one representation per note. If a note fits a single broad chunk, they use it whole. Otherwise they use the existing 80-token passages throughout that note. The 480-token adaptive index holds 1,189 vectors on the original vault. The qmd-based adaptive index holds 1,010. All eight new detail questions target notes long enough to trigger either cutoff. The test leaves open how well an adaptive policy would pinpoint a detail in a shorter, mixed-topic note.

Each of the 29 configurations ran one 14-query warm-up and six timed passes in each of two launches, for 168 timed searches per configuration and 4,872 in total. We varied configuration order between passes and reversed model order across launches. The ranked file lists and first passage spans agreed across repeats. The table uses nearest-rank p50 and p95. The long-note tests contribute quality judgments only. Model downloads are rounded decimal MB for the local weight file alone.

**Full results**

| Model | Layout | Correct note first / 14 | Note in top 3 / 14 | Detail note first / 8 | Lands at answer / 8 | Warm p50 / p95 (ms) |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| BGE-small | 480 if it fits, otherwise 80 | 10 | 11 | 5 | 5 | 4.4 / 4.9 |
| BGE-small | 80, within headings | 10 | 12 | 6 | 6 | 8.4 / 8.9 |
| BGE-small | 480, across headings | 10 | 11 | 0 | 0 | 4.2 / 4.6 |
| BGE-small | 480 → top 20 notes → 80 | 10 | 12 | 1 | 1 | 4.4 / 4.7 |
| BGE-small | 480 file order + 80 preview | 10 | 11 | 0 | 0 | 4.3 / 4.6 |
| Arctic-XS | 480 if it fits, otherwise 80 | 9 | 10 | 7 | 7 | 3.3 / 3.6 |
| Arctic-XS | 80, within headings | 9 | 9 | 6 | 6 | 7.2 / 7.8 |
| Arctic-XS | 480, across headings | 9 | 10 | 0 | 0 | 3.0 / 3.4 |
| Arctic-XS | 480 → top 20 notes → 80 | 9 | 9 | 2 | 2 | 3.3 / 3.8 |
| Arctic-XS | 480 file order + 80 preview | 9 | 10 | 0 | 0 | 3.2 / 3.5 |
| E5-small | 480 if it fits, otherwise 80 | 10 | 10 | 6 | 6 | 4.0 / 4.4 |
| E5-small | 80, within headings | 9 | 10 | 6 | 6 | 8.0 / 8.3 |
| E5-small | 480, across headings | 10 | 10 | 0 | 0 | 3.8 / 4.1 |
| E5-small | 480 → top 20 notes → 80 | 9 | 10 | 3 | 3 | 4.0 / 4.4 |
| E5-small | 480 file order + 80 preview | 10 | 10 | 0 | 0 | 3.9 / 4.3 |
| GTE-small | 480 if it fits, otherwise 80 | 10 | 12 | 7 | 7 | 4.0 / 4.5 |
| GTE-small | 80, within headings | 9 | 10 | 6 | 6 | 8.0 / 8.5 |
| GTE-small | 480, across headings | 10 | 12 | 0 | 0 | 3.8 / 4.3 |
| GTE-small | 480 → top 20 notes → 80 | 10 | 10 | 0 | 0 | 4.0 / 4.3 |
| GTE-small | 480 file order + 80 preview | 10 | 12 | 0 | 0 | 3.8 / 4.2 |
| EmbeddingGemma | 480 if it fits, otherwise 80 | 12 | 14 | 8 | 8 | 7.6 / 10.1 |
| EmbeddingGemma | qmd if it fits, otherwise 80 | 13 | 14 | 8 | 8 | 7.1 / 9.5 |
| EmbeddingGemma | 80, within headings | 12 | 12 | 8 | 8 | 15.6 / 19.3 |
| EmbeddingGemma | 480, across headings | 12 | 14 | 0 | 0 | 7.6 / 10.6 |
| EmbeddingGemma | 480 → top 20 notes → 80 | 12 | 12 | 1 | 1 | 7.3 / 10.4 |
| EmbeddingGemma | qmd chunker, target 900 | 13 | 14 | 0 | 0 | 6.8 / 9.4 |
| EmbeddingGemma | 480 file order + 80 preview | 12 | 14 | 0 | 0 | 7.3 / 10.3 |
| EmbeddingGemma | qmd file order + 80 preview | 13 | 14 | 0 | 0 | 7.1 / 9.6 |
| Nomic Embed v1.5 | qmd chunker, target 900 | 10 | 13 | 1 | 0 | 9.7 / 10.7 |

The fine, broad and two-stage layouts were tested before trying the adaptive policy. The eight detail queries were fixed before testing, but their misses informed the adaptive design. These results are exploratory. Four synthetic long notes give limited coverage of real vaults, and a vault dominated by long documents would store many more fine vectors. Every query had a known answer. We disabled the absolute score cutoff so that all models could return their top ten. A release decision still needs held-out real queries, including short mixed-topic notes and questions where “No strong matches” is correct, plus first-search and indexing measurements on the chosen deployment path. The original BGE selection used a separate paraphrase set, no-answer calibration and three public retrieval datasets. [Original model selection](blog.md#choosing-the-encoder-with-the-search-pipeline-attached)

The local experiment, index builder, raw per-query results and aggregate report are in `dev-assets/model-chunk-sweep/`. The three complete timing files are `measured-a.json`, `measured-b.json` and `measured-c.json`. The adaptive configurations ran in B and C, and the others ran in A and B. The experiment used a benchmark-only plugin build.

#### Choosing GTE-small adaptive for Dowse

We chose GTE-small with the 480-token adaptive policy for its speed on the existing single-threaded CPU runtime. In the model sweep, it tied the old BGE configuration on first-place notes (10/14) and top-three notes (12/14), improved precise long-note jumps from 6/8 to 7/8, and reduced median warm latency from 8.4 to 4.0 ms. Against EmbeddingGemma with the **same 480-token adaptive policy**, GTE ranked 10/14 notes first and landed on 7/8 answers, compared with 12/14 and 8/8 for Gemma. Gemma’s stronger 13/14 result used qmd’s larger chunk target.

**What caused the misses?** Both encoders turn a query and each indexed passage into a vector. Dowse scores the angle between them and ranks each note by its closest passage. For the backed-up drain, GTE ranked a passage about turning off the main water valve before opening the pipes first. It placed the intended Thursday meeting note fourth. Gemma ranked that note first and showed the instruction to close the green valve under the dishwasher. Both used the same passage boundaries and ranker. The difference in that case comes from how the two encoder configurations represent the text. They differ in training, input formatting and embedding width (384 values for GTE and 768 in the tested Gemma configuration). The experiment cannot identify one of those differences as the cause. [GTE-small model card](https://huggingface.co/thenlper/gte-small) · [EmbeddingGemma model card](https://huggingface.co/google/embeddinggemma-300m)

Chunking also changes the answer while holding the model fixed. With GTE, “who to call when the main database goes down” put the incident handbook first when the escalation section had its own vector. The adaptive policy embedded that short handbook as a whole, including severity levels and postmortems, and it ranked third. A single vector has to represent all those subjects. A larger model can also miss: Gemma’s best configuration put a rent note ahead of the budget that covered both rent and savings.

**When to show no results.** We submitted 34 answerable and eight unanswerable queries in the installed plugin across the three existing development vaults. Before applying a cutoff, 33 answerable queries put the intended note first. Their lowest winning similarity was 0.7775. We chose 0.775 to retain them all. Seven unanswerable queries scored below it. “The plot of Moby Dick” reached 0.7953 and returned an unrelated note. These queries calibrated the cutoff, so an independent vault is needed to estimate its false-match rate.

Existing BGE users can download or import GTE once through setup. Model identity and passage policy are recorded in the index. The native helper and the Web encoder both average the contextual token representations and normalize the resulting 384 values, so the same index serves both query paths. To exercise the upgrade offline, run `node scripts/live/check-native-upgrade.ts <BGE-dist> <folder-with-BGE-model-and-vocab>` after building the GTE version and fetching its development model.

**Verification in the packaged plugin.** On the M5 Pro, the installed GTE build stored 1,189 vectors for the original 1,000 notes. With the 0.775 cutoff enabled, it put the expected note first on 10/14 searches and in the top three on 12/14. Adding the four detail notes produced 1,364 vectors. The first result contained the answer and started within two lines of it for 7/8 searches. Two fresh load runs, each with 84 warm native requests, returned ranked notes in 4.1 and 3.6 ms at median (4.7 and 3.9 ms at p95). WebGPU and native produced identical file rankings. Last keystroke to visible results took 170.4 ms at median in the first run, including the pane’s 150 ms debounce. All 1,000 notes were searchable 25.2 and 21.1 seconds after enabling the plugin. One of the first run’s 1,189 background embeddings exceeded the 100 ms per-passage target, reaching 116 ms. The repeat peaked at 97 ms. The first run captured only four typed queries during indexing. Removing idle waits in the load driver let the repeat capture ten, with 187.1 ms from final keystroke to visible results at p95. [Packaged load driver](scripts/live/load.ts) · [Detail questions](test/fixtures/model-chunk-detail.ts)

#### 100-query comparison on the same vault

Fourteen queries made each first-place hit worth seven percentage points. To check whether the choice of GTE-small held up, we froze 100 new questions and their answer criteria before running either engine. Both searched the same 1,000 Markdown files (seed 1). We kept the original 14 as a historical comparison and scored the eight long-note questions separately. [Question bank and answer criteria](test/fixtures/search-100.tsv) · [Vault generator](scripts/load/notes.ts)

| Warm search on Apple M5 Pro | Median | p95 | Range of six pass medians | Answer in top 1 | Top 3 | Top 10 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Dowse, GTE-small adaptive | 4.5 ms | 7.9 ms | 4.3–6.7 ms | 76/100 | 82/100 | 89/100 |
| qmd 2.9.0, single-vector SDK | 10.2 ms | 14.5 ms | 9.3–11.7 ms | 82/100 | 86/100 | 92/100 |

Dowse’s median wait was **56% shorter** on this workload. Both engines put an answer first on 72 questions, qmd alone did so on 10, Dowse alone on four, and both missed on 14. Every timed pass returned the same ordered file lists for each engine and question.

| What the user wants | Questions | Acceptable notes per question | Dowse top 1 / 3 / 10 | qmd top 1 / 3 / 10 |
| --- | ---: | ---: | ---: | ---: |
| Find a particular note from a paraphrased clue | 25 | 1 | 18 / 21 / 21 | 25 / 25 / 25 |
| Recall advice repeated across notes | 40 | 70–88 | 39 / 39 / 40 | 39 / 40 / 40 |
| Find a note containing two clues together | 20 | 56–74 | 18 / 20 / 20 | 18 / 20 / 20 |
| Retrieve a specific value, such as a duration or retry count | 15 | 1–6 | 1 / 2 / 8 | 0 / 1 / 7 |

The clearest difference was finding one particular note. For “How many working days do we have to write up an outage?”, qmd put *Incident handbook* first. Dowse left it out of the top ten. Exact-value questions exposed a different weakness. Dowse found the recipe with an 89-minute rest first, its only first-place hit in that category. qmd missed all 15 at rank one. Across the 40 more selective questions (particular notes and specific values), the totals were 19/40 for Dowse and 25/40 for qmd. On the 60 questions with many acceptable notes, each scored 57/60.

**Finding the answer inside a long note.** After timing, we added the same four long, mixed-topic meeting notes used in model selection and ran the eight existing detail questions through both installed engines. Dowse put the intended note first and selected a passage starting within two lines of the answer on **7/8**. qmd single-vector search returned the intended note in its top ten on **0/8**. Its misses occurred during file retrieval, before passage position could matter. These eight questions helped select Dowse’s passage policy, so this is a verification of that behavior on a familiar fixture. [Detail questions and answers](test/fixtures/model-chunk-detail.ts)

**What the timer covers.** Dowse used thenlper/GTE-small (FP32, 384 values per vector) with native ONNX Runtime on one CPU thread for query embeddings. qmd used Google EmbeddingGemma-300M (Q8_0, 768 values per vector) through llama.cpp on Metal. The timer covered embedding the query, searching the prebuilt index and returning up to ten notes via the installed plugin or qmd’s vector SDK. It excluded model loading, indexing, typing debounce and rendering. We warmed both engines on all 100 questions, then interleaved them for six timed passes with rotated query order (600 measured searches per engine). We verified 700 query embedding calls per engine including warm-up. Differences from the original 14-query timings include the query mix and the conditions of the run.

**How to interpret quality.** Each question has predeclared text evidence for an answer. Any note containing it qualifies. Two-clue searches require both pieces in the same note. This synthetic vault repeats facts across many notes, and all 100 questions have answers. The totals depend on that mix. They do not measure false matches on unanswerable queries, real-vault success rates, or qmd hybrid search. With a six-question first-place gap overall and a seven-question gap on particular notes, the numbers support a speed claim for this workload. A blanket claim of comparable accuracy would need a defined tolerance and an independent set of real searches.

**Reproduction.** With the development models and qmd 2.9.0 cache installed, run `npm run build`, then `node scripts/live/compare-qmd.mjs`. Pass the printed run directory to `node scripts/live/compare-qmd-report.mjs` for per-query ranks and aggregate metrics. This run’s raw measurements and judgments are stored locally in `dev-assets/search-100/run-dcfMWo/`. The frozen TSV’s SHA-256 was `8b4ce4344db5b51dcd4f8ae657ecd0115b198de41d2662b8d8b199ac956ad876`. [Benchmark driver](scripts/live/compare-qmd.mjs) · [Scoring script](scripts/live/compare-qmd-report.mjs)
