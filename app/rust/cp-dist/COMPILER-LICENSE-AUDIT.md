# Compiler license audit — 2026-10-27

**Disposition: the project's own code remains MIT. The license inventory gate
passes for the pinned rebuilt C/C++ artifact set and its notice companions.**
The owner approved releasing this C/C++ set on 2026-10-30. The old browsercc
binary set is superseded, not retroactively cleared. See [CPP-REBUILD.md](CPP-REBUILD.md)
for exact scope, build evidence and remaining non-license release gates.


## What is cleared and what was added

The bundled integration uses `@bjorn3/browser_wasi_shim` 0.4.2 under its MIT option
and adapts the MIT Weblings worker protocol/sysroot format at
`d0cd7a9f3af7d8249b3948ac0e19d2afc0d01633`. Their full notices already reside in
`dist/THIRD-PARTY-NOTICES.txt`; the distribution check now verifies both the names
and complete text. The CodeMirror C++ grammar retains its MIT notice too.
The project's LICENSE is unchanged. No compiler binaries are committed or packed.

Added a separate `third-party/compiler/manifest.json` and source notice corpus.
Each snapshot records its immutable source URL and SHA-256. The build emits
`dist/COMPILER-NOTICES.txt`, this audit, and `compiler-license-manifest.json` so
npm consumers receive the findings and available external notices. The local
asset-preparation script also copies these companions beside each toolchain.
The rebuilt C/C++ additions resolve its scoped inventory gaps.

`npm run check:compiler-licenses` verifies notice hashes. Adding `-- --release`
fails unless the owner has set `releaseApproved`. Use `-- --release --toolchain=cpp`
for the rebuilt C/C++ license gate, which passes. This is an explicit
compiler release gate, not a claim that a normal build is approved for release.

## Historical browsercc C/C++ findings (superseded by the pinned rebuild)

The reviewed npm archive is browsercc 0.1.1, source
`86168bacf0fe7c662e3e65a2e3006ceb159cd0dc`; exact asset hashes are recorded in
`src/runtime/cpp/assets.ts` and the audit manifest. The wrapper's MIT LICENSE
has no explicit copyright-holder line; it is preserved verbatim. Package metadata
names Daniel Bertalan as author; no invented copyright line was added.

The recipe builds Clang/LLD from LLVM 20.1.2 (`58df0ef89dd64126512e4ee27b4ac3fd8ddf6247`).
It obtains libc++, libc++abi and compiler builtins from WASI SDK 25's LLVM revision
`ab4b5a2db582958af1ee308a790cfdb42bd24720`, and wasi-libc revision
`574b88da481569b65a237cb80daf9a2d5aeaf82d`. These are distinct LLVM inputs.
Their primary license texts are retained, including LLVM exceptions and legacy
NCSA terms. wasi-libc's umbrella references Apache/LLVM, Apache, MIT, cloudlibc
BSD-2-Clause, musl MIT, musl-fts BSD-3-Clause and allocator notices; these referenced
texts and allocator attribution headers are included.

The recipe explicitly removes sysroot `share/` and VERSION (share/ was later
confirmed to contain symbol/configuration data, not a standalone license bundle),
and the distributed
sysroot contains no standalone license/copyright files. It also selects Emscripten
`latest`, with no immutable SDK revision or complete linked-host-library list.
The compiler Wasm files contain no producer/custom metadata that resolves that
version. Root LLVM notices explicitly defer to component/file-level third-party
terms; copying only the root license is not a complete compiler notice bundle.

**Historical C/C++ blockers (resolved by replacement):** obtain upstream provenance plus a complete notice/SBOM bundle,
or rebuild from pinned LLVM, Emscripten and WASI inputs while preserving notices.
Account for Emscripten glue, linked libc/libc++/allocator code, and LLVM's included
third-party code. Compare any replacement hashes and rerun browser/size tests.
The current CDN pointer does not make the missing attribution irrelevant.

## Go (audited 2026-10-30, origins reviewed 2026-11-12, approved 2026-11-13, released in 0.23.0)

Released as an experimental language in code-playpad 0.23.0, by the owner's decision of
2026-11-14. The runtime in `src/runtime/go/` uses these assets, and every build registers it. Its
default asset URL is the toolchain package's 0.2.0 on jsDelivr, which ships `compile.wasm` as
`compile.wasm.gz` (jsDelivr refused the 52.6 MB file in 0.1.0); the runtime checks the decoded
bytes against the asset lock. Its toolchain package, `packages/toolchain-for-go`, is assembled locally
by `scripts/pack-go-toolchain.mjs`, and is no longer private: the owner decided on 2026-11-14 to publish it to npm as `@code-playpad/toolchain-for-go`; 0.1.0 and 0.2.0 were published that day. The
`code-playpad` package carries the Go runtime's own code, not the compiler files. `check-dist --publish`
refuses to publish while the Go gate is blocked, and the combined `-- --release` gate counts Go.
`check:compiler-licenses -- --release --toolchain=go` fails until the statuses in `third-party/compiler/go/manifest.json`
all close. License evidence, reproducibility and owner approval are tracked and closed
separately. An approval applies only to the exact records it names, and regenerating
different records resets it.

**Scope.** The official Go 1.27.3 release, unmodified, built for `js/wasm`:
`cmd/compile`, `cmd/link`, `wasm_exec.js`, and the closure of 32 public packages.
`toolchains/go/build.py` regenerates the records from the pinned archive.

| Recorded | What it covers |
|---|---|
| `inputs` in `provenance.json` | 1,559 Go, assembly, header and embedded files from `go list`, each hashed |
| `supportFile` | `wasm_exec.js`, hashed separately |
| Notice files | `LICENSE`, `PATENTS` and vendored license texts, copied in rather than listed as inputs |
| The archive hash | The `go` command and tools that perform the build, which aren't shipped |
| Source tarball hash | Recorded only. It is unused, unverified, and not compared with the archive's `src/` |

**Terms found.** Go's default is BSD-3-Clause, with the patent grant in `PATENTS`. These
files state something else, or something in addition:

| Source | Where | Terms stated |
|---|---|---|
| `golang.org/x/telemetry` | Compiler | BSD-3-Clause |
| pprof fork, `internal/profile/graph.go` | Compiler | Apache-2.0 |
| Inferno, Plan 9, Vita Nuova | Compiler and linker | MIT-style |
| plan9port (Russ Cox) | Linker | MIT |
| FreeBSD ELF headers | Linker, and `debug/elf` in the compiler | BSD-2-Clause |
| Rijndael reference code | `crypto` in the compiler | Public domain, by its notice |
| Sun, FreeBSD msun | `math` | Use freely if the notice is preserved |
| Cephes (Moshier) | `math`, `math/cmplx` | A readme grant: "may be used freely" |

**Method.** These are scans and a reading of what they found, not legal advice or a
certification of the artifacts.

- Comment blocks with notice wording were extracted and reviewed, including notices that
  follow the standard Go Authors header in the same block; none did. The patterns can miss
  unusual wording.
- Lines naming an origin ("derived from", "ported from") are listed in
  `source-notice-inventory.json`. Most are ordinary prose. The ones naming outside code
  without a notice are `sha3/keccakf.go` (see below), `math/pow.go` (special cases from
  FreeBSD `e_pow.c`) and `runtime/softfloat64.go` (Hacker's Delight).
- 131 inputs are marked as generated and listed in the inventory. `origin-review.json` places
  each one in a group by its generator and what the generator reads.
- Selected files were searched for GPL, LGPL, AGPL, MPL, Creative Commons and non-commercial
  terms, and no license use was found. A scan can't find an origin a file doesn't mention.

**Notices.** `THIRD-PARTY-NOTICES.txt` goes with the toolchain. `PROGRAM-NOTICES.txt` is for
programs linked with the runtime and subset. It has no Apache text because, in the recorded
graph, the Apache file isn't in that closure.

**Origin review (2026-11-12).** `origin-review.json` records what was found about code and
data from outside the Go project. Its sources are saved in `origin-evidence/` with full
hashes, and the gate fails if one changes. `build.py` appends the notices it lists, and
`toolchains/go/origin_checks.py <goroot>` repeats the source comparisons below; each check
shows only that certain text is or isn't present. Codex reviewed the record the same day and
required corrections, re-reviewed the corrected record and required five more, then three narrower ones to the
check labels. All are applied. A fourth review confirmed those three and found Go's declarations in the normal
package; a fifth confirmed that fix at `a43761d` with no blocking finding. The record has changed since to say so, and to describe the toolchain package.

| Item | Ships in | Found | Status |
|---|---|---|---|
| Cephes, 12 files in `math` and `math/cmplx` | Compiler and programs | The readme allows free use. Moshier permitted BSD distribution to a Debian packager (2004) and to torch-cephes (2013); neither names Go. | Accepted by the owner on 2026-11-12 as a risk. Acceptance can't add rights the permissions lack. |
| Keccak, `sha3/keccakf.go` | Compiler | `Keccak-inplace.c` in the Keccak team's 3.2 package is CC0. Go's rounds match it in the order of all 96 rotations and 100 lane writes. Versions 3.0 and 3.1 weren't checked. | Recorded; no notice needed |
| Hacker's Delight, `runtime/softfloat64.go` | Compiler and programs | The archived site permission allows use and distribution of its code without attribution. `mullu` follows `mulhu`; `divlu` follows `divlu2`. | Recorded |
| `math/pow.go` | Compiler and programs | The main algorithm differs from FreeBSD's `e_pow.c`; the special-case lists overlap. | 2004 Sun notice added to both notice files |
| Unicode 17.0.0 data, `unicode/tables.go`, `strconv/isprint.go` | Compiler and programs | Unicode License v3, from a copy archived 2025-09-20. The generator reads five UCD files; four point to Unicode's terms-of-use page for the license, which wasn't captured. | Notice added to both files |
| RE2, `regexp/syntax/perl_groups.go`, `doc.go` | Compiler and programs | Generated with RE2's script and documentation | RE2's license added to both files |
| `wasmgen`, 2 files | Compiler | The generator is Go's own and holds its tables in its source. It reads one existing file, Go's merged list of generic op names, which feeds `opGen.go` and not these two files. | Recorded |
| Arm instruction tables, 6 files | Compiler | Arm's A64 ISA XML carries a proprietary notice that grants no license and reserves reproduction. The files keep instruction and register names, operand patterns and encodings. No comment in them has the form of Arm's operand descriptions; nothing broader was shown. The input of `sysRegEnc.go` wasn't traced. | Accepted by the owner on 2026-11-12 as a risk, for these six files. Acceptance can't add rights the notice withholds. |
| Intel XED and riscv-opcodes tables, 5 files | Compiler | Go doesn't record which revisions it used. GitHub lists one commit for XED's `LICENSE` path, an Apache-2.0 text from 2016-12-16; that describes the repository's license file, not each data file or the revision Go read. riscv-opcodes added its license in 2022, after Go first generated `inst.go`. Both license texts are in the toolchain notices as a precaution. | Accepted by the owner on 2026-11-12 as a risk, for these five files. The revisions remain untraced, and what the files keep wasn't examined. |
| Five further instruction-table files | Compiler | `opGen.go`, `rewriteAMD64.go` and `rewriteARM64.go` carry op names generated from the same Arm and XED data. `arm64/encoding_gen.go` comes from the Arm data and repeats Arm's operand descriptions in 231 comment lines (175 distinct, all found word for word in Arm's 2025-12 XML), which aren't compiled. `ppc64/asm9_gtables.go` is generated from Power ISA data; its terms weren't looked up. The last two have no standard generated marker, so the first scan missed them. | Accepted by the owner on 2026-11-12 as a risk, for these five files. The Power ISA terms remain unread, and acceptance can't add rights that Arm's notice or those terms withhold. |

**Status of the three parts.** All three are closed. The Go license gate passes for the records
with digest `f419ef9d51fe3bf6e591280cbe31123cea9a8c0e4d96a95de855a08c8fc6e094`.

- **License evidence:**
  - No item is open. Codex reviewed the toolchain package at `216d7c5` and `2306f56`, required
    corrections each time, and confirmed `9a684b8` with no blocking finding. A local assembly
    ships both notice files unchanged; Claude ran the Go browser test against it in Chromium 153,
    Firefox 155 and WebKit 26.6, before the package was renamed. The owner renamed the package
    `toolchain-for-go` on 2026-11-12: Go's brand guidelines (go.dev/brand) list "[name or
    description] for Go" as an authorized naming form and send other names to
    trademark@golang.org. That is this project's reading, not a legal conclusion.
  - Marked complete on 2026-11-13, together with the owner's approval and for the same records.
    Any change to the records resets both.
    The widget can't download a compiled program, and a feature that does must include `PROGRAM-NOTICES.txt`.
- **Reproducibility:** two clean builds on the owner's Mac are identical. A GitHub-hosted macOS 15
  runner (`.github/workflows/go-clean-build.yml`) built twice and matched the committed lock,
  notices, provenance and inventory. Its five-file report is saved in
  `third-party/compiler/go/cross-host/`, and `reproducibility.json` names the run. The report
  lists the hashes of the build script, the input lock, the injected file, the asset lock and
  the four documents the runner compared; the gate refuses the result if any of them differs
  now, and `build.py --write-evidence` drops it. The gate also requires the report to be
  complete: each asset and the pinned archive once with the locked hash, both result lines, the
  source-check line, and the run's own folder of plain files.
  Limits: a second machine and macOS release with the same architecture, the same pinned archive
  and the same build script. It isn't a build from another platform or with another bootstrap
  toolchain, which the input lock doesn't allow. The two builds on the runner shared one
  unpacked archive. The compressed sizes in the asset lock come from Python's zlib, version
  1.2.12 on both machines. The report is unsigned.
  Codex reviewed the first record at `97efc60` and required the checks above. It then reviewed
  this record at `a991a90`, read the run on GitHub, found the saved report byte-identical to the
  run's, and said the blocker can be cleared for this same-architecture comparison. The status
  is closed. That isn't approval of the audit. The approval digest covers `reproducibility.json`.
- **Owner approval.** The owner approved this audit on 2026-11-13, for the digest above, as summarized
  for them in one page (the approved risks, the limits and the open unknowns). It is not legal
  advice; no lawyer reviewed it. Approval doesn't publish `@code-playpad/toolchain-for-go`, give Go a
  default download address or enable Go in a release; each of those is a separate decision.
  Earlier, accepting the Cephes and instruction-table questions was not approval of the audit.

## Rust (removed 2026-10-29)

An experimental Rust runtime was removed before release. Its compiler came
from a fork whose imported backend lacked crate-specific license and
attribution statements. The project did not complete clearance before choosing
replacement: the owner chose not to ask the author, and any future Rust runtime
would replace those commits with project-authored code. Its audit, notice
corpus and evidence remain in git history on branch `codex/c-cpp-runtime`.

### License re-check for a project-built compiler — 2026-11-04

Scope: a future Rust runtime built from upstream rustc, with a
project-authored Wasm backend and link step in place of the fork's five
commits. This is a reading of upstream license terms, not legal advice or
release clearance. No compiler was built for this check. Upstream terms were
read from current `main` on 2026-11-04; the eventual build must record them at
its pinned revisions. These findings don't decide between the Cranelift and
LLVM routes, which still need comparing on semantics, download size, peak
memory and physical phones.

**Upstream components are permissive.**

- rustc and the standard library: MIT OR Apache-2.0, with exceptions tracked
  in `REUSE.toml`. Generate `COPYRIGHT.html` and `COPYRIGHT-library.html`
  with `generate-copyright` for the exact build, and check that they cover the
  new backend and the non-Cargo inputs. They don't replace reviewing additions
  they miss.
- compiler_builtins, part of the standard library:
  `MIT AND Apache-2.0 WITH LLVM-exception AND (MIT OR Apache-2.0)`.
- wasi-libc startup objects and `libc.a`: the same terms as the C/C++ sysroot,
  Apache-2.0 WITH LLVM-exception, Apache-2.0 or MIT, with CC0, MIT,
  BSD-2-Clause and BSD-3-Clause parts.
- Cranelift, regalloc2 and Waffle: Apache-2.0 WITH LLVM-exception.
  rustc_codegen_cranelift: MIT OR Apache-2.0.
- LLD: Apache-2.0 WITH LLVM-exception. The C/C++ clearance carries over only
  to identical, verified LLD inputs and artifacts; another revision or build
  configuration needs reconciling.
- An LLVM-backend route adds LLVM (Apache-2.0 WITH LLVM-exception) and any
  outside patches, such as homescoop's (Apache-2.0). Those need their own audit.

**Copyleft screen, not clearance.** Joining the October fork build's
wasm32-wasip1 target graphs to its registry inventory matched 222 of 295
compiler packages and 15 of 29 standard-library packages. No copyleft-only
declaration was found among the matched packages.

- `self_cell` is `Apache-2.0 OR GPL-2.0-only`; use the Apache-2.0 option.
- Seventeen ICU4X packages are Unicode-3.0 only, and `unicode-ident` is
  `(MIT OR Apache-2.0) AND Unicode-3.0`. All 18 need the Unicode-3.0 notice,
  whichever option is chosen for the rest.
- The other matched declarations offer a permissive option: MIT, Apache-2.0,
  Zlib, ISC, BSD-2-Clause, or choices that include one of these. Some use the
  old `MIT/Apache-2.0` slash syntax.
- The 73 unmatched compiler packages and 14 unmatched standard-library
  packages are path crates with no registry declaration. Most are rustc's own
  crates, but clif2wasm and riwl are among them. The join can't establish
  their terms.

The graphs are not proof of shipped code. A replacement build must regenerate
this evidence from pinned sources and its real targets, features and build
configuration, keep package checksums as well as names and versions, and
reconcile it with native libraries, generated or vendored code, link inputs
and shipped files.

**Fork commits.** The fork carries Rust's repository-wide MIT/Apache notice.
Section D.6 of [GitHub's Terms of Service](https://docs.github.com/en/site-policy/github-terms/github-terms-of-service)
says content added to a repository "containing notice of a license" is
licensed under the same terms, and definition A.14 counts modifications to
forked content as the user's own content. Together they support treating the
fork's additions as offered under MIT OR Apache-2.0, subject to applicable
exceptions, superseding agreements and the contributor's authority to license
them. This is supporting evidence, not independent verification of the origin
or ownership of every imported file. Earlier reviews did not cite it. The
project will still replace Forest Anderson's five commits.

bjorn3's three host commits are kept. Before release, record the basis for
each one separately: the repository notice, the contribution terms, the exact
commit and upstream base, the files touched and any file-specific exceptions.

**Independent implementation.**

- Give the implementing session a separately prepared behaviour and
  specification brief, with public references and independently authored
  fixtures. It must not see the fork's source, or the descriptions of that
  implementation in project discussion notes.
- Keep a source and provenance log for implementation decisions and any
  adapted code. Public availability alone doesn't establish reuse terms.
- Use upstream rustc and documented semantics as the correctness reference.
  If the old binary is used as a black box, record those observations
  separately; its bugs and exact output bytes are not the specification.
- Don't call the process a clean room unless the actual separation of
  information supports it.
- The tool-conventions repository is Artistic-2.0. Implementing its formats is
  fine; don't copy its text.
- Our patches to rustc files take upstream's MIT OR Apache-2.0. Modified
  Apache-only files, Cranelift for example, carry change notices.
- The owner chose MIT for the new backend code on 2026-11-04, the same as the
  rest of the project. Edits inside existing rustc files still take
  upstream's MIT OR Apache-2.0, as above.

**Trademark.** The [Rust trademark policy](https://rustfoundation.org/policy/rust-trademark-policy/)
lets a modified compiler use the Rust name without permission only for a few
kinds of change, mainly porting "to a different platform, architecture, or
system". Whether that exception covers a project-authored Wasm backend is
unresolved. Other changes need the Rust Foundation's written permission to use
the name, which it says it will usually give when they are small and clearly
communicated. Disclosure doesn't replace permission where permission is
needed.

- The owner decided on 2026-11-04 not to ask the Foundation. So a release must
  not call the modified compiler Rust. Describe it instead, for example as "an
  experimental browser compiler for Rust, based on rustc 1.NN with a
  project-authored Wasm backend", and state that it is not affiliated with or
  endorsed by the Rust Project or the Rust Foundation.
- Other unofficial compilers name themselves in the same way (checked
  2026-11-04): gccrs ("GCC Front-End for Rust"), mrustc ("Alternative rust
  compiler"), Ferrocene (its own registered name), and the browser builds
  Rubrc, Weblings and homescoop's `wasi-rustc`. Apart from Ferrocene's notice
  for its own name, none of them carries a trademark statement, and only
  homescoop lists its patches.
  This is common practice, not permission. If the Foundation objects, change
  the wording.
- In every case, ship a modifications list beside the compiler files.
- Set bootstrap's `build.description` so `rustc --version` names the
  code-playpad build. It identifies the build; it doesn't settle permission.
  Keep it the same across the compiler, the sysroot and any reused artifacts,
  because it changes crate IDs, symbols and caches.
- Naming the language "Rust" (`language="rust"`) is a language reference,
  separate from branding the compiler. Never say "official", and don't use the
  Rust logo as branding.

An LLVM route that only ports upstream rustc is closer to the porting case.

**Generated programs.** Programs are compiled and run locally in the visitor's
browser, and the widget has no export feature. They contain standard-library,
compiler_builtins and wasi-libc code. The compiler and sysroot are still
delivered to visitors, so their notices must be reachable with the served
toolchain, and any future export must carry the applicable runtime notices.
Running only in the browser is not a blanket license exemption. The next
section applies.

## Distribution and generated user programs

Retain upstream copyright/license texts and applicable NOTICE files; identify
modified upstream files where required by their licenses. Our separately authored
integration remains MIT. Upstream recipe modifications (sysroot rearrangement,
added bits/stdc++.h and stripped sections) are not our original authorship and need provenance in any replacement distribution.

Compiling a user's program does not by itself relicense its original source.
Linked libc/libc++ and other runtime code have their own terms. LLVM's
exception is relevant to embedded object code, not a blanket exemption for
redistributing the compiler, unrelated libraries or all generated programs.
Don't tell downstream users that every output is automatically MIT or obligation-free.

## Release checklist / owner actions

1. Keep C/C++ scoped to the rebuilt, verified hashes and notice companions.
2. Publish complete, immutable compiler distributions with companion notices;
   test the actual CDN compression, CORS and notice URLs. Current transfers are
   measured with a local gzip mirror, not verified production hosting.
3. Complete physical iPhone Safari and Android Chrome memory/lifecycle/cache
   testing. Desktop Chromium, WebKit and Firefox pass 22 checks each.
4. Run the packed React/bundler/CSP checks, and decide interactive-input scope.
   See compiler-validation.md for the detailed non-license gates.

Sources: immutable URLs for every retained text are in the manifest; the build
recipe is [browsercc](https://github.com/BertalanD/browsercc/blob/86168bacf0fe7c662e3e65a2e3006ceb159cd0dc/build.sh),
superseded by the pinned rebuild in `toolchains/cpp/`.

Validation: notice hashes, 77 tests, typecheck, build and distribution checks pass.
The npm dry-run (2026-10-29, after Rust's removal) contains all three audit
companions (932,733 bytes compressed, 77 files). Local asset preparation copies
them beside the toolchain. The combined release check fails until the owner
approves release; the rebuilt C/C++ check passes; successful packaging is not
release clearance.
