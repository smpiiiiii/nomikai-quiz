// 飲み会クイズバトル サーバー
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3000;

// ===== ルーム管理 =====
const rooms = {};

// ルームID生成（4桁の数字）
function genRoomId() {
    let id;
    do { id = String(Math.floor(1000 + Math.random() * 9000)); } while (rooms[id]);
    return id;
}

// ===== 投票クイズの質問リスト =====
const voteQuestions = [
    'この中で一番モテそうな人は？ 💕',
    'この中で一番お酒が強い人は？ 🍺',
    'この中で一番優しい人は？ 😊',
    'この中で一番面白い人は？ 😂',
    'この中で一番ドSな人は？ 😈',
    'この中で一番天然な人は？ 🌸',
    'この中で一番ギャップがある人は？ 🎭',
    'この中で一番恋愛体質な人は？ 💘',
    'この中で一番頼れる人は？ 💪',
    'この中で一番秘密が多そうな人は？ 🤫',
    'この中で一番将来出世しそうな人は？ 👔',
    'この中で一番浮気しそうな人は？ 🙈',
    'この中で一番泣き上戸な人は？ 😢',
    'この中で一番朝に弱い人は？ 😴',
    'この中で一番ケチな人は？ 💰',
    'この中で一番料理上手な人は？ 🍳',
    'この中で一番カラオケがうまい人は？ 🎤',
    'この中で一番ツッコミが上手い人は？ 🤣',
    'この中で一番ノリがいい人は？ 🎉',
    'この中で一番ギャンブル好きそうな人は？ 🎰',
    'もし無人島に行くなら連れて行きたい人は？ 🏝️',
    'この中で一番ファッションセンスがいい人は？ 👗',
    'この中で一番いい匂いがしそうな人は？ 🌹',
    'この中で一番ドラマの主人公っぽい人は？ 📺',
    'この中で一番いいパパ・ママになりそうな人は？ 👶',
];

// ===== 罰ゲームリスト =====
const punishments = [
    '一気飲み！🍺',
    'モノマネ披露！🎭',
    '隣の人に告白風セリフ！💕',
    '恥ずかしい体験を暴露！😱',
    '30秒間変顔！🤪',
    '好きなタイプを詳しく発表！💘',
    'SNSに変な投稿（後で消してOK）📱',
    '全員にお酌して回る！🍶',
    '今の気持ちをラップで表現！🎤',
    '利き酒チャレンジ！🍷',
    '隣の人の良いところ3つ言う！😊',
    '鼻からうどんを食べるマネ！🍜',
    '早口言葉3回！👅',
    '幹事の真似を30秒！🪞',
    'エアギターで1曲！🎸',
];

// ===== WebSocket処理 =====
function handleConnection(ws) {
    ws.playerId = crypto.randomBytes(4).toString('hex');
    ws.roomId = null;
    ws.playerName = null;

    ws.on('message', (raw) => {
        let msg;
        try { msg = JSON.parse(raw); } catch(e) { return; }
        switch (msg.type) {
            case 'create': handleCreate(ws, msg); break;
            case 'join': handleJoin(ws, msg); break;
            case 'start': handleStart(ws, msg); break;
            case 'vote': handleVote(ws, msg); break;
            case 'next': handleNext(ws, msg); break;
            case 'roulette': handleRoulette(ws, msg); break;
            case 'back_to_lobby': handleBackToLobby(ws, msg); break;
        }
    });

    ws.on('close', () => {
        if (ws.roomId && rooms[ws.roomId]) {
            const room = rooms[ws.roomId];
            room.players = room.players.filter(p => p.id !== ws.playerId);
            if (room.players.length === 0) {
                delete rooms[ws.roomId];
            } else {
                // ホストが抜けたら次の人をホストに
                if (room.host === ws.playerId) {
                    room.host = room.players[0].id;
                    room.players[0].isHost = true;
                }
                broadcastRoom(ws.roomId);
            }
        }
    });
}

// ルーム作成
function handleCreate(ws, msg) {
    const name = (msg.name || '').trim();
    if (!name) return send(ws, { type: 'error', message: '名前を入力してください' });
    const roomId = genRoomId();
    rooms[roomId] = {
        id: roomId, host: ws.playerId, state: 'lobby',
        players: [{ id: ws.playerId, name, score: 0, isHost: true }],
        questionIndex: -1, usedQuestions: [], votes: {}, currentQuestion: null, mode: null
    };
    ws.roomId = roomId;
    ws.playerName = name;
    send(ws, { type: 'created', roomId });
    broadcastRoom(roomId);
}

// ルーム参加
function handleJoin(ws, msg) {
    const name = (msg.name || '').trim();
    const roomId = (msg.roomId || '').trim();
    if (!name) return send(ws, { type: 'error', message: '名前を入力してください' });
    if (!rooms[roomId]) return send(ws, { type: 'error', message: 'ルームが見つかりません' });
    const room = rooms[roomId];
    if (room.players.find(p => p.name === name)) return send(ws, { type: 'error', message: 'この名前は既に使われています' });
    room.players.push({ id: ws.playerId, name, score: 0, isHost: false });
    ws.roomId = roomId;
    ws.playerName = name;
    send(ws, { type: 'joined', roomId });
    broadcastRoom(roomId);
}

// ゲーム開始
function handleStart(ws, msg) {
    const room = rooms[ws.roomId];
    if (!room || room.host !== ws.playerId) return;
    if (room.players.length < 2) return send(ws, { type: 'error', message: '2人以上必要です' });
    room.mode = msg.mode || 'vote';
    room.state = 'playing';
    room.questionIndex = -1;
    room.usedQuestions = [];
    if (room.mode === 'vote') {
        nextVoteQuestion(ws.roomId);
    }
    broadcastRoom(ws.roomId);
}

// 次の投票質問
function nextVoteQuestion(roomId) {
    const room = rooms[roomId];
    if (!room) return;
    // 未使用の質問を取得
    const available = voteQuestions.filter((_, i) => !room.usedQuestions.includes(i));
    if (available.length === 0) {
        room.usedQuestions = [];
        return nextVoteQuestion(roomId); // リセットして再開
    }
    const idx = voteQuestions.indexOf(available[Math.floor(Math.random() * available.length)]);
    room.usedQuestions.push(idx);
    room.currentQuestion = voteQuestions[idx];
    room.questionIndex++;
    room.votes = {};
    room.state = 'voting';
    broadcastRoom(roomId);
}

// 投票
function handleVote(ws, msg) {
    const room = rooms[ws.roomId];
    if (!room || room.state !== 'voting') return;
    const target = msg.target;
    if (!room.players.find(p => p.name === target)) return;
    room.votes[ws.playerId] = target;
    // 全員投票したか確認
    if (Object.keys(room.votes).length >= room.players.length) {
        showVoteResults(ws.roomId);
    } else {
        broadcastRoom(ws.roomId);
    }
}

// 投票結果表示
function showVoteResults(roomId) {
    const room = rooms[roomId];
    if (!room) return;
    // 集計
    const counts = {};
    room.players.forEach(p => { counts[p.name] = 0; });
    Object.values(room.votes).forEach(name => { counts[name] = (counts[name] || 0) + 1; });
    // 最多得票者にスコア加算
    const maxVotes = Math.max(...Object.values(counts));
    const winners = Object.keys(counts).filter(n => counts[n] === maxVotes);
    winners.forEach(name => {
        const player = room.players.find(p => p.name === name);
        if (player) player.score += maxVotes;
    });
    room.state = 'vote_results';
    room.voteResults = { counts, winners, maxVotes };
    broadcastRoom(roomId);
}

// 次へ（ホストのみ）
function handleNext(ws, msg) {
    const room = rooms[ws.roomId];
    if (!room || room.host !== ws.playerId) return;
    if (room.mode === 'vote') {
        nextVoteQuestion(ws.roomId);
    }
}

// 罰ゲームルーレット
function handleRoulette(ws, msg) {
    const room = rooms[ws.roomId];
    if (!room) return;
    const randomPlayer = room.players[Math.floor(Math.random() * room.players.length)];
    const randomPunishment = punishments[Math.floor(Math.random() * punishments.length)];
    room.state = 'roulette_result';
    room.rouletteResult = { player: randomPlayer.name, punishment: randomPunishment };
    broadcastRoom(ws.roomId);
}

// ロビーに戻る
function handleBackToLobby(ws, msg) {
    const room = rooms[ws.roomId];
    if (!room || room.host !== ws.playerId) return;
    room.state = 'lobby';
    room.currentQuestion = null;
    room.votes = {};
    room.voteResults = null;
    room.rouletteResult = null;
    broadcastRoom(ws.roomId);
}

// ===== ヘルパー =====
function send(ws, data) {
    if (ws.readyState === 1) ws.send(JSON.stringify(data));
}

function broadcastRoom(roomId) {
    const room = rooms[roomId];
    if (!room) return;
    wss.clients.forEach(client => {
        if (client.roomId === roomId && client.readyState === 1) {
            // 各プレイヤーに自分のIDを含めて送信
            send(client, {
                type: 'room_update',
                room: {
                    ...room,
                    myId: client.playerId,
                    myVoted: !!room.votes[client.playerId],
                    voteCount: Object.keys(room.votes).length,
                    totalPlayers: room.players.length
                }
            });
        }
    });
}

// ===== HTTPサーバー =====
const server = http.createServer((req, res) => {
    let filePath = path.join(__dirname, 'public', req.url === '/' ? 'index.html' : req.url);
    const ext = path.extname(filePath);
    const mimeTypes = { '.html': 'text/html', '.css': 'text/css', '.js': 'application/javascript', '.png': 'image/png' };
    fs.readFile(filePath, (err, data) => {
        if (err) { res.writeHead(404); res.end('Not found'); return; }
        res.writeHead(200, { 'Content-Type': (mimeTypes[ext] || 'text/plain') + ';charset=utf-8' });
        res.end(data);
    });
});

// ===== WebSocketサーバー =====
const wss = new WebSocketServer({ server });
wss.on('connection', handleConnection);

server.listen(PORT, '0.0.0.0', () => console.log(`🍺 飲み会クイズバトル起動: ポート ${PORT}`));
