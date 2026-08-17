# Scoresheet

A Chrome side panel that reviews your finished Chess.com games with Stockfish
and shows the move you should have played instead.

It never touches a chess.com page. No content scripts, no host permission for
the site itself, no DOM injection. It pulls your completed games from the public
data API and analyses them locally. That is the whole point of the design: the
extension is inert while you are playing.

## Two files you have to add yourself

Chrome extensions cannot load remote scripts, so both dependencies get vendored.
Neither is included here because of file size and licensing.

**1. chess.js** into `lib/chess.js`

Grab the ESM build of chess.js v1.x:

    npm install chess.js@1
    cp node_modules/chess.js/dist/esm/chess.js lib/chess.js

**2. Stockfish** into `engine/stockfish.js` and `engine/stockfish.wasm`

You need a **single threaded** build. The multi threaded builds require
`SharedArrayBuffer`, which requires cross origin isolation headers, which you
cannot set on an extension page. Options that work:

- `lila-stockfish-web` single threaded asset from the Lichess repo
- `stockfish.js` from the nmrugg/stockfish.js releases, the `stockfish-nnue-16-single` variant
- `stockfish.wasm` from lichess-org, the non threaded build

The npm route for the nmrugg variant, which is known to work:

    npm install stockfish@16
    cp node_modules/stockfish/src/stockfish-nnue-16-single.js engine/stockfish.js
    cp node_modules/stockfish/src/stockfish-nnue-16-single.wasm engine/stockfish.wasm
    cp node_modules/stockfish/src/nn-5af11540bbfe.nnue engine/

Two quirks of that build. It hardcodes its original wasm filename inside the
js, so after renaming replace every `stockfish-nnue-16-single.wasm` string in
`engine/stockfish.js` with `stockfish.wasm`. And it ships its NNUE network as
the separate `.nnue` file above, which must keep its original name; `engine.js`
switches NNUE on at startup, and builds without that option ignore the switch.

Filenames matter. If your build names them differently, either rename the files
or change `ENGINE_PATH` at the top of `engine.js`.

## Install

1. Open `chrome://extensions`
2. Turn on Developer mode
3. Load unpacked, pick this folder
4. Click the toolbar icon to open the side panel

## How it works

    sidepanel.js  ──►  api.js       fetches finished games from api.chess.com
                  ──►  analysis.js  walks the PGN, classifies every move
                  ──►  engine.js    Web Worker running stockfish.wasm

The analysis walks the game once and evaluates every position at your chosen
depth. Centipawn loss for one of your moves is the eval before it minus the eval
after, flipped for colour. Bands:

| Loss        | Mark |
|-------------|------|
| 40 to 89    | `?!` |
| 90 to 199   | `?`  |
| 200 or more | `??` |

Two filters keep the report honest. Moves before ply 8 are skipped, since
opening theory produces meaningless centipawn swings. Positions already past
plus or minus 7 pawns are skipped, since loss stops meaning anything once the
game is decided.

Accuracy uses the win percentage curve, so the number is roughly comparable to
what chess.com and lichess show you.

## Speed

Depth 14 on a single thread is around 0.5 seconds per position, so a 40 move
game takes roughly a minute. Depth 18 is four to five times that. Drop to depth
12 if you want a fast pass over many games, raise it to 18 when you actually
care about a specific position.

`Hash` is set to 64 MB in `engine.js`. Raise it if your machine has room.

## Fair play

Analysis runs only on games that have already ended, pulled from the archive
endpoint. Do not modify this to read a live game. Engine assistance during play
gets accounts closed permanently, and appeals almost never succeed.

## Things you might add next

- Batch mode: `aggregate()` in `analysis.js` already rolls several reports into
  per opening and per phase error counts. Wire a "analyse last 20 games" button
  to it and you get the pattern data that the built in Game Review does not give
  you.
- A board preview per finding. You already have the FEN on every finding object.
- Plain language explanations by sending the FEN, the played move, and the
  engine line to an LLM.
- IndexedDB cache keyed on game URL plus depth so you never re-analyse a game.

## License

MIT for everything in this repository. The vendored dependencies you add
yourself keep their own licenses: chess.js is BSD-2-Clause, and Stockfish,
including the wasm builds and the NNUE network, is GPL-3.0. That licensing
difference is one of the reasons they are not committed here.
