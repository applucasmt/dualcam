// ============================================================
// DualCam PWA - Gravação simultânea vertical + horizontal
// ============================================================

const $ = (id) => document.getElementById(id);

const state = {
  streams: { portrait: null, landscape: null },
  recorders: { portrait: null, landscape: null },
  chunks: { portrait: [], landscape: [] },
  recording: false,
  startTime: 0,
  timerInterval: null,
  currentFacing: 'environment',
  cameraList: [],
};

// ---------- UI helpers ----------
function toast(msg, ms = 2000) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast._to);
  toast._to = setTimeout(() => t.classList.remove('show'), ms);
}

function setStatus(msg) { $('status').textContent = msg; }

function formatTime(ms) {
  const s = Math.floor(ms / 1000);
  const m = Math.floor(s / 60);
  const ss = String(s % 60).padStart(2, '0');
  const mm = String(m).padStart(2, '0');
  return `${mm}:${ss}`;
}

// ---------- Detecção de câmeras ----------
async function loadCameras() {
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    state.cameraList = devices.filter(d => d.kind === 'videoinput');
    return state.cameraList;
  } catch (e) {
    console.error('enumerateDevices falhou:', e);
    return [];
  }
}

// ---------- Escolha inteligente de câmeras ----------
function pickCameras(list, facing) {
  // Cameras traseiras geralmente contêm "back" / "environment" / "rear"
  // Frontais: "front" / "user" / "face"
  const rear = list.filter(c =>
    /back|rear|environment/i.test(c.label || '') ||
    (c.label === '' && c.deviceId === 'default')
  );
  const front = list.filter(c => /front|user|face/i.test(c.label || ''));

  if (facing === 'environment') {
    if (rear.length >= 2) {
      // Pega duas traseiras distintas (ex.: principal + ultrawide)
      return { portrait: rear[0].deviceId, landscape: rear[1].deviceId };
    }
    if (rear.length === 1 && front.length >= 1) {
      return { portrait: rear[0].deviceId, landscape: front[0].deviceId };
    }
  } else {
    if (front.length >= 2) {
      return { portrait: front[0].deviceId, landscape: front[1].deviceId };
    }
    if (front.length === 1 && rear.length >= 1) {
      return { portrait: front[0].deviceId, landscape: rear[0].deviceId };
    }
  }

  // Fallback: usa o que existir
  if (list.length >= 2) return { portrait: list[0].deviceId, landscape: list[1].deviceId };
  if (list.length === 1) return { portrait: list[0].deviceId, landscape: list[0].deviceId };
  return { portrait: null, landscape: null };
}

// ---------- Constraints por orientação ----------
function buildConstraints(deviceId, orientation, facing) {
  const base = {
    audio: true,
    video: {
      deviceId: deviceId ? { exact: deviceId } : undefined,
      facingMode: deviceId ? undefined : { ideal: facing },
      width:  { ideal: orientation === 'landscape' ? 1920 : 1080 },
      height: { ideal: orientation === 'landscape' ? 1080 : 1920 },
      frameRate: { ideal: 30, max: 60 },
    }
  };
  return base;
}

// ---------- Inicializar câmeras ----------
async function startCameras() {
  if (!navigator.mediaDevices?.getUserMedia) {
    toast('getUserMedia não suportado neste navegador');
    return;
  }

  setStatus('Solicitando permissão...');

  // Solicita permissão primeiro (obrigatório para enumerateDevices ter labels)
  try {
    const temp = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
    temp.getTracks().forEach(t => t.stop());
  } catch (e) {
    toast('Permissão negada: ' + e.message, 3000);
    setStatus('Erro');
    return;
  }

  const list = await loadCameras();
  console.log('Câmeras detectadas:', list.map(c => ({ id: c.deviceId.slice(0,8), label: c.label })));

  if (list.length === 0) {
    toast('Nenhuma câmera encontrada');
    return;
  }

  const picked = pickCameras(list, state.currentFacing);

  // Se só há 1 câmera, avisa mas prossegue (mesma câmera nos 2 previews)
  if (picked.portrait === picked.landscape) {
    toast('Apenas 1 câmera disponível — mesma fonte nos 2 previews', 3000);
  }

  setStatus('Abrindo câmeras...');

  try {
    // Abre as duas em paralelo
    const [streamP, streamL] = await Promise.all([
      navigator.mediaDevices.getUserMedia(
        buildConstraints(picked.portrait, 'portrait', state.currentFacing)
      ),
      navigator.mediaDevices.getUserMedia(
        buildConstraints(picked.landscape, 'landscape', state.currentFacing)
      ),
    ]);

    state.streams.portrait = streamP;
    state.streams.landscape = streamL;

    $('videoPortrait').srcObject = streamP;
    $('videoLandscape').srcObject = streamL;

    await Promise.all([
      $('videoPortrait').play().catch(()=>{}),
      $('videoLandscape').play().catch(()=>{}),
    ]);

    $('btnRecord').disabled = false;
    $('btnSwitch').disabled = false;
    $('btnStart').disabled = true;
    setStatus('Câmeras ativas');
    toast('✅ Câmeras prontas');
  } catch (e) {
    console.error('Falha ao abrir câmeras:', e);
    setStatus('Erro');
    toast('Erro: ' + e.message, 4000);
  }
}

// ---------- Trocar câmera ----------
async function switchCamera() {
  if (state.recording) { toast('Pare a gravação primeiro'); return; }

  state.currentFacing = state.currentFacing === 'environment' ? 'user' : 'environment';
  stopCameras();
  await new Promise(r => setTimeout(r, 300));
  await startCameras();
  toast(state.currentFacing === 'environment' ? '📷 Traseira' : '🤳 Frontal');
}

function stopCameras() {
  ['portrait', 'landscape'].forEach(k => {
    const s = state.streams[k];
    if (s) s.getTracks().forEach(t => t.stop());
    state.streams[k] = null;
  });
  $('videoPortrait').srcObject = null;
  $('videoLandscape').srcObject = null;
  $('btnRecord').disabled = true;
  $('btnSwitch').disabled = true;
  $('btnStart').disabled = false;
}

// ---------- Codec / MIME ----------
function pickMimeType() {
  const candidates = [
    'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
    'video/mp4;codecs=h264,aac',
    'video/mp4',
    'video/webm;codecs=h264,opus',
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm',
  ];
  for (const m of candidates) {
    if (MediaRecorder.isTypeSupported(m)) return m;
  }
  return '';
}

// ---------- Gravação ----------
function startRecording() {
  if (state.recording) return;

  const mime = pickMimeType();
  if (!mime) { toast('MediaRecorder não suportado'); return; }

  const ext = mime.includes('mp4') ? 'mp4' : 'webm';
  state.chunks.portrait = [];
  state.chunks.landscape = [];

  const mk = (key, stream) => {
    const rec = new MediaRecorder(stream, {
      mimeType: mime,
      videoBitsPerSecond: 6_000_000,
      audioBitsPerSecond: 128_000,
    });
    rec.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) state.chunks[key].push(e.data);
    };
    rec.onerror = (e) => console.error(`Recorder ${key} erro:`, e);
    rec.onstop = () => finalizeRecording(key, mime, ext);
    return rec;
  };

  state.recorders.portrait = mk('portrait', state.streams.portrait);
  state.recorders.landscape = mk('landscape', state.streams.landscape);

  state.recorders.portrait.start(1000);
  state.recorders.landscape.start(1000);

  state.recording = true;
  state.startTime = Date.now();

  $('btnRecord').classList.add('recording');
  $('btnRecord').textContent = '■ Parar';
  setStatus('● Gravando');

  state.timerInterval = setInterval(() => {
    $('timer').textContent = formatTime(Date.now() - state.startTime);
  }, 200);
}

function stopRecording() {
  if (!state.recording) return;
  state.recording = false;

  clearInterval(state.timerInterval);
  state.timerInterval = null;

  try { state.recorders.portrait?.stop(); } catch(e){}
  try { state.recorders.landscape?.stop(); } catch(e){}

  $('btnRecord').classList.remove('recording');
  $('btnRecord').textContent = '● Gravar';
  setStatus('Processando...');
}

function finalizeRecording(key, mime, ext) {
  const chunks = state.chunks[key];
  if (!chunks.length) return;

  const blob = new Blob(chunks, { type: mime });
  const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const filename = `dualcam_${key}_${ts}.${ext}`;

  saveToGallery(blob, filename);
  addGalleryLink(blob, filename, key);

  // Só volta o status quando ambos finalizarem
  if (state.recorders.portrait?.state === 'inactive' &&
      state.recorders.landscape?.state === 'inactive') {
    setStatus('Pronto');
    toast('✅ Salvo na galeria');
  }
}

// ---------- Salvar na Galeria ----------
async function saveToGallery(blob, filename) {
  // 1) Tenta Web Share API (mobile — salva direto na galeria/fotos)
  try {
    const file = new File([blob], filename, { type: blob.type });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      // Não chamamos share aqui automaticamente para não abrir sheet a cada arquivo.
      // Guardamos para o usuário acionar depois se quiser — mas salvamos no IndexedDB
      // e disparamos download para desktop.
    }
  } catch (e) { /* ignora */ }

  // 2) IndexedDB para não perder (offline / PWA)
  await idbPut(filename, blob);

  // 3) Download automático (funciona em desktop e em muitos Androids → Galeria)
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 30_000);

  // 4) Se suportar compartilhamento de arquivos, oferece salvar na galeria nativa
  try {
    const file = new File([blob], filename, { type: blob.type });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      // Guarda o último para um botão "Compartilhar/Salvar"
      window.__lastBlob = { file, filename };
    }
  } catch (e) {}
}

function addGalleryLink(blob, filename, key) {
  const gal = $('gallery');
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.textContent = `📥 ${key === 'portrait' ? '⬇️ V' : '➡️ H'} ${filename}`;
  gal.appendChild(a);

  // Se suportar compartilhar, cria botão extra
  try {
    const file = new File([blob], filename, { type: blob.type });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      const shareBtn = document.createElement('a');
      shareBtn.href = '#';
      shareBtn.textContent = `📤 Salvar na Galeria`;
      shareBtn.onclick = async (e) => {
        e.preventDefault();
        try {
          await navigator.share({ files: [file], title: filename });
        } catch (err) {
          if (err.name !== 'AbortError') toast('Share falhou');
        }
      };
      gal.appendChild(shareBtn);
    }
  } catch (e) {}
}

// ---------- IndexedDB simples ----------
let _dbPromise;
function idb() {
  if (_dbPromise) return _dbPromise;
  _dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open('dualcam', 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('files')) db.createObjectStore('files');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return _dbPromise;
}
async function idbPut(key, val) {
  const db = await idb();
  return new Promise((res, rej) => {
    const tx = db.transaction('files', 'readwrite');
    tx.objectStore('files').put(val, key);
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
  });
}

// ---------- Eventos ----------
$('btnStart').addEventListener('click', startCameras);
$('btnSwitch').addEventListener('click', switchCamera);
$('btnRecord').addEventListener('click', () => {
  if (state.recording) stopRecording();
  else startRecording();
});

// Pausa gravação ao sair do app (evita corrupção)
document.addEventListener('visibilitychange', () => {
  if (document.hidden && state.recording) {
    stopRecording();
    toast('Gravação interrompida (app em segundo plano)');
  }
});

// ---------- Service Worker ----------
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').catch(e => console.warn('SW:', e));
  });
}

// Previne zoom/scroll bizarro em iOS
document.addEventListener('gesturestart', e => e.preventDefault());
