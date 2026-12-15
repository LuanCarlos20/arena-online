
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const crypto = require('crypto');

const app = express();
const server = http.createServer(app);
const io = new Server(server);
const PORT = process.env.PORT || 3000;

app.use(express.static('public'));

const rooms = new Map();

const makeCode = () =>
  crypto.randomBytes(3).toString('hex').toUpperCase();

function makeDeck() {
  const deck = [];

  for (let a = 0; a <= 6; a++) {
    for (let b = a; b <= 6; b++) {
      deck.push({ a, b, id: `${a}-${b}` });
    }
  }

  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }

  return deck;
}

function freshDomino(players) {
  const deck = makeDeck();
  const hands = {};

  players.forEach(player => {
    hands[player.id] = deck.splice(0, 7);
  });

  return {
    hands,
    boneyard: deck,
    board: [],
    turnId: players[0]?.id || null,
    started: players.length >= 2,
    winner: null,
    passCount: 0
  };
}

function publicRooms() {
  return [...rooms.values()]
    .filter(room => room.access === 'public')
    .map(room => ({
      code: room.code,
      game: 'domino',
      players: room.players.length,
      host: room.players[0]?.name
    }));
}

function emitLobby() {
  io.emit('lobby:update', publicRooms());
}

function getRoom(socket) {
  for (const room of rooms.values()) {
    if (room.players.some(player => player.id === socket.id)) {
      return room;
    }
  }

  return null;
}

function sendRoom(room) {
  io.to(room.code).emit('room:update', {
    code: room.code,
    game: 'domino',
    access: room.access,
    players: room.players.map((player, index) => ({
      id: player.id,
      name: player.name,
      host: index === 0
    })),
    domino: room.domino
  });
}

function nextPlayer(room, id) {
  if (!room.players.length) return null;

  const index = room.players.findIndex(player => player.id === id);

  return room.players[
    (index + 1 + room.players.length) % room.players.length
  ]?.id || room.players[0].id;
}

io.on('connection', socket => {
  socket.emit('lobby:update', publicRooms());

  socket.on('room:create', ({ name, access } = {}, cb = () => {}) => {
    name = String(name || 'Jogador').trim().slice(0, 20) || 'Jogador';

    let code;

    do {
      code = makeCode();
    } while (rooms.has(code));

    const players = [{ id: socket.id, name }];

    const room = {
      code,
      access: access === 'private' ? 'private' : 'public',
      players,
      domino: freshDomino(players)
    };

    rooms.set(code, room);
    socket.join(code);

    cb({ code });

    sendRoom(room);
    emitLobby();
  });

  socket.on('room:join', ({ code, name } = {}, cb = () => {}) => {
    code = String(code || '').trim().toUpperCase();

    const room = rooms.get(code);

    if (!room) {
      return cb({ error: 'Sala não encontrada.' });
    }

    if (room.players.some(player => player.id === socket.id)) {
      return cb({ code });
    }

    if (room.players.length >= 4) {
      return cb({ error: 'Sala cheia (máximo 4 jogadores).' });
    }

    if (room.domino.board.length) {
      return cb({
        error: 'Esta partida já começou. Peça ao anfitrião para iniciar uma nova rodada.'
      });
    }

    room.players.push({
      id: socket.id,
      name: String(name || 'Jogador').trim().slice(0, 20) || 'Jogador'
    });

    // Redistribui as pedras antes da primeira jogada.
    room.domino = freshDomino(room.players);

    socket.join(code);

    cb({ code });

    sendRoom(room);
    emitLobby();
  });

  socket.on('room:leave', () => leave(socket));

  socket.on('domino:play', ({ tile, side } = {}) => {
    const room = getRoom(socket);

    if (!room) return;

    const game = room.domino;

    if (!game.started || game.winner || game.turnId !== socket.id) {
      return;
    }

    const hand = game.hands[socket.id] || [];
    const position = hand.findIndex(piece => piece.id === tile);

    if (position < 0) return;

    const piece = hand[position];

    const left = game.board[0]?.a;
    const right = game.board.at(-1)?.b;

    if (!game.board.length) {
      game.board.push({ ...piece });
    } else if (
      side === 'left' &&
      (piece.a === left || piece.b === left)
    ) {
      game.board.unshift(
        piece.b === left
          ? { ...piece }
          : { a: piece.b, b: piece.a, id: piece.id }
      );
    } else if (
      side === 'right' &&
      (piece.a === right || piece.b === right)
    ) {
      game.board.push(
        piece.a === right
          ? { ...piece }
          : { a: piece.b, b: piece.a, id: piece.id }
      );
    } else {
      socket.emit('game:message', 'Essa peça não encaixa nessa ponta.');
      return;
    }

    hand.splice(position, 1);
    game.passCount = 0;

    if (!hand.length) {
      game.winner = socket.id;

      const player = room.players.find(
        item => item.id === socket.id
      );

      io.to(room.code).emit(
        'game:message',
        `${player?.name || 'Jogador'} venceu o dominó!`
      );
    } else {
      game.turnId = nextPlayer(room, socket.id);
    }

    sendRoom(room);
  });

  socket.on('domino:pass', () => {
    const room = getRoom(socket);

    if (!room) return;

    const game = room.domino;

    if (!game.started || game.winner || game.turnId !== socket.id) {
      return;
    }

    const hand = game.hands[socket.id] || [];

    const left = game.board[0]?.a;
    const right = game.board.at(-1)?.b;

    const canPlay = hand.some(piece =>
      !game.board.length ||
      piece.a === left ||
      piece.b === left ||
      piece.a === right ||
      piece.b === right
    );

    if (canPlay) {
      socket.emit(
        'game:message',
        'Você tem uma peça que pode jogar.'
      );
      return;
    }

    game.passCount++;
    game.turnId = nextPlayer(room, socket.id);

    if (game.passCount >= room.players.length) {
      game.winner = 'blocked';

      io.to(room.code).emit(
        'game:message',
        'Jogo bloqueado! Ninguém tem uma peça para jogar.'
      );
    }

    sendRoom(room);
  });

  socket.on('domino:restart', () => {
    const room = getRoom(socket);

    if (!room || room.players[0]?.id !== socket.id) {
      return;
    }

    room.domino = freshDomino(room.players);

    sendRoom(room);
  });

  socket.on('voice:signal', ({ to, data } = {}) => {
    const room = getRoom(socket);

    if (
      !room ||
      !to ||
      !data ||
      !room.players.some(player => player.id === to)
    ) {
      return;
    }

    io.to(to).emit('voice:signal', {
      from: socket.id,
      data
    });
  });

  socket.on('chat:send', ({ text } = {}) => {
    const room = getRoom(socket);

    if (!room) return;

    const player = room.players.find(
      item => item.id === socket.id
    );

    const message = String(text || '').trim().slice(0, 300);

    if (message) {
      io.to(room.code).emit('chat:message', {
        name: player?.name || 'Jogador',
        text: message
      });
    }
  });

  socket.on('disconnect', () => leave(socket));
});

function leave(socket) {
  const room = getRoom(socket);

  if (!room) return;

  room.players = room.players.filter(
    player => player.id !== socket.id
  );

  socket.leave(room.code);

  if (!room.players.length) {
    rooms.delete(room.code);
  } else {
    // Reinicia a distribuição para evitar turno preso.
    room.domino = freshDomino(room.players);
    sendRoom(room);
  }

  emitLobby();
}

server.listen(PORT, () => {
  console.log(`Arena Online rodando em http://localhost:${PORT}`);
});
