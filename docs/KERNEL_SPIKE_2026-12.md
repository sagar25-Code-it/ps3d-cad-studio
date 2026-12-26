# OCCT exact-kernel spike (2026-12)

**Status:** decision spike. No product code, dependency, lockfile or gate was changed by it. Nothing here is a capability claim: PS3D still models with triangle meshes and this document does not change that.

**Question:** an engineering review names the absence of an exact B-rep kernel, and the fact that every general solid is a triangle mesh, as PS3D's core blocker, and recommends adopting Open CASCADE Technology compiled to WebAssembly. Should PS3D do that, and on what evidence?

**Method:** read the existing contracts, gates and headers in this repository; then measured today's solid path by running four throwaway scripts against the compiled packages in `.test-dist` on one Windows machine (Node 24.15.0). No network was available, so no OCCT artifact was fetched, built or measured. Every number below says where it came from.

**Related:** [B-rep kernel plan](BREP_KERNEL_PLAN.md) (the standing plan this spike tests against evidence), [OCCT qualification and distribution gate](architecture/OCCT_QUALIFICATION_AND_DISTRIBUTION.md), [exact parametric CAD platform](architecture/EXACT_PARAMETRIC_CAD_PLATFORM.md), [ADR 0001](adr/0001-permissive-mesh-solid-kernel.md), [ADR 0002](adr/0002-worker-isolation.md).

## 0. The claim under test, and where its numbers come from

The review's P0 item reads: integrate an exact B-rep kernel (OpenCASCADE WASM / OCCT), replace the pure-TypeScript BSP mesh Boolean and the tessellated sketch-to-solid path with an OCCT WASM worker holding exact B-rep solids and persistent topological ids, and keep the Three.js mesh strictly as a disposable view cache. It estimates "High (6-10 wks)".

Two corrections to the framing before anything else:

- **The review gives no binary size.** A "~23 MB" figure has been quoted alongside it; that figure is not in the review. The nearest real number PS3D holds is in its own gate document, which records that the locally inspected `replicad-opencascadejs` 0.23.0 contains two WASM binaries of about 10.8 MB each, so about 21.6 MB for the pair. That is the likely origin of a 23 MB number. It is an untrimmed general-purpose build, not the module-trimmed build PS3D would ship, and nobody has measured the trimmed one.
- **"6-10 weeks" is the cost of standing a kernel up behind the boundary, not of moving the product onto it.** Section 4 separates those two things, because conflating them is how a kernel programme is mis-sold.

## 1. What already exists

### 1.1 The exact-kernel boundary is designed, tested, and dark

| Package | Lines | What it is | Does the shipping app use it? |
| --- | --- | --- | --- |
| `exact-kernel-api` | 1,497 | The request/response protocol: 45 operation kinds, canonical JSON with SHA-256 digests, opaque shape handles, topology references, validation reports, 24 typed diagnostic codes | No |
| `exact-kernel-worker` | 321 | The structured-clone worker bridge: host handler, client adapter, per-request timeout, cancellation, response validation against the negotiated identity and capabilities | No |
| `occt-kernel-adapter` | 2,648 | The attested adapter (924 lines), the attestation comparison (171), a polygon triangulator (418) and a pure-TypeScript analytic reference runtime (1,012) | Only the reference runtime |
| `topology-reference-core` | 1,034 | A persistent-reference resolver whose outcomes are `exact`, `unique-recovered`, `ambiguous`, `missing`, `invalid`, with scoring metrics | No |
| `cad-document-core` (1,724), plus `parametric-cad-engine` and `cad-document-store` | — | The exact-path document model, the feature-kind to operation-kind map, and an immutable revision store with migration traces. A second, parallel document model to the one the app actually saves | No |

Only four app modules import anything from this stack, and all four reach the same file, `occt-kernel-adapter/src/reference-runtime.ts`: `general-modeling.ts` takes `evaluateProfilePrism`, `evaluateProfileRevolution` and `stableFaceKey`, while `edge-blend-step.ts`, `pattern-replay.ts` and `revolve-thin.ts` take `stableFaceKey` alone. No `new Worker` call anywhere creates an exact-kernel worker; the only two workers the app starts are the model worker and the hand-landmarker worker.

This is the single most important finding of the spike, and it cuts in favour of adoption: the protocol, the transport, the attestation, the session rules, the diagnostics and the resolver are already written and already tested against an injected fake runtime. Adopting OCCT is mostly work behind a boundary that exists, not the invention of that boundary.

The attestation rule is worth stating exactly, because it constrains the integration: the adapter requires that the **trusted loader**, not the runtime, hashes the bytes it is about to execute and returns the observed evidence; a runtime cannot attest itself, and the adapter disposes of it on any mismatch of identity, source, artifact, licence, qualification or capabilities.

### 1.2 The app's own solid path already names faces

A `GeneralSolidBody` carries an optional `brep` record: topology counts, a list of faces (stable `role`, stable `key`, area), a per-triangle face index (`faceTriangles`), and an `origin` of `"kernel"` or `"mesh-boolean"`. Thirty modules across the app and the packages mention `faceTriangles`. The project validator accepts and persists that record, with caps of 4,096 faces per body and 200 characters per key.

The timeline stores references the way an exact kernel would want them: a hole placement is a `faceKey` plus a `faceRole` fallback, an edge-blend run is the two neighbouring `faceKeys` plus the segment end points, a "to face" extent is a `faceRole` plus a point and a normal, and a sketch on a face is a `faceKey` plus the face's normal, centroid and area. That is exactly the hybrid of lineage name and geometric fingerprint that section 4 of the standing plan proposes, and it is already in saved files.

So the boundary between "the exact thing" and "the display mesh" is not a new idea here; it is the current data model. The one mismatch is clerical: `TessellationResult` reports one reference key per triangle, while a body stores an index into its own face list. Converting one into the other is a few lines.

### 1.3 Measured: what today's path costs

All four measurements ran on this machine against the compiled packages; they are not browser numbers.

**Extrude through the reference B-rep runtime** (pure TypeScript, in-process, on the main thread in the app), mean of 20 runs:

| Case | Time | Output |
| --- | --- | --- |
| 100 mm disc, 64-segment profile, one cylindrical side face | 8.3 ms | 252 triangles, 3 named faces |
| The same disc with 8 holes of 48 segments each | 25.6 ms | 1,820 triangles, 11 named faces |

**The triangle Boolean** (`mesh-boolean.ts`, BSP CSG with welding and a closed-manifold check), cutting a 30 mm diameter through-pin of 188 triangles out of the same disc at growing tessellation, best and worst of 3 runs:

| Target | Cut time | Result |
| --- | --- | --- |
| 124 triangles | 119-245 ms | 1,816 triangles |
| 1,820 triangles | 946-976 ms | 11,720 triangles |
| 4,668 triangles | 2,408-2,654 ms | 29,308 triangles |
| 13,436 triangles | 7,354-8,380 ms | 74,200 triangles |

Two things in that table matter more than the kernel argument. The cost is roughly linear in the operand's triangle count at about 0.55 ms per target triangle, so a single cut on a modestly detailed body takes seconds, and it takes them **on the main thread**: the rebuild loop (`design-regeneration.ts`, 896 lines) runs in the app, not in a worker. And the result grows faster than the input: cutting that one pin through a 4,668-triangle disc returned 29,308 triangles, because every facet the cut crosses is re-triangulated. Feature on feature, that is the real ceiling.

A matching coincident-face case is worth recording because it is the kind of failure a tolerance-based mesh Boolean keeps having: when the tool's outer wall was made exactly coincident with the target's, the same cut was refused at every size (the operation reports a message and leaves the inputs untouched, which is the correct behaviour and still a refusal the user sees).

**File cost.** The 29,308-triangle cut body above welds to 14,622 vertices and costs **702,802 bytes** of saved project text, with the packed base64 mesh encoding already applied. The project-file limit is 50 MB, so this is not an immediate wall, but it is what every mesh body costs forever, and a feature history costs kilobytes.

**The WASM payload PS3D already ships.** Measured from the installed package in this worktree:

| Artifact | Raw | gzip -9 | brotli -11 |
| --- | --- | --- | --- |
| `vision_wasm_module_internal.wasm` (MediaPipe) | 11,756,972 B | 3,441,172 B | 2,397,688 B |
| `hand_landmarker-float16-v1.task` model | 7,819,105 B (asserted by the build gate) | not measured | not measured |
| `manifold.wasm` 3.5.1, for comparison | 541,470 B | 205,699 B | 158,724 B |

PS3D therefore already serves about 19.6 MB of hash-pinned binary, same-origin, immutably cached, loaded lazily into a worker only when the user starts hand control. A 10 to 22 MB OCCT artifact is not a new category of thing for this product. It is the second one.

### 1.4 What is not shaped for a kernel

- **The mesh feature code is large and specific.** `workbench-geometry` is 15,244 lines across 61 modules: fillet, chamfer, shell, draft, hole, thread, flange, hem, jog, lofted bend, relief notch, flat pattern, wrap, flex, web, rib, surface build, SubD, BVH, interference. There are 38 solid feature kinds in the timeline and 19 general-body operations. None of them knows a face; they know triangles.
- **The rebuild loop is synchronous-in-process and on the main thread.** Moving to a worker-held kernel session changes a per-feature function call into a per-feature message round trip. That is a design change in the app, not in the packages.
- **Exact exchange does not exist.** `exchange-3d` marks STEP/IGES as `kernel-required`, import direction only, with the honest note "Not currently opened; never mislabeled as local support". Everything shipped today is mesh or scene.
- **No binary may be committed.** `scripts/verify-repository-boundary.mjs` walks the whole tree and throws "Unexpected binary file in source set" for any file that is not valid UTF-8, unless it is on an explicit reviewed allowlist that admits only `.jpg`, `.jpeg`, `.png` and `.pdf` with a magic-byte check. The MediaPipe binary is not in the repository; it is copied from `node_modules` at build time. OCCT would have to arrive the same way.

## 2. What adoption would require, precisely

### 2.1 The build gate, rule by rule

`scripts/verify-build.mjs` runs after every production build and is the rule set that forbids OCCT today.

| Rule (line) | What it does now | What it would have to become |
| --- | --- | --- |
| 41-44 | Every built script is rejected if it contains `new Function(`, `eval(` or the marker `AGFzb` | Unchanged. `AGFzb` is the base64 prefix of the WASM magic number, so a loader that inlines its binary into JavaScript still fails. OCCT must be a separate file fetched same-origin |
| 46-49 | Exactly one source-verified solid evaluator worker, matched by the evaluator source hash | Unchanged |
| 51-57 | Exactly one identified hand-landmark worker, which must carry the reviewed MediaPipe loader path | Becomes an allowlist of two identified WASM workers, each matched by its own runtime id and its own reviewed loader marker |
| 58-63 | **Every other script must contain no `WebAssembly.compile/instantiate`, no `wasmBinary`, no `application/wasm`** | This is the rule that forbids OCCT. It would have to exempt the kernel worker by identity, and keep rejecting every other chunk, so a WASM path cannot drift into the app bundle |
| 85-95 | Every `.wasm` or `.task` file in `dist` must be exactly the three hand-runtime files, and the `mediapipe/` tree is the only allowlisted runtime tree | A second allowlisted tree, for example `occt/`, with its own file list |
| 96-99 | SHA-256 of every hand-runtime file against a constant in the script | The same, per OCCT artifact |
| 65-83, 103-111 | A runtime manifest with schema, package identity, licence, `networkAtRuntime: false`, model source URL, path, hash and byte count | A second manifest of the same shape for the kernel, carrying the OCCT source tag and commit, the build configuration hash, the toolchain, and the artifact hashes the gate document already specifies |
| 136-137 | No unexpected files in the production root | Unchanged, if the kernel lives under its own directory |
| 139-156 | `third-party-licenses.txt` must name each bundled package, and `licenses/APACHE-2.0.txt` is checked by hash | Add the LGPL-2.1 text and the OCCT exception text as hash-pinned files, a user-visible notice, a source-availability URL, and relink/replacement instructions. The gate document already lists all eight items the dependency record must contain |
| 158-169 | CSP assertions (see 2.2) | Unchanged for a single-threaded build |
| 184-190 | `/mediapipe/(.*)` must be immutably cached and `Cross-Origin-Resource-Policy: same-origin` | A second header block for the kernel path |

Outside that script, three more gates apply. `provenance/dependencies.json` holds 141 entries, each with twelve required fields including `integrity`, `license`, `approvedBy` and `noticeRequirements`, cross-checked against `pnpm-lock.yaml`; an OCCT wrapper needs an entry and an SBOM relationship to its sources. `scripts/production-boundary.mjs` is a Vite plugin that rejects five path patterns from the browser module graph (`solid-manifold-adapter`, `manifold-3d`, the Node MCP SDK, `zod` and the MCP server app), and `verify-build.mjs` re-checks that the rejection still works; the OCCT wrapper would have to be admitted deliberately rather than merely not forbidden. And `scripts/verify-source-identity.mjs` hashes a closure of 14 TypeScript files to pin the evaluator's identity; a compiled C++ artifact cannot join that closure, so the kernel's identity has to live in the attestation record instead. That is a weakening of a property the project currently has, and it should be named as one.

### 2.2 Content-Security-Policy and headers: cheaper than the standing plan assumes

The shipped policy is `default-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' data:; connect-src 'self'; worker-src 'self'; font-src 'self'; manifest-src 'self'`.

- **A same-origin, single-threaded OCCT module needs no CSP change at all.** `script-src 'self' 'wasm-unsafe-eval'` already permits WASM compilation, `worker-src 'self'` permits the worker, `connect-src 'self'` permits fetching the binary. The build gate asserts those exact substrings and asserts that `'unsafe-eval'` is absent; all three stay true.
- **Threads are the only header question.** A multithreaded OCCT build needs `SharedArrayBuffer`, which needs cross-origin isolation: `Cross-Origin-Opener-Policy: same-origin` is already set, `Cross-Origin-Embedder-Policy: require-corp` is not. The standing plan's risk table says this "breaks third-party embeds and some hosting"; measured against this app, that cost is small. The app fetches nothing cross-origin at runtime (there is no external `fetch` in the app sources and `connect-src` is `'self'`), `X-Frame-Options: DENY` and `frame-ancestors 'none'` already forbid embedding the app, and `Cross-Origin-Resource-Policy: same-origin` is already set on the runtime assets. Adding `require-corp` costs a header, a CORP header on each new asset, and a round of testing across browsers. Nothing in the codebase uses `SharedArrayBuffer` or `crossOriginIsolated` today.
- The honest unknown is whether the chosen build needs threads at all. Single-threaded is the default position, and section 6 makes it a gate.

### 2.3 Serving the binary, same-origin and hash-pinned

`scripts/prepare-hand-runtime.mjs` is a working template for exactly this, and the OCCT path should copy it rather than invent a second mechanism:

1. Verify the installed package's name, version and licence before touching its files.
2. Copy each artifact out of `node_modules` into a build cache, checking the SHA-256 before the copy and again after it.
3. Write a runtime manifest recording the schema, the package identity, `networkAtRuntime: false`, and each asset's served path, hash and byte count.
4. Serve the files in development through an exact-route middleware in `vite.config.mjs` (not `publicDir`, which is disabled, because a loader that is imported as a module cannot come from there), with `Cross-Origin-Resource-Policy: same-origin` and `X-Content-Type-Options: nosniff`.
5. Copy them into `dist` in `closeBundle`, under one directory.
6. Let `verify-build.mjs` re-hash every one of them and reject any file outside the allowlist.

The one difference: the hand model is downloaded once at build time from an upstream URL with a pinned length and hash. An OCCT artifact built by PS3D would instead be produced by a reproducible Emscripten build whose command, toolchain versions, enabled modules and output hashes are recorded. That build is a project of its own and is the main unknown of Stage 0.

### 2.4 Running it in a worker so the page stays responsive

What is missing is small and well-shaped:

- A worker entry module that constructs the adapter and installs `createExactKernelWorkerHandler`. The hand worker is the size template: a message protocol file and a worker file.
- A `new Worker(new URL("./kernel-worker.ts", import.meta.url), { type: "module", name: "ps3d-exact-kernel-worker" })` call, created lazily the first time a feature needs the kernel, exactly as hand control creates its worker, with a stated readiness timeout and a visible "loading the kernel" state rather than a frozen button.
- A trusted loader that fetches the artifact same-origin, hashes the bytes with `crypto.subtle`, instantiates, and returns the observed attestation with an isolated port. `occt-kernel-adapter` then compares it against the deployment manifest and terminates on any mismatch.
- A session model: the kernel session lives in the worker for the life of the document revision, so a rebuild is one message per feature rather than one shape transfer per feature. The adapter already serialises requests within a session, rejects duplicate request ids, binds the session to a document revision and runtime generation, and terminates the generation on timeout or invalid output. `WorkerExactKernelAdapter` already enforces a per-request timeout (30 s default) and validates every response.
- Backpressure in the app: the rebuild loop must await the worker per feature, must drop responses from an obsolete generation (the model worker already does this with a generation token), and must keep the last valid revision when a request times out.

Moving work off the main thread is worth doing on its own merits. The 7.4-second cut measured in 1.3 blocks the UI today.

### 2.5 Where exact geometry ends and the display mesh begins

The line is already drawn in the types and should not move:

- The kernel owns `ExactShapeHandle` (opaque id, session, revision, content digest, tolerance, bounds, topology summary). It is never persisted; the gate document already forbids kernel pointers, `TopoDS_Shape` objects and mutable sessions from entering the document.
- The viewport reads `TessellationResult`: positions, normals, indices, and one face reference key per triangle, with a stated linear and angular deflection. That is the disposable view cache the review asks for.
- `GeneralSolidBody` keeps its mesh and its `brep` record and becomes the cache: the mesh is what renders and what STL/3MF export, and it is regenerated from the handle rather than being the source of truth. Its `origin` field already distinguishes a kernel body from a labelled mesh-Boolean region, so the model browser can say which a body is without a new concept.
- Two caps must rise before a real kernel body can be stored: 4,096 faces per body, and `faceTriangles` being required to have exactly one entry per triangle (which is right, but means a tessellation refresh rewrites the whole array). Lineage-path names are also longer than today's `face:` plus 40 hex characters, so the 200-character key cap needs re-checking against real OCCT lineage keys before it is raised blindly.

### 2.6 Keeping topological names across a rebuild

What OCCT adds is the history that today's path cannot produce after a Boolean: `BRepBuilderAPI_MakeShape::Generated`, `Modified`, `IsDeleted` and the Boolean algorithm's history, which report, for each input sub-shape, the result sub-shapes that descend from it. The adapter records those as lineage edges, and `StableTopologyReference` already has the fields for it: `producer` (operation id, kind, output index, role), `ancestry` (source digest, source keys, relation) and a `lineageDigest`.

What is already in place: `stableFaceKey` derives a name from the operation id and the face role, so a rebuilt feature keeps the same key when its dimensions change; `topology-reference-core` resolves a reference to one of five honest outcomes and scores geometric candidates; the app persists both the key and a fingerprint for every kind of pick.

What is not in place, and no kernel supplies: the rules for splits and merges, and the repair flow for the `ambiguous` and `missing` outcomes. That is product design, and it is the part most likely to be underestimated.

How it would be judged: a corpus of edit-and-replay scenarios (change a dimension, insert a feature earlier, reorder, suppress, roll back) measuring the fraction of stored references that resolve exactly, recover uniquely, go ambiguous or break. There is already a `topology-naming` test file and a `cad-platform-acceptance` harness to hang that corpus on. A number, not a diagram, decides this.

### 2.7 What happens to every existing saved project

The saved file is JSON with `format`, `schemaVersion: 1`, bodies stored as packed base64 meshes, and an optional `design` history. There are three populations:

1. **Bodies with a complete, replayable history.** Replaying the timeline on the exact kernel rebuilds them. These are the only bodies that can become exact.
2. **Bodies with a feature record but no replayable history** (the pre-timeline `feature` summary on a `GeneralSolidBody`, which records only operation, plane and one value). Not enough to rebuild; they stay meshes.
3. **Imported meshes, SubD forms, and results of the old free-form Boolean.** No exact counterpart. They stay meshes permanently, and a Catmull-Clark limit surface has no exact equivalent at an extraordinary vertex, so "finish form to B-rep" is an approximation with a stated deviation or it is nothing.

The rule that keeps this honest: **opening a file changes nothing.** No migration on open, no silent rebuild, no new schema version. A project opens on the mesh path; rebuilding it on the exact path is an explicit, revisioned, undoable action the user asks for, with a report of what was rebuilt and what stayed mesh. `schemaVersion` can stay 1 because no kernel handle is ever persisted, but only if the marker that says which kernel produced a body is put in the right place. `validateGeneralSolidBody` is strict about the body's own keys: it accepts exactly `id`, `name`, `visible`, `color`, `positionsMm`, `indices` plus the optional `feature`, `brep` and `subd`, and rejects a body carrying any other key, so a new top-level field would make files written by the new build unreadable by the old one. The `brep` record is not checked that way: its unlisted keys are tolerated, which is how `origin` already lives there. The kernel marker therefore belongs inside `brep`, beside `origin`, and then old and new builds read each other's files. Every body's kind is labelled in the model browser, and a mesh body is never described as exact. `cad-document-store` already carries a schema-bound migration-trace contract for the other document model, and it is the right shape to reuse if a version bump does become necessary.

## 3. What was measured, what was not

Measured here, reproducible with the compiled packages: reference-runtime extrude time and output topology; triangle Boolean time and output growth across four operand sizes; the refusal on coincident faces; the saved-file cost of one cut body; the raw, gzip and brotli sizes of the MediaPipe WASM binary and of `manifold.wasm`; the counts quoted in section 1 (45 operation kinds, 38 solid feature kinds, 19 general-body operations, 42 capability records of which 1 is `qualified`, 141 dependency records, 15,244 lines of mesh geometry, 30 modules reading `faceTriangles`).

Quoted from a source, not measured: the 7,819,105-byte hand model size (asserted by the build gate); the "two binaries of about 10.8 MB each" for `replicad-opencascadejs` 0.23.0 (the OCCT gate document, from a local inspection recorded there); the review's "6-10 wks".

**Not measured, and not guessed:**

- The size of a module-trimmed OCCT WASM build, raw or compressed. No binary is present and there is no network.
- Cold start: time to fetch, compile and instantiate that module on a mid-range laptop and on a phone.
- Operation times: extrude, Boolean, fillet, shell, loft, STEP round trip, on PS3D's own corpus.
- Peak memory, and the behaviour of repeated create/rebuild/dispose cycles against a memory budget.
- Whether a usable build is single-threaded, and what threads would buy.
- Naming survival on an edit-and-replay corpus.
- Anything that needs a browser. There is no browser in this task.

Every one of those is a Stage 0 deliverable, and none of them can be argued into existence.

## 4. A staged plan

Weeks are for one focused engineer-stream and assume the licence review does not block. Each stage ships behind a flag and is reversible until its exit criteria are met.

| Stage | Content | Weeks | Exit criteria |
| --- | --- | --- | --- |
| **A. Move today's path off the main thread** (do this whichever way the decision goes) | Run the mesh rebuild and the triangle Boolean in a worker, with generation tokens, timeouts and cancellation, reusing the model-worker patterns. No kernel, no dependency, no licence question | 2-3 | A 7-second cut no longer freezes the UI; cancel works; the last valid revision survives a timeout; existing tests unchanged |
| **0. Spike and decide** | A reproducible, module-trimmed OCCT WASM build (kernel, math, 2D/3D geometry, BRep, primitives, Boolean, fillet, offset, mesh, healing; data exchange later). Measure size raw and compressed, cold start on two devices, memory, and a 20-operation golden set. Legal review of LGPL-2.1 plus the OCCT exception for a bundled WASM artifact, including the relink/replacement evidence the gate document demands. Decide single-threaded or `require-corp` | 3-5 | Written numbers for every item in section 3's "not measured" list; a licence conclusion; a go or no-go |
| **1. Kernel behind the existing boundary** | The worker entry, the trusted hashing loader, the manifest, the gate changes in 2.1, and the first operation slice (primitives, planar faces from solved profiles, extrude, revolve, Boolean) with per-face tessellation to the viewport, shadow-compared against the mesh path | 5-7 | Shadow comparison within tolerance on the corpus; Boolean success rate at least as good as the mesh path; worker isolation and timeouts hold; the build gate passes with exactly two identified WASM workers |
| **2. Persistent naming** | Lineage maps per feature, lineage-path names, the resolver wired to the app's picks, and the repair flow for ambiguous and missing. Migrate hole placement, picked-edge fillet and sketch-on-face to real references, keeping today's coordinates as the fingerprint | 5-8 | An agreed corpus number for exact plus unique-recovered on parameter edits, with every other case reported, never silently retargeted |
| **3. Local operations on exact** | Fillet (constant, then variable), chamfer, shell, draft per face, holes with modelled threads, patterns on general bodies, offset and replace face | 7-11 | Each kind passes shadow mode, then becomes the default for new features |
| **4. Sheet metal and surfaces** | Flanges, hems, reliefs, jogs, lofted bends and the flat pattern from exact faces; ruled, loft, patch, trim, extend, stitch, thicken as real NURBS faces; SubD finish as fitted patches with a reported deviation | 8-14 | Flat patterns agree with the existing sheet-metal tests; stitching a closed set yields a valid solid; the SubD deviation is shown in the UI |
| **5. Exchange, and retirement of the mesh kernel for new bodies** | STEP and IGES in and out of exact geometry, exact mass properties and section curves for drawings; the mesh kernel kept only for imported meshes and old files | 5-8 | A STEP round trip preserves surface types; nothing labelled exact is a mesh |

Stage A plus Stage 0 is 5 to 8 weeks and settles the question with numbers. Stage 0 plus Stage 1 is the 8 to 12 weeks that the review's "6-10 wks" is really describing. The whole programme, Stage A through Stage 5, adds up to 35 to 56 weeks of focused work, which is eight to thirteen months: a little longer than the standing plan's six to twelve, because this plan puts the worker move and the naming repair flow inside the estimate rather than beside it. Any plan that claims the product is "on OCCT" in a quarter has cut scope, not solved the problem.

## 5. Risks, in order, with what each costs

| Risk | Evidence it is real | Cost if it bites | Mitigation |
| --- | --- | --- | --- |
| **Licence and distribution block the browser build** | The gate document already forbids shipping an unattested binary and names the LGPL static-link question as the least settled part | Stage 0 is spent and Stage 1 never starts; the fallback is a native worker, which gives up offline use in a plain browser tab | Do the legal review first, in parallel with the build spike, not after it |
| **The reproducible trimmed build is itself a project** | PS3D has never built a C++ toolchain artifact; the gate demands source tag, commit, archive hash, bindings configuration, patches, Emscripten and CMake versions, the full command, enabled modules, output hashes and an SBOM relationship | Stage 0 slips from weeks to months, and the project acquires a build it cannot maintain | Time-box Stage 0 hard; if a reproducible build is not standing at the box's end, the answer is no for now |
| **Naming never reaches a usable number** | History maps lose information at merges and imports; the resolver's `ambiguous` and `missing` outcomes exist because no algorithm removes them | Stage 2 ships a kernel whose references break on edits, which is worse for users than today's coordinate-based picks | Measure on a corpus before promoting; build the repair flow as a first-class feature, not an error state |
| **Cold start and size make the app feel worse** | The existing 11.8 MB WASM plus 7.8 MB model is already slow enough that the hand worker gives it a 30-second readiness timeout before failing safely; that timeout is the project's own estimate of the worst case, not a measured load time | Users who never touch an exact feature pay for it | Lazy load, exactly as hand control does; keep the mesh path for first paint; cache immutably; never block the first render on the kernel |
| **Two geometry worlds in one file for a long time** | Three populations of saved bodies (2.7), and SubD has no exact counterpart at all | Confusion about what a body is, and a mislabelled capability, which is this project's worst failure mode | Label every body's kind in the browser and the file; never imply exactness a body does not have |
| **The main-thread rebuild loop fights the worker** | `design-regeneration.ts` is 896 lines of in-process async rebuild on the main thread | Stage 1 lands a kernel that is correct and feels slower than the mesh path because of round trips | Stage A first; keep the session in the worker; batch a rebuild as one conversation, not one call per shape |
| **Weakened source-identity property** | `verify-source-identity.mjs` hashes a closure of 14 TypeScript files; a compiled artifact cannot join it | The project trades "every byte of the evaluator is source-hashed" for "the artifact is attested" | Make the attestation record as strong as the hash it replaces, and say plainly in public documentation which property the product now has |
| **Scope creep into writing a kernel** | The standing plan already names this the most expensive mistake available | Years | Option E stays out of scope; gaps are closed by using the kernel's operations |

## 6. What would have to be true to say yes

Each of these is falsifiable, and each has the measurement that settles it. If any of the first four fails, the answer is no, and the mesh path continues.

1. **Licence.** Counsel accepts an LGPL-2.1-with-exception WASM artifact in the public build, and the relink/replacement evidence the gate document lists can actually be produced.
2. **A reproducible build.** A module-trimmed OCCT WASM artifact can be rebuilt byte-for-byte from a recorded command, and its full dependency record can be written.
3. **Size and start-up.** The trimmed artifact is small enough compressed, and instantiates fast enough on a mid-range laptop and a phone, that a lazy first use is acceptable. Set the bar before measuring, not after. A defensible bar, given that the hand runtime already ships: compressed transfer no larger than the MediaPipe WASM's 2.4 MB brotli figure times three, and time-to-first-operation under five seconds on a mid-range laptop.
4. **Correctness on PS3D's own corpus.** On the 20-operation golden set, every finite output is an exact B-rep handle, volumes, areas, bounds and topology counts match reference tolerances, invalid results are rejected rather than returned, and the Boolean success rate is at least as good as the mesh path's.
5. **Single-threaded unless proven otherwise.** Threads are adopted only if profiling on the golden set shows a difference that matters, because they cost cross-origin isolation.
6. **Naming measured, not asserted.** The edit-and-replay corpus exists and reports a number before any feature kind is promoted.
7. **No capability is relabelled before its corpus passes.** The public registry stays at 1 `qualified` capability until an exact operation earns the label.

## 7. Recommendation

**Yes to Stage A now, yes to a hard time-boxed Stage 0 beside it, and no to committing the programme before Stage 0 produces numbers.**

The evidence this rests on:

- The boundary already exists and is tested. 5,500 lines of protocol, transport, attestation and resolver were written for exactly this kernel and are currently dark. That is the strongest argument for adoption, and it means the integration risk sits in the build and the licence, not in the architecture.
- The app's data model already separates named faces from display triangles, and already stores hybrid references in saved files. The review's "keep the mesh strictly as a view cache" is a change of ownership, not a rewrite.
- The mesh Boolean's measured cost and growth confirm the review's diagnosis without needing the kernel argument: 0.55 ms per target triangle, seconds per cut, results that grow six-fold, and all of it on the main thread. Stage A fixes the worst of the user-visible symptom in two to three weeks with no dependency, no licence question and no gate change. It is the highest ratio of relief to risk available, and it is needed whatever the kernel decision is.
- The distribution question is answerable because it has been answered once already. PS3D ships 19.6 MB of hash-pinned, same-origin, immutably cached, lazily loaded binary today, with a build gate that re-hashes every byte. The OCCT path is that pattern a second time, plus a licence problem the hand runtime did not have.
- The CSP needs no change for a single-threaded module, and cross-origin isolation is cheap for this app specifically, because it already fetches nothing cross-origin and already forbids being embedded. One of the standing plan's stated risks is smaller than it looks.
- Against all of that: nobody has measured a trimmed OCCT build, its cold start, its memory, or its behaviour on PS3D's corpus, and the reproducible-build obligation this project has set itself is heavier than the integration. Deciding before those numbers exist would be deciding on argument, which is the thing this spike exists to avoid.

## 8. What the project would give up

- **"No kernel download."** Today the app runs in a tab with a pure-TypeScript geometry path. After adoption, exact modelling costs a multi-megabyte fetch and a compile, however carefully it is deferred.
- **One auditable source closure.** The evaluator's identity is a hash of 14 TypeScript files; the kernel's identity becomes an attestation record about a compiled artifact. That is weaker and must be described as such.
- **A C++ build to maintain.** Emscripten, CMake, module selection, and a rebuild obligation for every OCCT security or correctness update.
- **LGPL obligations in perpetuity:** notice, source availability, and the practical ability of a user to replace the OCCT portion.
- **Dead weight that cannot be deleted.** 15,244 lines of mesh feature code still has to work for imported meshes, SubD forms and old files, so for years the project maintains two geometry paths instead of one.
- **Some SubD honesty.** "Finish form" to exact geometry stays an approximation with a stated deviation, whatever kernel is underneath.

None of that argues against adoption. It argues for adopting on measurements, in stages, with the mesh path intact until each stage has earned its promotion.
