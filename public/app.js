
const socket = io();

let myName =
  localStorage.getItem('arenaName') ||
  prompt('Qual é seu nome de jogador?') ||
  'Jogador';

myName = myName.trim().slice(0, 20) || 'Jogador';
localStorage.setItem('arenaName', myName);

let currentCode = null;
let currentRoom = null;
let selectedTile = null;
let localStream = null;
let voiceOn = false;

const peers = new Map();
const pendingCandidates = new Map();
const $ = id => document.getElementById(id);

const rtcConfig = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' }
  ]
};

socket.on('connect', () => {
  $('connection').textContent = '● Conectado';
  $('connection').classList.add('online');
});

socket.on('disconnect', () => {
  $('connection').textContent = 'Desconectado';
  $('connection').classList.remove('online');
});

function esc(s) {
  return String(s).replace(/[&<>"']/g, c => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[c]));
}

socket.on('lobby:update', rooms => {
  $('rooms').innerHTML = rooms.length
    ? rooms.map(r => `
      <div class="roomcard">
        <b>🁫 Dominó • ${esc(r.code)}</b>
        <p>${r.players}/4 jogadores • anfitrião: ${esc(r.host)}</p>
        <button onclick="joinCode('${esc(r.code)}')">
          Entrar na sala
        </button>
      </div>
    `).join('')
    : '<p class="muted">Nenhuma sala pública aberta. Crie a primeira!</p>';
});

// SALAS

function createRoom(game, access) {
  socket.emit('room:create', {
    name: myName,
    game: 'domino',
    access
  }, res => {
    if (res?.error) return alert(res.error);
    openRoom(res.code);
  });
}

function joinRoom() {
  joinCode($('roomCode').value);
}

function joinCode(code) {
  socket.emit('room:join', {
    code,
    name: myName
  }, res => {
    if (res?.error) return alert(res.error);
    openRoom(res.code);
  });
}

function openRoom(code) {
  currentCode = code;
  $('lobby').classList.add('hidden');
  $('game').classList.remove('hidden');
  $('codeLabel').textContent = code;
}

socket.on('room:update', room => {
  if (room.code !== currentCode) return;

  currentRoom = room;

  $('gameTitle').textContent = '🁫 Dominó online';
  $('playerCount').textContent = `(${room.players.length}/4)`;

  $('players').innerHTML = room.players.map(p => `
    <div class="player">
      ${p.host ? '👑 ' : ''}
      ${esc(p.name)}
      ${p.id === socket.id ? '(você)' : ''}
      ${p.id === room.domino?.turnId ? ' <small>• sua vez</small>' : ''}
    </div>
  `).join('');

  renderDomino(room);

  syncVoicePeers(room.players);
});

function leaveRoom() {
  stopVoice();

  socket.emit('room:leave');

  currentCode = null;
  currentRoom = null;
  selectedTile = null;

  $('game').classList.add('hidden');
  $('lobby').classList.remove('hidden');
}

function copyInvite() {
  const url =
    location.origin + location.pathname + '?room=' + currentCode;

  const text =
    `Entre na minha sala da Arena Online: ${url} (código ${currentCode})`;

  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(text)
      .then(() => alert('Convite copiado!'))
      .catch(() => prompt('Copie o convite:', text));
  } else {
    prompt('Copie o convite:', text);
  }
}

// DOMINÓ

function tileHTML(t) {
  return `
    <span class="tile" aria-label="${t.a} e ${t.b}">
      <span class="half">${pipFace(t.a)}</span>
      <i class="divider"></i>
      <span class="half">${pipFace(t.b)}</span>
    </span>
  `;
}

function pipFace(n) {
  const positions = {
    1: [4],
    2: [0, 8],
    3: [0, 4, 8],
    4: [0, 2, 6, 8],
    5: [0, 2, 4, 6, 8],
    6: [0, 2, 3, 5, 6, 8],
    0: []
  };

  return `
    <span class="pips">
      ${Array.from({ length: 9 }, (_, i) => `
        <i class="pip ${positions[n].includes(i) ? 'show' : ''}"></i>
      `).join('')}
    </span>
  `;
}

function renderDomino(r) {
  const d = r.domino || {
    hands: {},
    board: [],
    turnId: null
  };

  const hand = d.hands?.[socket.id] || [];

  const board = (d.board || [])
    .map(t => tileHTML(t))
    .join('');

  const myTurn = d.turnId === socket.id;

  const turnName =
    r.players.find(p => p.id === d.turnId)?.name ||
    'aguardando jogador';

  $('playarea').innerHTML = `
    <div class="game-heading">
      <div>
        <span class="game-kicker">MESA CLÁSSICA</span>
        <h3>Dominó</h3>
      </div>

      <span class="game-chip">
        ${r.players.length} jogadores
      </span>
    </div>

    <div class="domino-table">
      <div class="domino-board">
        ${
          board ||
          '<span class="empty-board">Aguardando mais jogadores para começar...</span>'
        }
      </div>

      <div class="board-caption">
        <span>PEÇAS NA MESA: ${(d.board || []).length}</span>
        <span>${d.boneyard?.length || 0} no monte</span>
      </div>
    </div>

    <p class="turn ${myTurn ? 'your-turn' : ''}">
      ${
        d.winner
          ? (d.winner === 'blocked'
              ? 'Partida bloqueada'
              : 'Partida encerrada')
          : myTurn
            ? '✦ É sua vez de jogar!'
            : `Vez de ${esc(turnName)}`
      }
    </p>

    <div class="hand-title">
      <h3>Suas peças</h3>
      <span>${hand.length} peças</span>
    </div>

    <div class="hand">
      ${
        hand.map(t => `
          <button
            class="hand-piece ${selectedTile === t.id ? 'selected' : ''}"
            onclick="selectTile('${t.id}')"
          >
            ${tileHTML(t)}
          </button>
        `).join('') ||
        '<span class="muted">Sem peças na mão.</span>'
      }
    </div>

    <div class="controls">
      <button
        onclick="playTile('left')"
        ${!myTurn || !selectedTile || !!d.winner ? 'disabled' : ''}
      >
        ← Esquerda
      </button>

      <button
        onclick="playTile('right')"
        ${!myTurn || !selectedTile || !!d.winner ? 'disabled' : ''}
      >
        Direita →
      </button>

      <button
        class="secondary"
        onclick="passTurn()"
        ${!myTurn || !!d.winner ? 'disabled' : ''}
      >
        Passar
      </button>

      ${
        r.players[0]?.id === socket.id
          ? '<button class="secondary" onclick="restartDomino()">Nova partida</button>'
          : ''
      }
    </div>

    <p class="dominohint">
      Selecione uma peça e escolha em qual ponta deseja jogar.
      A partida começa quando houver pelo menos dois jogadores.
    </p>
  `;
}

function selectTile(id) {
  selectedTile = id;

  if (currentRoom) {
    renderDomino(currentRoom);
  }
}

function playTile(side) {
  if (!selectedTile) {
    return alert('Selecione uma peça primeiro.');
  }

  socket.emit('domino:play', {
    tile: selectedTile,
    side
  });

  selectedTile = null;
}

function passTurn() {
  socket.emit('domino:pass');
}

function restartDomino() {
  selectedTile = null;
  socket.emit('domino:restart');
}

socket.on('game:message', message => {
  alert(message);
});

// CHAT

function sendChat() {
  const text = $('chatText').value.trim();

  if (!text) return;

  socket.emit('chat:send', { text });

  $('chatText').value = '';
}

$('chatText').addEventListener('keydown', e => {
  if (e.key === 'Enter') sendChat();
});

socket.on('chat:message', m => {
  const div = document.createElement('div');

  div.className = 'chatline';
  div.innerHTML = `<b>${esc(m.name)}:</b> ${esc(m.text)}`;

  $('chat').append(div);
  $('chat').scrollTop = $('chat').scrollHeight;
});

// VOZ WEBRTC

function setVoiceUI(status, button) {
  $('voiceStatus').textContent = status;
  $('voiceBtn').textContent = button;
}

async function toggleVoice() {
  if (voiceOn) {
    stopVoice();
    return;
  }

  if (!navigator.mediaDevices?.getUserMedia) {
    setVoiceUI(
      'Seu navegador precisa de HTTPS ou localhost para liberar o microfone.',
      '🎙️ Ativar microfone'
    );

    return alert(
      'Para usar o microfone, abra a Arena em HTTPS ou localhost.'
    );
  }

  try {
    setVoiceUI(
      'Aguardando permissão do microfone...',
      '⏳ Aguardando...'
    );

    localStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true
      }
    });

    voiceOn = true;

    setVoiceUI(
      'Microfone ligado • você pode falar',
      '🔇 Desativar microfone'
    );

    if (currentRoom) {
      await syncVoicePeers(currentRoom.players);
    }
  } catch (err) {
    console.error(err);

    localStream = null;
    voiceOn = false;

    setVoiceUI(
      err.name === 'NotAllowedError'
        ? 'Permissão negada. Libere o microfone no navegador.'
        : 'Não foi possível acessar o microfone.',
      '🎙️ Ativar microfone'
    );

    alert(
      'Não foi possível acessar o microfone. Confira a permissão do navegador e use HTTPS ou localhost.'
    );
  }
}

function stopVoice() {
  voiceOn = false;

  if (localStream) {
    localStream.getTracks().forEach(t => t.stop());
  }

  localStream = null;

  for (const [id, pc] of peers) {
    pc.close();
    document.getElementById('audio-' + id)?.remove();
  }

  peers.clear();
  pendingCandidates.clear();

  setVoiceUI(
    'Microfone desligado',
    '🎙️ Ativar microfone'
  );
}

function createPeer(id) {
  const pc = new RTCPeerConnection(rtcConfig);

  peers.set(id, pc);

  localStream.getTracks().forEach(track => {
    pc.addTrack(track, localStream);
  });

  pc.onicecandidate = e => {
    if (e.candidate) {
      socket.emit('voice:signal', {
        to: id,
        data: { candidate: e.candidate }
      });
    }
  };

  pc.ontrack = e => {
    let audio = $('audio-' + id);

    if (!audio) {
      audio = document.createElement('audio');
      audio.id = 'audio-' + id;
      audio.autoplay = true;
      audio.playsInline = true;
      document.body.append(audio);
    }

    audio.srcObject = e.streams[0];
    audio.play?.().catch(() => {});
  };

  pc.onconnectionstatechange = () => {
    if (
      ['failed', 'closed'].includes(pc.connectionState)
    ) {
      pc.close();
      peers.delete(id);
    }
  };

  return pc;
}

async function syncVoicePeers(players) {
  if (!voiceOn || !localStream) return;

  for (const p of players) {
    if (p.id === socket.id || peers.has(p.id)) continue;

    // Apenas um lado inicia a oferta para evitar colisões.
    if (socket.id.localeCompare(p.id) > 0) continue;

    const pc = createPeer(p.id);

    try {
      const offer = await pc.createOffer();

      await pc.setLocalDescription(offer);

      socket.emit('voice:signal', {
        to: p.id,
        data: { description: pc.localDescription }
      });
    } catch (e) {
      console.error('Não foi possível iniciar voz', e);
    }
  }

  for (const [id, pc] of peers) {
    if (!players.some(p => p.id === id)) {
      pc.close();
      peers.delete(id);
      $('audio-' + id)?.remove();
    }
  }
}

socket.on('voice:signal', async ({ from, data }) => {
  if (
    !voiceOn ||
    !localStream ||
    !currentRoom?.players.some(p => p.id === from)
  ) return;

  let pc = peers.get(from);

  try {
    if (data.description) {
      if (!pc) {
        pc = createPeer(from);
      }

      await pc.setRemoteDescription(data.description);

      if (data.description.type === 'offer') {
        const answer = await pc.createAnswer();

        await pc.setLocalDescription(answer);

        socket.emit('voice:signal', {
          to: from,
          data: { description: pc.localDescription }
        });
      }

      const queued = pendingCandidates.get(from) || [];

      for (const candidate of queued) {
        await pc.addIceCandidate(candidate);
      }

      pendingCandidates.delete(from);
    }

    if (data.candidate) {
      if (!pc) {
        pc = createPeer(from);
      }

      if (pc.remoteDescription) {
        await pc.addIceCandidate(data.candidate);
      } else {
        const q = pendingCandidates.get(from) || [];

        q.push(data.candidate);
        pendingCandidates.set(from, q);
      }
    }
  } catch (e) {
    console.error('Falha na conexão de voz', e);
  }
});

// ENTRAR AUTOMATICAMENTE POR LINK

const params = new URLSearchParams(location.search);

if (params.get('room')) {
  $('roomCode').value = params.get('room');
}
