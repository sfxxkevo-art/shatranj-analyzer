# Third-party components

The files in this repository that are not part of the site's own source are listed
here with their exact upstream revision, build reference and licence.

## Stockfish (WebAssembly build) - current engine

Files shipped in this repository for the engine the site runs today:

| file | sha256 |
| --- | --- |
| `1-sf19.wasm` | `ee4f115bdb2d32cadf96cada104a05b5ec257d7ad6f57582190b49bc71f096de` |
| `1-sf19.js` | `ccb130d7ff29408531c47d859a49f91d59d4f482d05a53eb1a3231a4f624c91a` |

- Build: **stockfish.js 19.0.1**, "lite, single-threaded" (`stockfish-19-lite-single.js`
  + `.wasm`, 28,220 + 1,845,971 bytes), from
  <https://github.com/nmrugg/stockfish.js/releases/tag/v19.0.1>.
- Both files are the upstream release **unmodified**. The `1-` prefix comes from
  GitHub's web uploader, which numbers uploaded files; the loader derives the wasm
  filename from its own script name (`1-sf19.js` -> `1-sf19.wasm`), so the pair works
  as-is.
- Engine: Stockfish 19 (NNUE, lite network), GPL-3.0. Upstream source:
  <https://github.com/official-stockfish/Stockfish> and the loader project
  <https://github.com/nmrugg/stockfish.js>. Licence text in [`LICENSE`](LICENSE).

## Stockfish (WebAssembly build) - previous engine, kept for reference

| file | sha256 |
| --- | --- |
| `stockfish.wasm` | `45816b436eb8c180acb2c5b9fda0148101f411edbfa6bf919918e0a362eafca8` |
| `stockfish.wasm.js` | `064175042d8b72eb9fba8311b730f6f5cebcfec736494698d675dc433f3bd275` |

- Package: `stockfish.js` **10.0.2** on npm (published 2019-08-15), npm tarball
  <https://registry.npmjs.org/stockfish.js/-/stockfish.js-10.0.2.tgz>,
  tarball shasum `c8206aa3b0290171ace52b463a74112ea1f83989`.
- Exact release commit: **`e105072e84cf8ee5dd5219e2c5be29c3b8bf8a5a`**
  ("stockfish.js: Bump 10.0.2", 2019-08-15) in
  <https://github.com/lichess-org/stockfish.js> (published at the time as
  `niklasf/stockfish.js`).
- Engine source (Stockfish 10, multi-variant): vendored in that commit under `src/`:
  <https://github.com/lichess-org/stockfish.js/tree/e105072e84cf8ee5dd5219e2c5be29c3b8bf8a5a/src>
- Build reference: `./build.sh` at that commit, built with Emscripten 1.38.41
  (`make COMP=emscripten ARCH=wasm`, loader minified with uglifyjs); the release
  commit notes "Updated emscripten (1.38.41)".
- Licence: **GNU General Public License v3** - full text in [`LICENSE`](LICENSE).
  The engine binaries are redistributed unmodified; the corresponding source is the
  `src/` tree at the commit above.
- The engine identifies itself as "Stockfish 64 POPCNT Multi-Variant"; the version
  field is empty because the build had no git metadata.

## Chess pieces (SVG)

- The board pieces are the **Cburnett** standard set (`Chess_klt45.svg` etc.),
  embedded as data URIs in `style.css`.
- Author: Colin M.L. Burnett. Licence: **CC BY-SA 3.0**
  (<https://creativecommons.org/licenses/by-sa/3.0/>).
- Source: Wikimedia Commons,
  <https://commons.wikimedia.org/wiki/Category:SVG_chess_pieces>.

## chess.js

- File: `chess.js`, version 0.10.3, unmodified.
- Licence: BSD-2-Clause, copyright Jeff Hlywa.
- Source: <https://github.com/jhlywa/chess.js>

## Site code

`index.html`, `style.css` and `app.js` are the site's own code and are covered by
the GPL-3.0 licence in [`LICENSE`](LICENSE).
