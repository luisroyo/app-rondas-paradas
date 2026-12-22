// Integração com o sistema Patrimonial IA (https://patrimonial-ia.onrender.com)

const PATRIMONIAL_DEFAULT_URL = "https://patrimonial-ia.onrender.com";

function obterPatrimonialUrl() {
    const salva = localStorage.getItem('patrimonial_url');
    const url = (salva && salva.trim() !== '') ? salva.trim() : PATRIMONIAL_DEFAULT_URL;
    return url.replace(/\/+$/, '');
}

function atualizarStatusPatrimonialUI() {
    const statusEl = document.getElementById('patrimonial-status-login');
    if (!statusEl) return;

    const token = localStorage.getItem('patrimonial_token');
    const userStr = localStorage.getItem('patrimonial_user');
    if (token && userStr) {
        try {
            const user = JSON.parse(userStr);
            statusEl.innerText = `🟢 Conectado como: ${user.username || user.email || 'Usuário'}`;
            statusEl.style.color = '#0f9d58';
            return;
        } catch (e) { /* ignore */ }
    }
    statusEl.innerText = '⚪ Não conectado (faça login abaixo para enviar rondas)';
    statusEl.style.color = 'var(--cor-texto-mutado)';
}

async function loginPatrimonialIA() {
    const emailEl = document.getElementById('config-patrimonial-email');
    const senhaEl = document.getElementById('config-patrimonial-senha');
    const urlEl = document.getElementById('config-patrimonial-url');

    const email = emailEl ? emailEl.value.trim() : '';
    const password = senhaEl ? senhaEl.value : '';
    const baseUrl = (urlEl && urlEl.value.trim()) ? urlEl.value.trim().replace(/\/+$/, '') : obterPatrimonialUrl();

    if (!email || !password) {
        alert('Informe o e-mail e a senha do Patrimonial IA.');
        return;
    }

    localStorage.setItem('patrimonial_url', baseUrl);

    try {
        const res = await fetch(`${baseUrl}/api/auth/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email, password })
        });

        const data = await res.json().catch(() => ({}));
        const tokenRecebido = data.access_token || data.token || (data.data && (data.data.access_token || data.data.token));

        if (!res.ok || !tokenRecebido) {
            alert(`❌ Falha no login (${res.status}): ${data.message || data.error || 'Token não retornado pela API.'}`);
            return;
        }

        localStorage.setItem('patrimonial_token', tokenRecebido);
        localStorage.setItem('patrimonial_user', JSON.stringify(data.user || (data.data && data.data.user) || { email }));
        if (senhaEl) senhaEl.value = '';
        atualizarStatusPatrimonialUI();
        alert(`✅ Conectado ao Patrimonial IA como ${(data.user && data.user.username) || email}!`);
    } catch (err) {
        console.error('Erro no login Patrimonial IA:', err);
        alert('❌ Erro de conexão ao tentar logar no Patrimonial IA. O servidor no Render pode estar iniciando — tente novamente em alguns segundos.');
    }
}

function normalizarNomeCondominio(nome) {
    return (nome || '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/\b(condominio|residencial|associacao)\b/g, '')
        .replace(/[^a-z0-9]/g, '');
}

async function enviarPlanilhaPatrimonial(modo, endpoint, label, silencioso = false) {
    const registrosModo = registros.filter(r => r.modo === modo);
    if (registrosModo.length === 0) {
        if (!silencioso) alert(`Não há registros de ${label} na fila atual para enviar.`);
        return '';
    }

    const token = localStorage.getItem('patrimonial_token');
    if (!token) {
        if (!silencioso) {
            alert('Faça login no Patrimonial IA nas Configurações (⚙️) antes de enviar.');
            if (typeof abrirModalConfig === 'function') abrirModalConfig();
        }
        return '';
    }

    if (typeof obterExcelBase64 !== 'function') {
        return `❌ Patrimonial IA (${label}): gerador de Excel não carregado.`;
    }

    const excelBase64 = obterExcelBase64(modo);
    if (!excelBase64) {
        return `❌ Patrimonial IA (${label}): não foi possível gerar a planilha.`;
    }

    const baseUrl = obterPatrimonialUrl();
    const dataRelatorio = typeof obterDataRelatorio === 'function' ? obterDataRelatorio() : new Date();
    const dataHoje = dataRelatorio.toLocaleDateString('pt-BR').replace(/\//g, '-');
    const supervisor = (document.getElementById('supervisor').value || 'Supervisor').trim().replace(/\s+/g, '_');
    const nomeArquivo = `Relatorio_${supervisor}_${modo}_${dataHoje}.xlsx`;

    try {
        const byteChars = atob(excelBase64);
        const byteNumbers = new Array(byteChars.length);
        for (let i = 0; i < byteChars.length; i++) {
            byteNumbers[i] = byteChars.charCodeAt(i);
        }
        const blob = new Blob(
            [new Uint8Array(byteNumbers)],
            { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }
        );

        const formData = new FormData();
        formData.append('file', blob, nomeArquivo);

        const res = await fetch(`${baseUrl}${endpoint}`, {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${token}`
            },
            body: formData
        });

        if (res.status === 401) {
            localStorage.removeItem('patrimonial_token');
            atualizarStatusPatrimonialUI();
            const msgExp = `⚠️ Patrimonial IA (${label}): sessão expirada. Faça login novamente nas Configurações (⚙️).`;
            if (!silencioso) alert(msgExp);
            return msgExp;
        }

        const rawText = await res.text().catch(() => '');
        let data = {};
        try { data = rawText ? JSON.parse(rawText) : {}; } catch (e) { /* não é JSON */ }

        if (!res.ok) {
            console.error(`Resposta erro (${res.status}) de ${endpoint}:`, rawText || data);
            const msgErr = `❌ Patrimonial IA (${label}): ${data.message || data.error || rawText || res.status}`;
            if (!silencioso) alert(msgErr);
            return msgErr;
        }

        const icone = modo === 'ronda' ? '🔗' : '🛑';
        const msgOk = `${icone} Patrimonial IA (${label}): ${data.message || 'enviado com sucesso!'}`;
        if (!silencioso) alert(msgOk);
        return msgOk;
    } catch (err) {
        console.error(`Erro ao enviar ${label} para Patrimonial IA:`, err);
        const msgErr = `❌ Patrimonial IA (${label}): erro ao comunicar com o servidor.`;
        if (!silencioso) alert(msgErr);
        return msgErr;
    }
}

async function enviarRondasPatrimonial(silencioso = false) {
    return enviarPlanilhaPatrimonial('ronda', '/api/rondas/upload-process', 'Rondas', silencioso);
}

async function enviarParadasPatrimonial(silencioso = false) {
    return enviarPlanilhaPatrimonial('parada', '/api/paradas/upload-process', 'Paradas', silencioso);
}
