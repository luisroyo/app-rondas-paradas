// Lógica do Aplicativo Mobile (PWA) - Rondas e Paradas

const MOBILE_DB_NAME = 'RelatoriosMobileDB';
const MOBILE_STORE_NAME = 'lancamentos_mobile';
const MAX_HISTORICO_LOCAL = 60;

let mobileDB = null;
let dbFirestoreMobile = null;
let perfilAgente = null;
let funcaoSelecionadaLogin = 'ronda';
let faseSelecionada = ''; // 'inicio' ou 'termino'
let meusLancamentos = [];

let streamCamera = null;
let cameraFacingMode = 'environment';
let flashAtivo = false;
let capturaPendente = null;

let gpsAtual = null;
let gpsWatchId = null;
let deferredInstallPrompt = null;
let sincronizandoAgora = false;
let redeTimeAnchor = null; // { serverMs, perfMs, deviceMsAtSync }

window.addEventListener('DOMContentLoaded', () => {
    restaurarTemaMobile();
    registrarServiceWorker();
    configurarInstalacaoPWA();
    configurarEventosRede();
    iniciarRelogioAoVivo();
    inicializarMobileDB().then(() => {
        carregarLancamentosLocais();
    });

    const inputSessao = document.getElementById('login-sessao');
    if (inputSessao && typeof GLOBAL_DEFAULT_SESSION !== 'undefined') {
        inputSessao.value = GLOBAL_DEFAULT_SESSION;
    }

    const perfilSalvo = carregarPerfilSalvo();
    if (perfilSalvo) {
        perfilAgente = perfilSalvo;
        abrirTelaPrincipal();
    } else {
        selecionarFuncaoLogin('ronda');
    }
});

// ========================
// PWA E TEMA
// ========================

function registrarServiceWorker() {
    if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
        navigator.serviceWorker.register('./sw.js').catch((err) => {
            console.warn('Service Worker não registrado:', err);
        });
    }
}

function configurarInstalacaoPWA() {
    window.addEventListener('beforeinstallprompt', (e) => {
        e.preventDefault();
        deferredInstallPrompt = e;
        const banner = document.getElementById('banner-instalar-pwa');
        if (banner) banner.style.display = 'flex';
    });

    window.addEventListener('appinstalled', () => {
        deferredInstallPrompt = null;
        const banner = document.getElementById('banner-instalar-pwa');
        if (banner) banner.style.display = 'none';
        mostrarToastMobile('Aplicativo instalado na tela inicial!');
    });
}

async function instalarPWA() {
    if (!deferredInstallPrompt) return;
    deferredInstallPrompt.prompt();
    await deferredInstallPrompt.userChoice;
    deferredInstallPrompt = null;
    const banner = document.getElementById('banner-instalar-pwa');
    if (banner) banner.style.display = 'none';
}

function restaurarTemaMobile() {
    if (localStorage.getItem('darkMode') === 'true') {
        document.body.classList.add('dark-mode');
    }
}

function alternarTemaMobile() {
    const ativo = document.body.classList.toggle('dark-mode');
    localStorage.setItem('darkMode', ativo ? 'true' : 'false');
}

// ========================
// LOGIN E PERFIL DE FUNÇÃO
// ========================

function selecionarFuncaoLogin(role) {
    funcaoSelecionadaLogin = role;
    document.querySelectorAll('.role-card').forEach((btn) => {
        btn.classList.toggle('ativa', btn.dataset.role === role);
    });
}

function carregarPerfilSalvo() {
    try {
        const raw = localStorage.getItem('mobile_perfil_agente');
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (!parsed || !parsed.agente || !parsed.funcao) return null;
        return parsed;
    } catch (e) {
        return null;
    }
}

function entrarNoPlantao() {
    const nomeInput = document.getElementById('login-agente');
    const sessaoInput = document.getElementById('login-sessao');
    const agente = nomeInput ? nomeInput.value.trim() : '';

    if (!agente) {
        alert('Informe o seu nome ou identificação da viatura/moto.');
        if (nomeInput) nomeInput.focus();
        return;
    }

    const sessaoDefault = (typeof GLOBAL_DEFAULT_SESSION !== 'undefined' && GLOBAL_DEFAULT_SESSION)
        ? GLOBAL_DEFAULT_SESSION
        : 'SESSAO-GERAL';
    const sessaoId = (sessaoInput && sessaoInput.value.trim())
        ? sessaoInput.value.trim().toUpperCase()
        : sessaoDefault;

    perfilAgente = {
        agente: agente,
        funcao: funcaoSelecionadaLogin,
        sessaoId: sessaoId
    };

    localStorage.setItem('mobile_perfil_agente', JSON.stringify(perfilAgente));
    abrirTelaPrincipal();
}

function sairDoPlantao() {
    fecharCameraMobile();
    const preview = document.getElementById('modal-preview');
    if (preview) preview.style.display = 'none';
    if (gpsWatchId !== null && 'geolocation' in navigator) {
        navigator.geolocation.clearWatch(gpsWatchId);
        gpsWatchId = null;
    }
    document.getElementById('tela-app').style.display = 'none';
    document.getElementById('tela-login').style.display = 'flex';

    if (perfilAgente) {
        const nomeInput = document.getElementById('login-agente');
        const sessaoInput = document.getElementById('login-sessao');
        if (nomeInput) nomeInput.value = perfilAgente.agente;
        if (sessaoInput) sessaoInput.value = perfilAgente.sessaoId;
        selecionarFuncaoLogin(perfilAgente.funcao);
    }
}

function abrirTelaPrincipal() {
    document.getElementById('tela-login').style.display = 'none';
    document.getElementById('tela-app').style.display = 'block';

    document.getElementById('header-agente-nome').innerText = perfilAgente.agente;
    document.getElementById('header-sessao-info').innerText = `Sessão: ${perfilAgente.sessaoId}`;

    const badge = document.getElementById('header-funcao-badge');
    const seletorModo = document.getElementById('seletor-modo-mobile');

    if (perfilAgente.funcao === 'ronda') {
        badge.innerText = '🏍️ RONDA';
        seletorModo.style.display = 'none';
        definirModoMobile('ronda');
    } else if (perfilAgente.funcao === 'parada') {
        badge.innerText = '🚓 PARADA';
        seletorModo.style.display = 'none';
        definirModoMobile('parada');
    } else {
        badge.innerText = '🛡️ APOIO';
        seletorModo.style.display = 'grid';
        definirModoMobile('ronda');
    }

    inicializarFirebaseMobile();
    sincronizarHoraRede();
    iniciarMonitoramentoGPS();
    atualizarStatusRede();
    sincronizarFilaPendente(false);
}

function definirModoMobile(novoModo) {
    modoAtual = novoModo;
    const isDark = document.body.classList.contains('dark-mode');
    document.body.className = novoModo === 'parada' ? 'tema-parada' : 'tema-ronda';
    if (isDark) document.body.classList.add('dark-mode');

    const tabRonda = document.getElementById('tab-mobile-ronda');
    const tabParada = document.getElementById('tab-mobile-parada');
    if (tabRonda) tabRonda.classList.toggle('ativa', novoModo === 'ronda');
    if (tabParada) tabParada.classList.toggle('ativa', novoModo === 'parada');

    document.getElementById('titulo-modo-mobile').innerText =
        novoModo === 'ronda' ? 'Lançar Ronda' : 'Lançar Parada';

    document.getElementById('label-fase-inicio').innerText =
        novoModo === 'ronda' ? 'Início da Ronda' : 'Início da Parada';
    document.getElementById('label-fase-termino').innerText =
        novoModo === 'ronda' ? 'Término da Ronda' : 'Término da Parada';

    const selectCond = document.getElementById('mobile-condominio');
    if (selectCond) {
        const lista = novoModo === 'ronda' ? CONDOMINIOS_RONDA : CONDOMINIOS_PARADA;
        selectCond.innerHTML = '<option value="">Selecione o residencial...</option>';
        lista.forEach((cond) => {
            selectCond.appendChild(new Option(cond, cond));
        });
    }

    selecionarFaseMobile('');
}

function selecionarFaseMobile(fase) {
    faseSelecionada = fase;
    const btnInicio = document.getElementById('btn-fase-inicio');
    const btnTermino = document.getElementById('btn-fase-termino');
    if (btnInicio) btnInicio.classList.toggle('selecionado', fase === 'inicio');
    if (btnTermino) btnTermino.classList.toggle('selecionado', fase === 'termino');
}

function obterNomeFaseSelecionada() {
    if (faseSelecionada === 'inicio') {
        return modoAtual === 'ronda' ? 'Início da Ronda' : 'Início da Parada';
    }
    if (faseSelecionada === 'termino') {
        return modoAtual === 'ronda' ? 'Término da Ronda' : 'Término da Parada';
    }
    return '';
}

// ========================
// RELÓGIO (HORA DA REDE), REDE E GPS
// ========================

function definirAncoraHoraRede(serverMs, perfMs) {
    redeTimeAnchor = {
        serverMs: serverMs,
        perfMs: perfMs,
        deviceMsAtSync: Date.now()
    };
    atualizarUIHoraRede();
}

function obterMomentoAtual() {
    if (redeTimeAnchor) {
        const elapsedPerf = performance.now() - redeTimeAnchor.perfMs;
        const elapsedDevice = Date.now() - redeTimeAnchor.deviceMsAtSync;
        // Se o aparelho dormiu em segundo plano offline ou houve salto brusco, descarta âncora antiga
        if (!navigator.onLine && Math.abs(elapsedDevice - elapsedPerf) > 60000) {
            redeTimeAnchor = null;
        } else {
            return {
                date: new Date(redeTimeAnchor.serverMs + elapsedPerf),
                sincronizado: true,
                fonte: 'rede'
            };
        }
    }
    return {
        date: new Date(),
        sincronizado: false,
        fonte: 'aparelho'
    };
}

function formatarDataHoraBrasilia(date) {
    try {
        const dataFoto = date.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
        const dataCurta = date.toLocaleDateString('pt-BR', {
            timeZone: 'America/Sao_Paulo',
            day: '2-digit',
            month: '2-digit'
        });
        const horario = date.toLocaleTimeString('pt-BR', {
            timeZone: 'America/Sao_Paulo',
            hour: '2-digit',
            minute: '2-digit'
        });
        const horaCompleta = date.toLocaleTimeString('pt-BR', {
            timeZone: 'America/Sao_Paulo',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit'
        });
        return { dataFoto, dataCurta, horario, horaCompleta };
    } catch (e) {
        return {
            dataFoto: date.toLocaleDateString('pt-BR'),
            dataCurta: date.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }),
            horario: date.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }),
            horaCompleta: date.toLocaleTimeString('pt-BR')
        };
    }
}

async function sincronizarHoraRede() {
    if (!navigator.onLine) {
        atualizarUIHoraRede();
        return false;
    }

    // 1. Tenta via cabeçalho HTTP Date do próprio servidor (sem custo no Firestore)
    if (location.protocol.startsWith('http')) {
        try {
            const t0 = performance.now();
            const res = await fetch(`${location.pathname}?_ts=${Date.now()}`, {
                method: 'HEAD',
                cache: 'no-store'
            });
            const t1 = performance.now();
            const dateHeader = res.headers.get('Date');
            if (dateHeader) {
                const parsedMs = Date.parse(dateHeader);
                if (!Number.isNaN(parsedMs)) {
                    const serverMs = parsedMs + Math.round((t1 - t0) / 2);
                    definirAncoraHoraRede(serverMs, t1);
                    return true;
                }
            }
        } catch (err) {
            console.warn('Falha ao obter hora via HEAD:', err);
        }
    }

    // 2. Fallback: usa serverTimestamp do Firebase Firestore
    if (inicializarFirebaseMobile() && perfilAgente && perfilAgente.sessaoId) {
        try {
            const ref = dbFirestoreMobile
                .collection('sessoes')
                .doc(perfilAgente.sessaoId)
                .collection('_time_sync')
                .doc('clock');
            const t0 = performance.now();
            await ref.set({ ts: firebase.firestore.FieldValue.serverTimestamp() });
            const snap = await ref.get({ source: 'server' });
            const t1 = performance.now();
            const data = snap.data();
            if (data && data.ts && typeof data.ts.toMillis === 'function') {
                const serverMs = data.ts.toMillis() + Math.round((t1 - t0) / 2);
                definirAncoraHoraRede(serverMs, t1);
                return true;
            }
        } catch (err) {
            console.warn('Falha ao obter hora via Firestore:', err);
        }
    }

    atualizarUIHoraRede();
    return false;
}

function atualizarUIHoraRede() {
    const banner = document.getElementById('banner-relogio-divergente');
    if (!banner) return;

    if (redeTimeAnchor) {
        const agoraRedeMs = redeTimeAnchor.serverMs + (performance.now() - redeTimeAnchor.perfMs);
        const diffMs = Math.abs(agoraRedeMs - Date.now());
        banner.style.display = diffMs > 120000 ? 'block' : 'none';
    } else {
        banner.style.display = 'none';
    }
}

function iniciarRelogioAoVivo() {
    const atualizar = () => {
        const info = obterMomentoAtual();
        const fmt = formatarDataHoraBrasilia(info.date);
        const icone = info.sincronizado ? '🌐' : '📱';
        const origemLabel = info.sincronizado ? 'Hora da Rede' : 'Offline';

        const elVivo = document.getElementById('relogio-vivo');
        if (elVivo) elVivo.innerText = `${icone} ${fmt.dataCurta} • ${fmt.horario}`;

        const elCam = document.getElementById('cam-live-relogio');
        if (elCam) elCam.innerText = `${fmt.dataFoto} • ${fmt.horaCompleta} (${origemLabel})`;
    };

    atualizar();
    setInterval(atualizar, 1000);
}

function configurarEventosRede() {
    window.addEventListener('online', () => {
        atualizarStatusRede();
        sincronizarHoraRede();
        sincronizarFilaPendente(false);
    });
    window.addEventListener('offline', atualizarStatusRede);
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && navigator.onLine) {
            sincronizarHoraRede();
        }
    });
    setInterval(() => {
        if (navigator.onLine) {
            sincronizarHoraRede();
            sincronizarFilaPendente(false);
        }
    }, 5 * 60 * 1000);
    setInterval(() => {
        if (navigator.onLine) {
            sincronizarFilaPendente(false);
        }
    }, 15000);
}

function atualizarStatusRede() {
    const pill = document.getElementById('pill-rede');
    if (!pill) return;
    if (navigator.onLine) {
        pill.className = 'status-pill online';
        pill.innerText = '🟢 Online';
    } else {
        pill.className = 'status-pill offline';
        pill.innerText = '🟡 Offline';
    }
}

function iniciarMonitoramentoGPS() {
    if (!('geolocation' in navigator)) {
        atualizarUIGPS('erro', 'GPS não suportado');
        return;
    }

    if (gpsWatchId !== null) {
        navigator.geolocation.clearWatch(gpsWatchId);
    }

    atualizarUIGPS('buscando');
    gpsWatchId = navigator.geolocation.watchPosition(
        (pos) => {
            gpsAtual = {
                lat: pos.coords.latitude,
                lng: pos.coords.longitude,
                accuracy: pos.coords.accuracy,
                timestamp: pos.timestamp
            };
            atualizarUIGPS('ok');
        },
        (err) => {
            console.warn('Erro GPS:', err);
            atualizarUIGPS('erro', err.code === 1 ? 'GPS bloqueado' : 'Sem sinal GPS');
        },
        {
            enableHighAccuracy: true,
            maximumAge: 15000,
            timeout: 12000
        }
    );
}

function atualizarGPSManual() {
    iniciarMonitoramentoGPS();
    mostrarToastMobile('Atualizando localização GPS...');
}

function atualizarUIGPS(estado, mensagemErro) {
    const pill = document.getElementById('pill-gps');
    const camGps = document.getElementById('cam-live-gps');

    if (estado === 'ok' && gpsAtual) {
        const precisao = Math.round(gpsAtual.accuracy || 0);
        if (pill) {
            pill.className = 'status-pill gps-ok';
            pill.innerText = `📍 GPS (±${precisao}m)`;
        }
        if (camGps) {
            camGps.innerText = `GPS: ${gpsAtual.lat.toFixed(5)}, ${gpsAtual.lng.toFixed(5)} (±${precisao}m)`;
        }
    } else if (estado === 'buscando') {
        if (pill) {
            pill.className = 'status-pill gps-buscando';
            pill.innerText = '📍 Buscando GPS...';
        }
        if (camGps) {
            camGps.innerText = 'GPS: buscando localização...';
        }
    } else {
        if (pill) {
            pill.className = 'status-pill gps-erro';
            pill.innerText = `📍 ${mensagemErro || 'Sem GPS'}`;
        }
        if (camGps) {
            camGps.innerText = `GPS: ${mensagemErro || 'indisponível'}`;
        }
    }
}

// ========================
// CÂMERA AO VIVO E CARIMBO
// ========================

function abrirCameraMobile() {
    const condominio = document.getElementById('mobile-condominio').value;
    const faseStr = obterNomeFaseSelecionada();

    if (!condominio) {
        alert('Selecione o Condomínio / Residencial antes de fotografar.');
        return;
    }
    if (!faseStr) {
        alert('Selecione a Atividade (Início ou Término) antes de fotografar.');
        return;
    }

    const momentoInfo = obterMomentoAtual();
    const horarioAtual = formatarDataHoraBrasilia(momentoInfo.date).horario;
    if (typeof validarLogica === 'function') {
        if (!validarLogica(modoAtual, condominio, faseStr, null, perfilAgente.agente, horarioAtual)) {
            return;
        }
    }

    if (navigator.onLine) {
        sincronizarHoraRede();
    }

    document.getElementById('cam-label-condominio').innerText = condominio;
    document.getElementById('cam-label-fase').innerText = `${faseStr} • ${perfilAgente.agente}`;
    document.getElementById('modal-camera').style.display = 'flex';
    iniciarStreamCamera();
}

async function iniciarStreamCamera() {
    pararStreamCamera();
    const erroBox = document.getElementById('camera-erro-box');
    const erroMsg = document.getElementById('camera-erro-msg');
    const fallbackBtn = document.getElementById('btn-fallback-nativo');
    const video = document.getElementById('camera-video');
    const btnCapturar = document.getElementById('btn-cam-capturar');

    if (erroBox) erroBox.style.display = 'none';
    if (fallbackBtn) fallbackBtn.style.display = 'none';
    if (btnCapturar) btnCapturar.disabled = false;

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        if (erroMsg) {
            erroMsg.innerText = window.isSecureContext
                ? 'Este navegador não suporta câmera ao vivo na tela.'
                : 'A câmera ao vivo exige acesso via HTTPS. Você pode usar o botão abaixo ou abrir pelo link HTTPS.';
        }
        if (erroBox) erroBox.style.display = 'flex';
        if (fallbackBtn) fallbackBtn.style.display = 'inline-block';
        if (btnCapturar) btnCapturar.disabled = true;
        return;
    }

    try {
        streamCamera = await navigator.mediaDevices.getUserMedia({
            video: {
                facingMode: { ideal: cameraFacingMode },
                width: { ideal: 1280 },
                height: { ideal: 960 }
            },
            audio: false
        });

        video.srcObject = streamCamera;
        await video.play();
        atualizarSuporteFlash();
    } catch (err) {
        console.error('Erro ao abrir câmera:', err);
        if (erroMsg) {
            if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
                erroMsg.innerText = 'Permissão da câmera negada. Libere o acesso à câmera nas configurações do navegador e toque em "Tentar Novamente".';
            } else {
                erroMsg.innerText = 'Não foi possível iniciar a câmera ao vivo neste aparelho.';
            }
        }
        if (erroBox) erroBox.style.display = 'flex';
        if (btnCapturar) btnCapturar.disabled = true;
    }
}

function pararStreamCamera() {
    flashAtivo = false;
    const btnFlash = document.getElementById('btn-cam-flash');
    if (btnFlash) {
        btnFlash.classList.remove('ativo');
        btnFlash.style.visibility = 'hidden';
    }
    if (streamCamera) {
        streamCamera.getTracks().forEach((track) => track.stop());
        streamCamera = null;
    }
    const video = document.getElementById('camera-video');
    if (video) video.srcObject = null;
}

function atualizarSuporteFlash() {
    const btnFlash = document.getElementById('btn-cam-flash');
    if (!btnFlash || !streamCamera) return;
    const track = streamCamera.getVideoTracks()[0];
    if (!track || typeof track.getCapabilities !== 'function') return;

    const caps = track.getCapabilities();
    if (caps && caps.torch) {
        btnFlash.style.visibility = 'visible';
    }
}

async function alternarFlashCamera() {
    if (!streamCamera) return;
    const track = streamCamera.getVideoTracks()[0];
    if (!track || typeof track.applyConstraints !== 'function') return;

    try {
        flashAtivo = !flashAtivo;
        await track.applyConstraints({ advanced: [{ torch: flashAtivo }] });
        const btnFlash = document.getElementById('btn-cam-flash');
        if (btnFlash) btnFlash.classList.toggle('ativo', flashAtivo);
    } catch (e) {
        flashAtivo = false;
        mostrarToastMobile('Flash não disponível nesta lente.');
    }
}

function alternarLenteCamera() {
    cameraFacingMode = cameraFacingMode === 'environment' ? 'user' : 'environment';
    iniciarStreamCamera();
}

function fecharCameraMobile() {
    pararStreamCamera();
    document.getElementById('modal-camera').style.display = 'none';
}

function capturarFotoCamera() {
    const video = document.getElementById('camera-video');
    if (!video || !video.videoWidth || !video.videoHeight) {
        mostrarToastMobile('Aguarde a câmera carregar...');
        return;
    }

    const momentoCaptura = obterMomentoAtual();
    const fotoBase64 = gerarImagemCarimbada(video, video.videoWidth, video.videoHeight, momentoCaptura);
    abrirPreviewCaptura(fotoBase64, momentoCaptura);
}

function processarFallbackCamera(files) {
    if (!files || files.length === 0) return;
    const file = files[0];
    if (!file.type.startsWith('image/')) return;

    const momentoCaptura = obterMomentoAtual();
    const reader = new FileReader();
    reader.onload = (e) => {
        const img = new Image();
        img.onload = () => {
            const fotoBase64 = gerarImagemCarimbada(img, img.width, img.height, momentoCaptura);
            abrirPreviewCaptura(fotoBase64, momentoCaptura);
        };
        img.src = e.target.result;
    };
    reader.readAsDataURL(file);
    document.getElementById('input-camera-fallback').value = '';
}

function gerarImagemCarimbada(fonte, larguraOrig, alturaOrig, momentoInfo) {
    const MAX_WIDTH = 480;
    let targetW = larguraOrig;
    let targetH = alturaOrig;

    if (targetW > MAX_WIDTH) {
        targetH = Math.round(targetH * (MAX_WIDTH / targetW));
        targetW = MAX_WIDTH;
    }

    // Evita fotos extremamente compridas para manter boa proporção no PDF
    const maxHeightAllowed = Math.round(targetW * 1.25);
    let sx = 0;
    let sy = 0;
    let sw = larguraOrig;
    let sh = alturaOrig;

    if (targetH > maxHeightAllowed) {
        const proporcaoCortada = maxHeightAllowed / targetW;
        sh = Math.round(larguraOrig * proporcaoCortada);
        sy = Math.round((alturaOrig - sh) / 2);
        targetH = maxHeightAllowed;
    }

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');

    ctx.drawImage(fonte, sx, sy, sw, sh, 0, 0, targetW, targetH);

    const condominio = document.getElementById('mobile-condominio').value;
    const faseStr = obterNomeFaseSelecionada();
    const fmt = formatarDataHoraBrasilia(momentoInfo.date);
    const horario = fmt.horario;
    const dataFoto = fmt.dataFoto;
    const origemHoraTxt = momentoInfo.sincronizado ? 'Rede' : 'Offline';
    const isInicio = faseStr.startsWith('Início');

    const temGps = gpsAtual && typeof gpsAtual.lat === 'number' && typeof gpsAtual.lng === 'number';
    const alturaFaixa = temGps ? 70 : 52;

    ctx.fillStyle = 'rgba(0, 0, 0, 0.72)';
    ctx.fillRect(0, targetH - alturaFaixa, targetW, alturaFaixa);

    // Indicador colorido (verde para Início, vermelho para Término)
    ctx.beginPath();
    ctx.arc(16, targetH - alturaFaixa + 16, 6, 0, Math.PI * 2);
    ctx.fillStyle = isInicio ? '#22c55e' : '#ef4444';
    ctx.fill();

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 14px Arial, sans-serif';
    ctx.fillText(`${faseStr} • ${condominio}`, 28, targetH - alturaFaixa + 21, targetW - 38);

    ctx.font = '12px Arial, sans-serif';
    ctx.fillStyle = '#e2e8f0';
    ctx.fillText(`${dataFoto} às ${horario} (${origemHoraTxt})  |  ${perfilAgente.agente}`, 12, targetH - alturaFaixa + 40, targetW - 24);

    if (temGps) {
        const precisao = Math.round(gpsAtual.accuracy || 0);
        ctx.font = '11px Arial, sans-serif';
        ctx.fillStyle = '#93c5fd';
        ctx.fillText(
            `GPS: ${gpsAtual.lat.toFixed(5)}, ${gpsAtual.lng.toFixed(5)} (±${precisao}m)`,
            12,
            targetH - alturaFaixa + 58,
            targetW - 24
        );
    }

    return canvas.toDataURL('image/jpeg', 0.65);
}

function abrirPreviewCaptura(fotoBase64, momentoInfo) {
    pararStreamCamera();
    document.getElementById('modal-camera').style.display = 'none';

    const condominio = document.getElementById('mobile-condominio').value;
    const faseStr = obterNomeFaseSelecionada();
    const fmt = formatarDataHoraBrasilia(momentoInfo.date);
    const horario = fmt.horario;
    const dataFoto = fmt.dataFoto;
    const idLimpo = Number((Date.now() + Math.floor(Math.random() * 1000) / 1000).toFixed(3));

    capturaPendente = {
        id: idLimpo,
        modo: modoAtual,
        condominio: condominio,
        agente: perfilAgente.agente,
        fase: faseStr,
        horario: horario,
        dataFoto: dataFoto,
        horaOrigem: momentoInfo.fonte,
        foto: fotoBase64,
        gps: gpsAtual ? {
            lat: Number(gpsAtual.lat.toFixed(6)),
            lng: Number(gpsAtual.lng.toFixed(6)),
            accuracy: Math.round(gpsAtual.accuracy || 0)
        } : null,
        origem: 'mobile',
        status: 'pendente',
        criadoEm: momentoInfo.date.getTime()
    };

    document.getElementById('preview-imagem').src = fotoBase64;
    const gpsTexto = capturaPendente.gps
        ? `${capturaPendente.gps.lat.toFixed(5)}, ${capturaPendente.gps.lng.toFixed(5)} (±${capturaPendente.gps.accuracy}m)`
        : 'Não capturado';
    const horaOrigemDesc = momentoInfo.sincronizado ? 'Hora oficial da rede' : 'Relógio do aparelho (sem rede)';

    document.getElementById('preview-meta').innerHTML =
        `<strong>Residencial:</strong> ${condominio}<br>` +
        `<strong>Atividade:</strong> ${faseStr}<br>` +
        `<strong>Data/Hora:</strong> ${dataFoto} às ${horario} <em>(${horaOrigemDesc})</em><br>` +
        `<strong>GPS:</strong> ${gpsTexto}`;

    document.getElementById('modal-preview').style.display = 'flex';
}

function refazerFotoCamera() {
    capturaPendente = null;
    document.getElementById('modal-preview').style.display = 'none';
    document.getElementById('modal-camera').style.display = 'flex';
    iniciarStreamCamera();
}

async function confirmarEnvioFotoMobile() {
    if (!capturaPendente) return;

    const btn = document.getElementById('btn-confirmar-envio');
    if (btn) btn.disabled = true;

    const item = capturaPendente;
    capturaPendente = null;

    meusLancamentos.unshift(item);
    if (meusLancamentos.length > MAX_HISTORICO_LOCAL) {
        const removidos = meusLancamentos.splice(MAX_HISTORICO_LOCAL);
        removidos.forEach((r) => removerRegistroMobileDB(r.id));
    }

    sincronizarRegistrosLocaisParaValidacao();
    await salvarRegistroMobileDB(item);

    document.getElementById('modal-preview').style.display = 'none';
    if (btn) btn.disabled = false;

    selecionarFaseMobile('');
    renderizarHistoricoMobile();

    const enviado = await sincronizarFilaPendente(false);
    if (enviado) {
        mostrarToastMobile('✅ Foto enviada para a Central!');
    } else {
        mostrarToastMobile('🟡 Salva no celular! Será enviada quando houver sinal.');
    }
}

// ========================
// FIREBASE E FILA OFFLINE
// ========================

function inicializarFirebaseMobile() {
    if (dbFirestoreMobile) return true;
    if (typeof firebase === 'undefined') return false;

    let config = null;
    const configStr = localStorage.getItem('firebase_config');
    if (configStr && configStr.trim() !== '') {
        try {
            const cleaned = configStr.replace(/^[^{]*{/, '{').replace(/}[^}]*$/, '}');
            config = JSON.parse(cleaned);
        } catch (e) {
            console.warn('Erro ao ler firebase_config local:', e);
        }
    } else if (typeof GLOBAL_FIREBASE_CONFIG !== 'undefined' && GLOBAL_FIREBASE_CONFIG) {
        config = GLOBAL_FIREBASE_CONFIG;
    }

    if (!config) return false;

    try {
        if (!firebase.apps.length) {
            firebase.initializeApp(config);
        }
        dbFirestoreMobile = firebase.firestore();
        return true;
    } catch (e) {
        console.error('Erro ao inicializar Firebase no mobile:', e);
        return false;
    }
}

function inicializarMobileDB() {
    return new Promise((resolve) => {
        if (!('indexedDB' in window)) {
            resolve();
            return;
        }
        const req = indexedDB.open(MOBILE_DB_NAME, 1);
        req.onupgradeneeded = (event) => {
            const database = event.target.result;
            if (!database.objectStoreNames.contains(MOBILE_STORE_NAME)) {
                database.createObjectStore(MOBILE_STORE_NAME, { keyPath: 'id' });
            }
        };
        req.onsuccess = (event) => {
            mobileDB = event.target.result;
            resolve();
        };
        req.onerror = () => {
            console.warn('IndexedDB indisponível no mobile');
            resolve();
        };
    });
}

function salvarRegistroMobileDB(item) {
    return new Promise((resolve) => {
        if (!mobileDB) {
            resolve();
            return;
        }
        const tx = mobileDB.transaction([MOBILE_STORE_NAME], 'readwrite');
        tx.objectStore(MOBILE_STORE_NAME).put(item);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
    });
}

function removerRegistroMobileDB(id) {
    if (!mobileDB) return;
    const tx = mobileDB.transaction([MOBILE_STORE_NAME], 'readwrite');
    tx.objectStore(MOBILE_STORE_NAME).delete(id);
}

function carregarLancamentosLocais() {
    if (!mobileDB) return;
    const tx = mobileDB.transaction([MOBILE_STORE_NAME], 'readonly');
    const req = tx.objectStore(MOBILE_STORE_NAME).getAll();
    req.onsuccess = (event) => {
        const lista = Array.isArray(event.target.result) ? event.target.result : [];
        meusLancamentos = lista.sort((a, b) => (b.criadoEm || b.id) - (a.criadoEm || a.id));
        sincronizarRegistrosLocaisParaValidacao();
        renderizarHistoricoMobile();
        sincronizarFilaPendente(false);
    };
}

function sincronizarRegistrosLocaisParaValidacao() {
    const limiteMs = Date.now() - (16 * 60 * 60 * 1000);
    registros = meusLancamentos
        .filter((item) => !item.criadoEm || item.criadoEm >= limiteMs)
        .slice()
        .reverse();
}

async function sincronizarFilaPendente(mostrarFeedback) {
    if (sincronizandoAgora) return false;
    const pendentes = meusLancamentos.filter((item) => item.status === 'pendente');
    if (pendentes.length === 0) return true;

    if (!navigator.onLine) {
        if (mostrarFeedback) mostrarToastMobile('Sem internet no momento. Aguardando sinal...');
        return false;
    }

    if (!inicializarFirebaseMobile() || !perfilAgente || !perfilAgente.sessaoId) {
        if (mostrarFeedback) mostrarToastMobile('Conexão com Firebase indisponível.');
        return false;
    }

    sincronizandoAgora = true;
    let todosEnviados = true;

    try {
        for (const item of pendentes) {
            const payload = {
                id: item.id,
                modo: item.modo,
                condominio: item.condominio,
                agente: item.agente,
                fase: item.fase,
                horario: item.horario,
                foto: item.foto,
                dataFoto: item.dataFoto,
                horaOrigem: item.horaOrigem || 'rede',
                enviadoEmServidor: firebase.firestore.FieldValue.serverTimestamp(),
                gps: item.gps || null,
                origem: 'mobile'
            };

            try {
                await dbFirestoreMobile
                    .collection('sessoes')
                    .doc(perfilAgente.sessaoId)
                    .collection('registros')
                    .doc(item.id.toString())
                    .set(payload);

                item.status = 'enviado';
                await salvarRegistroMobileDB(item);
            } catch (err) {
                console.error('Falha ao enviar registro pendente:', err);
                todosEnviados = false;
            }
        }
    } finally {
        sincronizandoAgora = false;
        renderizarHistoricoMobile();
    }

    if (mostrarFeedback && todosEnviados) {
        mostrarToastMobile('✅ Todos os envios pendentes foram concluídos!');
    }
    return todosEnviados;
}

function renderizarHistoricoMobile() {
    const container = document.getElementById('lista-lancamentos-mobile');
    const contagem = document.getElementById('contagem-lancamentos');
    const bannerPend = document.getElementById('banner-pendentes');
    const txtPend = document.getElementById('texto-pendentes');
    const btnLimpar = document.getElementById('btn-limpar-historico-local');

    if (!container) return;

    const pendentesQtd = meusLancamentos.filter((i) => i.status === 'pendente').length;
    if (bannerPend && txtPend) {
        if (pendentesQtd > 0) {
            bannerPend.style.display = 'flex';
            txtPend.innerText = `🟡 ${pendentesQtd} foto(s) aguardando conexão`;
        } else {
            bannerPend.style.display = 'none';
        }
    }

    if (contagem) contagem.innerText = meusLancamentos.length;
    if (btnLimpar) btnLimpar.style.display = meusLancamentos.length > 0 ? 'inline-block' : 'none';

    if (meusLancamentos.length === 0) {
        container.innerHTML = '<p class="lista-vazia">Nenhuma foto registrada neste aparelho ainda.</p>';
        return;
    }

    container.innerHTML = meusLancamentos.map((item) => {
        const isEnviado = item.status === 'enviado';
        const statusHtml = isEnviado
            ? '<span class="item-status enviado">🟢 Enviado para Central</span>'
            : '<span class="item-status pendente">🟡 Aguardando sinal</span>';
        const modoBadge = item.modo === 'parada' ? 'Parada' : 'Ronda';

        return `
            <div class="item-lancamento">
                <img src="${item.foto}" alt="Registro">
                <div class="item-info">
                    <div class="item-titulo">${item.condominio}</div>
                    <div class="item-sub">${item.fase} (${modoBadge}) • ${item.horario}</div>
                    ${statusHtml}
                </div>
            </div>
        `;
    }).join('');
}

function limparHistoricoLocalMobile() {
    const pendentesQtd = meusLancamentos.filter((i) => i.status === 'pendente').length;
    if (pendentesQtd > 0) {
        alert(`Ainda existem ${pendentesQtd} foto(s) aguardando envio para a Central. Aguarde o envio antes de limpar a lista do aparelho.`);
        return;
    }
    if (!confirm('Limpar a lista visual deste aparelho? (As fotos já enviadas permanecem na Central.)')) {
        return;
    }
    meusLancamentos.forEach((item) => removerRegistroMobileDB(item.id));
    meusLancamentos = [];
    sincronizarRegistrosLocaisParaValidacao();
    renderizarHistoricoMobile();
}

function mostrarToastMobile(msg) {
    const toast = document.getElementById('toast-mobile');
    if (!toast) return;
    toast.innerText = msg;
    toast.classList.add('visivel');
    clearTimeout(toast._timer);
    toast._timer = setTimeout(() => {
        toast.classList.remove('visivel');
    }, 3200);
}
