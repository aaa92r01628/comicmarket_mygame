// ====================================================================
// 1. 自作スプライト・BGM設定（同じフォルダに置くと自動で切り替わります）
// ====================================================================
const ASSETS_CONFIG = {
  wallSrc: "wall.png",     // 自作の壁スプライト
  floorSrc: "floor.png",   // 自作の床スプライト
  playerSrc: "player.png", // 自作のプレイヤースプライト
  bgmSrc: "bgm.mp3"        // 自作のBGM音声
};

// 200×200迷路と表示設定
const MAZE_WIDTH = 200;
const MAZE_HEIGHT = 200;
const TILE_SIZE = 32;      // 1マスのピクセルサイズ（14×32 = 448px）
const VIEW_TILES = 14;     // 画面内に映すマス数（参考画像と同じ14×14マス表示）

// ====================================================================
// 2. ゲームボーイ風 Web Audio API 効果音エンジン
// ====================================================================
class GBSoundEngine {
  constructor() {
    this.ctx = null;
  }

  init() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === "suspended") {
      this.ctx.resume();
    }
  }

  // 移動時のゲームボーイ風ステップ効果音（矩形波）
  playStep() {
    this.init();
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();

    osc.type = "square";
    osc.frequency.setValueAtTime(240, now);
    osc.frequency.setValueAtTime(360, now + 0.025);

    gain.gain.setValueAtTime(0.08, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.06);

    osc.connect(gain);
    gain.connect(this.ctx.destination);

    osc.start(now);
    osc.stop(now + 0.065);
  }

  // 壁衝突時の低い矩形波音
  playBump() {
    this.init();
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();

    osc.type = "square";
    osc.frequency.setValueAtTime(115, now);
    osc.frequency.setValueAtTime(85, now + 0.04);

    gain.gain.setValueAtTime(0.07, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);

    osc.connect(gain);
    gain.connect(this.ctx.destination);

    osc.start(now);
    osc.stop(now + 0.085);
  }

  // 答え合わせ切り替え時のピロリン音
  playHint() {
    this.init();
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();

    osc.type = "square";
    osc.frequency.setValueAtTime(587.33, now);       // D5
    osc.frequency.setValueAtTime(880.00, now + 0.05); // A5

    gain.gain.setValueAtTime(0.08, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);

    osc.connect(gain);
    gain.connect(this.ctx.destination);

    osc.start(now);
    osc.stop(now + 0.15);
  }

  // ゴール達成時のゲームボーイ風ファンファーレ
  playGoal() {
    this.init();
    const now = this.ctx.currentTime;
    const notes = [
      { freq: 523.25, time: 0.00, dur: 0.10 }, // ド
      { freq: 659.25, time: 0.11, dur: 0.10 }, // ミ
      { freq: 783.99, time: 0.22, dur: 0.10 }, // ソ
      { freq: 1046.50, time: 0.33, dur: 0.22 }, // 高いド
      { freq: 783.99, time: 0.58, dur: 0.12 }, // ソ
      { freq: 1046.50, time: 0.72, dur: 0.45 }  // 高いド
    ];

    notes.forEach(n => {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();

      osc.type = "square";
      osc.frequency.setValueAtTime(n.freq, now + n.time);

      gain.gain.setValueAtTime(0.11, now + n.time);
      gain.gain.exponentialRampToValueAtTime(0.001, now + n.time + n.dur);

      osc.connect(gain);
      gain.connect(this.ctx.destination);

      osc.start(now + n.time);
      osc.stop(now + n.time + n.dur + 0.02);
    });
  }
}

const sfx = new GBSoundEngine();

// ====================================================================
// 3. スプライト画像読み込み（画像未配置時はサンプル画面の見た目で自動描画）
// ====================================================================
const sprites = {
  wall: { img: new Image(), loaded: false },
  floor: { img: new Image(), loaded: false },
  player: { img: new Image(), loaded: false }
};

function loadSprites() {
  sprites.wall.img.onload = () => { sprites.wall.loaded = true; };
  sprites.wall.img.src = ASSETS_CONFIG.wallSrc;

  sprites.floor.img.onload = () => { sprites.floor.loaded = true; };
  sprites.floor.img.src = ASSETS_CONFIG.floorSrc;

  sprites.player.img.onload = () => { sprites.player.loaded = true; };
  sprites.player.img.src = ASSETS_CONFIG.playerSrc;
}

// ====================================================================
// 4. 200×200 迷路生成 & 最短ルート探索（BFS）
// ====================================================================
let maze = [];
let player = { x: 1, y: 1 };
const goal = { x: 197, y: 197 };
let isCleared = false;

// 答え合わせモード用状態
let showAnswerRoute = false;
let solutionPath = []; // [{x, y}, ...] 現在地からゴールまでの最短経路

function generateMaze(w, h) {
  // 0 = 床（黄緑の通路）, 1 = 壁（濃緑の壁）
  const grid = Array.from({ length: h }, () => new Uint8Array(w).fill(1));

  const startX = 1;
  const startY = 1;
  grid[startY][startX] = 0;

  const stack = [[startX, startY]];
  const dirs = [
    [0, -2],
    [2, 0],
    [0, 2],
    [-2, 0]
  ];

  while (stack.length > 0) {
    const [cx, cy] = stack[stack.length - 1];
    const neighbors = [];

    for (const [dx, dy] of dirs) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (nx > 0 && nx < w - 1 && ny > 0 && ny < h - 1 && grid[ny][nx] === 1) {
        neighbors.push([nx, ny, dx / 2, dy / 2]);
      }
    }

    if (neighbors.length > 0) {
      const [nx, ny, mx, my] = neighbors[Math.floor(Math.random() * neighbors.length)];
      grid[cy + my][cx + mx] = 0;
      grid[ny][nx] = 0;
      stack.push([nx, ny]);
    } else {
      stack.pop();
    }
  }

  grid[goal.y][goal.x] = 0;
  return grid;
}

// 現在地からゴールまでの最短推奨ルートを幅優先探索(BFS)で算出
function computeSolutionPath(startX, startY, endX, endY) {
  const total = MAZE_WIDTH * MAZE_HEIGHT;
  const visited = new Uint8Array(total);
  const parent = new Int32Array(total).fill(-1);
  const queue = new Int32Array(total);

  let head = 0;
  let tail = 0;

  const startIdx = startY * MAZE_WIDTH + startX;
  const endIdx = endY * MAZE_WIDTH + endX;

  visited[startIdx] = 1;
  queue[tail++] = startIdx;

  const dirs = [
    [0, -1],
    [1, 0],
    [0, 1],
    [-1, 0]
  ];

  while (head < tail) {
    const currIdx = queue[head++];
    if (currIdx === endIdx) break;

    const cx = currIdx % MAZE_WIDTH;
    const cy = (currIdx - cx) / MAZE_WIDTH;

    for (const [dx, dy] of dirs) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (nx >= 0 && nx < MAZE_WIDTH && ny >= 0 && ny < MAZE_HEIGHT && maze[ny][nx] === 0) {
        const nIdx = ny * MAZE_WIDTH + nx;
        if (!visited[nIdx]) {
          visited[nIdx] = 1;
          parent[nIdx] = currIdx;
          queue[tail++] = nIdx;
        }
      }
    }
  }

  const path = [];
  let trace = endIdx;
  if (visited[endIdx]) {
    while (trace !== -1) {
      const tx = trace % MAZE_WIDTH;
      const ty = (trace - tx) / MAZE_WIDTH;
      path.push({ x: tx, y: ty });
      trace = parent[trace];
    }
    path.reverse();
  }
  return path;
}

function updateSolutionIfActive() {
  if (showAnswerRoute) {
    solutionPath = computeSolutionPath(player.x, player.y, goal.x, goal.y);
  }
}

// ====================================================================
// 5. プレイヤー移動・停止時の方向矢印ロジック
// ====================================================================
let isStopped = true;
let stopTimer = null;
let arrowAnimPhase = 0;

const canvas = document.getElementById("mazeCanvas");
const ctx = canvas.getContext("2d");
const coordDisplay = document.getElementById("coordDisplay");
const clearOverlay = document.getElementById("clearOverlay");
const mapOverlay = document.getElementById("mapOverlay");

function canMoveTo(x, y) {
  if (x < 0 || x >= MAZE_WIDTH || y < 0 || y >= MAZE_HEIGHT) return false;
  return maze[y][x] === 0;
}

// 停止中に進める方向のリストを取得
function getAvailableDirections() {
  const list = [];
  if (canMoveTo(player.x, player.y - 1)) list.push({ dir: "up", dx: 0, dy: -1 });
  if (canMoveTo(player.x + 1, player.y)) list.push({ dir: "right", dx: 1, dy: 0 });
  if (canMoveTo(player.x, player.y + 1)) list.push({ dir: "down", dx: 0, dy: 1 });
  if (canMoveTo(player.x - 1, player.y)) list.push({ dir: "left", dx: -1, dy: 0 });
  return list;
}

function movePlayer(dx, dy) {
  if (isCleared || !mapOverlay.classList.contains("hidden")) return;

  startBgmOnFirstAction();

  const nx = player.x + dx;
  const ny = player.y + dy;

  if (canMoveTo(nx, ny)) {
    player.x = nx;
    player.y = ny;
    isStopped = false;
    sfx.playStep();

    // 答え合わせモードONなら現在地からの推奨ルートを再計算
    updateSolutionIfActive();

    // 移動入力が止まるとすぐ「停止状態」になり進行可能方向に矢印を表示
    clearTimeout(stopTimer);
    stopTimer = setTimeout(() => {
      isStopped = true;
    }, 120);

    updateHeaderText();

    // ゴール到達チェック
    if (player.x === goal.x && player.y === goal.y) {
      isCleared = true;
      sfx.playGoal();
      clearOverlay.classList.remove("hidden");
    }
  } else {
    isStopped = true;
    sfx.playBump();
  }
}

function updateHeaderText() {
  coordDisplay.textContent = `POS: (${player.x}, ${player.y}) / GOAL: (${goal.x}, ${goal.y})`;
}

// ====================================================================
// 6. 描画処理（カメラ追従・スプライト・推奨ルート線・停止時矢印・全体マップ）
// ====================================================================
function drawFallbackTile(type, sx, sy) {
  if (type === "wall") {
    ctx.fillStyle = "#133b11";
    ctx.fillRect(sx, sy, TILE_SIZE, TILE_SIZE);
  } else if (type === "floor") {
    ctx.fillStyle = "#96bd15";
    ctx.fillRect(sx, sy, TILE_SIZE, TILE_SIZE);
  } else if (type === "player") {
    ctx.fillStyle = "#1e88e5";
    ctx.beginPath();
    ctx.arc(sx + TILE_SIZE / 2, sy + TILE_SIZE / 2, TILE_SIZE * 0.34, 0, Math.PI * 2);
    ctx.fill();
  }
}

// 答え合わせモード：推奨ルートを赤い線で描画
function drawSolutionLine(camX, camY) {
  if (!showAnswerRoute || solutionPath.length < 2) return;

  ctx.save();
  ctx.strokeStyle = "#ff2e2e";
  ctx.lineWidth = 5;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.setLineDash([8, 6]); // 見やすい破線スタイル

  ctx.beginPath();
  let started = false;

  for (let i = 0; i < solutionPath.length; i++) {
    const pt = solutionPath[i];
    const sx = (pt.x - camX) * TILE_SIZE + TILE_SIZE / 2;
    const sy = (pt.y - camY) * TILE_SIZE + TILE_SIZE / 2;

    if (!started) {
      ctx.moveTo(sx, sy);
      started = true;
    } else {
      ctx.lineTo(sx, sy);
    }
  }

  ctx.stroke();
  ctx.restore();
}

function drawDirectionArrow(sx, sy, dir) {
  const pulse = Math.sin(arrowAnimPhase) * 2.5;
  const cx = sx + TILE_SIZE / 2;
  const cy = sy + TILE_SIZE / 2;

  ctx.save();
  ctx.translate(cx, cy);

  if (dir === "up") {
    ctx.translate(0, -pulse);
  } else if (dir === "down") {
    ctx.translate(0, pulse);
    ctx.rotate(Math.PI);
  } else if (dir === "right") {
    ctx.translate(pulse, 0);
    ctx.rotate(Math.PI / 2);
  } else if (dir === "left") {
    ctx.translate(-pulse, 0);
    ctx.rotate(-Math.PI / 2);
  }

  ctx.fillStyle = "#133b11";
  ctx.beginPath();
  ctx.moveTo(0, -9);
  ctx.lineTo(8, 2);
  ctx.lineTo(3, 2);
  ctx.lineTo(3, 9);
  ctx.lineTo(-3, 9);
  ctx.lineTo(-3, 2);
  ctx.lineTo(-8, 2);
  ctx.closePath();
  ctx.fill();

  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.restore();
}

function draw() {
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  // プレイヤー中心のカメラ位置計算
  const halfView = Math.floor(VIEW_TILES / 2);
  let camX = player.x - halfView;
  let camY = player.y - halfView;

  camX = Math.max(0, Math.min(MAZE_WIDTH - VIEW_TILES, camX));
  camY = Math.max(0, Math.min(MAZE_HEIGHT - VIEW_TILES, camY));

  // 1. 壁と床の描画
  for (let vy = 0; vy < VIEW_TILES; vy++) {
    for (let vx = 0; vx < VIEW_TILES; vx++) {
      const mx = camX + vx;
      const my = camY + vy;
      const sx = vx * TILE_SIZE;
      const sy = vy * TILE_SIZE;

      if (maze[my][mx] === 1) {
        if (sprites.wall.loaded) {
          ctx.drawImage(sprites.wall.img, sx, sy, TILE_SIZE, TILE_SIZE);
        } else {
          drawFallbackTile("wall", sx, sy);
        }
      } else {
        if (sprites.floor.loaded) {
          ctx.drawImage(sprites.floor.img, sx, sy, TILE_SIZE, TILE_SIZE);
        } else {
          drawFallbackTile("floor", sx, sy);
        }
      }

      // ゴール地点のマーカー
      if (mx === goal.x && my === goal.y) {
        ctx.fillStyle = "#ff3b30";
        ctx.fillRect(sx + 6, sy + 6, TILE_SIZE - 12, TILE_SIZE - 12);
      }
    }
  }

  // 2. 答え合わせモードON時：推奨ルート線を床の上に描画
  if (showAnswerRoute) {
    drawSolutionLine(camX, camY);
  }

  // 3. 停止時：進める方向の隣接マスに矢印を表示
  if (isStopped && !isCleared) {
    const available = getAvailableDirections();
    for (const item of available) {
      const targetX = (player.x + item.dx - camX) * TILE_SIZE;
      const targetY = (player.y + item.dy - camY) * TILE_SIZE;
      drawDirectionArrow(targetX, targetY, item.dir);
    }
  }

  // 4. プレイヤーの描画
  const px = (player.x - camX) * TILE_SIZE;
  const py = (player.y - camY) * TILE_SIZE;
  if (sprites.player.loaded) {
    ctx.drawImage(sprites.player.img, px, py, TILE_SIZE, TILE_SIZE);
  } else {
    drawFallbackTile("player", px, py);
  }
}

function gameLoop() {
  arrowAnimPhase += 0.12;
  draw();
  requestAnimationFrame(gameLoop);
}

// 全体マップ描画（答え合わせモードONなら全体マップ上にも赤い推奨ルートを表示）
function renderFullMap() {
  const miniCanvas = document.getElementById("minimapCanvas");
  const mctx = miniCanvas.getContext("2d");
  const routeLegend = document.getElementById("routeLegend");

  for (let y = 0; y < MAZE_HEIGHT; y++) {
    for (let x = 0; x < MAZE_WIDTH; x++) {
      mctx.fillStyle = maze[y][x] === 1 ? "#133b11" : "#96bd15";
      mctx.fillRect(x, y, 1, 1);
    }
  }

  // 答え合わせモードONなら全体マップにもルート線を描画
  if (showAnswerRoute && solutionPath.length > 0) {
    routeLegend.classList.remove("hidden");
    mctx.fillStyle = "#ff2e2e";
    for (const pt of solutionPath) {
      mctx.fillRect(pt.x, pt.y, 1, 1);
    }
  } else {
    routeLegend.classList.add("hidden");
  }

  // ゴール位置（赤）
  mctx.fillStyle = "#ff3b30";
  mctx.fillRect(goal.x - 2, goal.y - 2, 5, 5);

  // プレイヤー位置（青）
  mctx.fillStyle = "#1e88e5";
  mctx.beginPath();
  mctx.arc(player.x, player.y, 3.5, 0, Math.PI * 2);
  mctx.fill();
}

function toggleMapOverlay() {
  sfx.playStep();
  if (mapOverlay.classList.contains("hidden")) {
    updateSolutionIfActive();
    renderFullMap();
    mapOverlay.classList.remove("hidden");
  } else {
    mapOverlay.classList.add("hidden");
  }
}

// ====================================================================
// 7. 十字キーUI ＆ PCキーボード連動処理
// ====================================================================
const dpadButtons = {
  up: document.getElementById("btn-up"),
  down: document.getElementById("btn-down"),
  left: document.getElementById("btn-left"),
  right: document.getElementById("btn-right")
};

let holdInterval = null;
let holdTimeout = null;

function startDirectionInput(dir) {
  stopDirectionInput();

  if (dpadButtons[dir]) {
    dpadButtons[dir].classList.add("active");
  }

  const moveMap = {
    up: [0, -1],
    down: [0, 1],
    left: [-1, 0],
    right: [1, 0]
  };

  const [dx, dy] = moveMap[dir];
  movePlayer(dx, dy);

  // 長押し時の連続移動
  holdTimeout = setTimeout(() => {
    holdInterval = setInterval(() => {
      movePlayer(dx, dy);
    }, 80);
  }, 190);
}

function stopDirectionInput(dir = null) {
  clearTimeout(holdTimeout);
  clearInterval(holdInterval);
  holdTimeout = null;
  holdInterval = null;

  if (dir && dpadButtons[dir]) {
    dpadButtons[dir].classList.remove("active");
  } else {
    Object.values(dpadButtons).forEach(btn => btn.classList.remove("active"));
  }
}

// 画面上の十字キーUI操作
Object.entries(dpadButtons).forEach(([dir, btn]) => {
  btn.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    startDirectionInput(dir);
  });
  btn.addEventListener("pointerup", () => stopDirectionInput(dir));
  btn.addEventListener("pointerleave", () => stopDirectionInput(dir));
  btn.addEventListener("pointercancel", () => stopDirectionInput(dir));
});

// PCキーボード操作とUI連動
const keyToDir = {
  ArrowUp: "up",
  KeyW: "up",
  ArrowDown: "down",
  KeyS: "down",
  ArrowLeft: "left",
  KeyA: "left",
  ArrowRight: "right",
  KeyD: "right"
};

let currentPressedKey = null;

window.addEventListener("keydown", (e) => {
  // MキーでMAPボタンと連動
  if (e.code === "KeyM") {
    e.preventDefault();
    const mapBtn = document.getElementById("btn-map");
    mapBtn.classList.add("active");
    setTimeout(() => mapBtn.classList.remove("active"), 120);
    toggleMapOverlay();
    return;
  }

  const dir = keyToDir[e.code];
  if (!dir) return;
  e.preventDefault();

  if (currentPressedKey === e.code) return;
  currentPressedKey = e.code;
  startDirectionInput(dir);
});

window.addEventListener("keyup", (e) => {
  const dir = keyToDir[e.code];
  if (!dir) return;
  if (currentPressedKey === e.code) {
    currentPressedKey = null;
  }
  stopDirectionInput(dir);
});

// ====================================================================
// 8. ボタンイベント & 答え合わせ切替 & BGM制御 & 初期化
// ====================================================================
const bgmAudio = document.getElementById("bgmAudio");
const btnBgm = document.getElementById("btn-bgm");
const btnMap = document.getElementById("btn-map");
const closeMapBtn = document.getElementById("closeMapBtn");
const btnReset = document.getElementById("btn-reset");
const btnAnswer = document.getElementById("btn-answer");
const clearRestartBtn = document.getElementById("clearRestartBtn");

bgmAudio.src = ASSETS_CONFIG.bgmSrc;
let bgmEnabled = true;
let bgmStarted = false;

function startBgmOnFirstAction() {
  if (bgmEnabled && !bgmStarted) {
    bgmAudio.play().then(() => {
      bgmStarted = true;
    }).catch(() => {});
  }
}

// 答え合わせモード切り替え
btnAnswer.addEventListener("click", () => {
  sfx.playHint();
  showAnswerRoute = !showAnswerRoute;

  if (showAnswerRoute) {
    btnAnswer.textContent = "答え合わせ: ON";
    btnAnswer.classList.add("on");
    updateSolutionIfActive();
  } else {
    btnAnswer.textContent = "答え合わせ: OFF";
    btnAnswer.classList.remove("on");
    solutionPath = [];
  }

  // MAP画面を開いている最中なら即座に全体マップも更新
  if (!mapOverlay.classList.contains("hidden")) {
    renderFullMap();
  }
});

btnBgm.addEventListener("click", () => {
  sfx.init();
  if (bgmAudio.paused) {
    bgmEnabled = true;
    btnBgm.textContent = "BGM: ON";
    bgmAudio.play().then(() => {
      bgmStarted = true;
    }).catch(() => {});
  } else {
    bgmEnabled = false;
    btnBgm.textContent = "BGM: OFF";
    bgmAudio.pause();
  }
});

btnMap.addEventListener("click", toggleMapOverlay);
closeMapBtn.addEventListener("click", toggleMapOverlay);

function resetGame() {
  maze = generateMaze(MAZE_WIDTH, MAZE_HEIGHT);
  player = { x: 1, y: 1 };
  isCleared = false;
  isStopped = true;
  clearOverlay.classList.add("hidden");
  mapOverlay.classList.add("hidden");
  updateHeaderText();
  updateSolutionIfActive();
}

btnReset.addEventListener("click", () => {
  sfx.playStep();
  resetGame();
});

clearRestartBtn.addEventListener("click", () => {
  sfx.playStep();
  resetGame();
});

// 起動処理
loadSprites();
resetGame();
gameLoop();