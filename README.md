# CHAOS CHESS

A no-dependency chess game for two players sharing one device. Enter through the intro, start a local match from the lobby, and switch between a clean 2D board and a tilted 3D-style view at any time.

## Run locally

```sh
npm start
```

Open [http://localhost:4173](http://localhost:4173). Node.js is the only requirement; Python and an install step are not needed.

## Play

Select a piece to see its legal moves, then select a highlighted square. The game supports check, checkmate, stalemate, castling, en passant, and all four promotion choices. Use **New game** to reset the board or **Lobby** to return to the menu.

Run the chess rules tests with:

```sh
npm test
```
