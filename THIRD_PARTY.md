# Third-party components

The files in this repository that are not part of the site's own source are listed
here with their exact upstream revision, build reference and licence.

## Stockfish (WebAssembly build)

Files shipped in this repository (unmodified):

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

## chess.js

- File: `chess.js`, version 0.10.3, unmodified.
- Licence: BSD-2-Clause, copyright Jeff Hlywa.
- Source: <https://github.com/jhlywa/chess.js>

## Site code

`index.html`, `style.css` and `app.js` are the site's own code and are covered by
the GPL-3.0 licence in [`LICENSE`](LICENSE).
